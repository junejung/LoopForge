package httpapi

import (
	"net/http"
	"slices"
	"strings"

	"github.com/gin-gonic/gin"
)

// apiTrailingSlash405 lists, per entity, the methods that the master
// (net/http) subtree handlers answered with 405 when "the path matched the
// /api/<entity>/ subtree" (a subtree handler supported only some methods;
// the rest went through method(w)→405 JSON first, and only then to the 404
// for an empty or multi-segment id). Subtree handlers of entities that are
// not listed answered every request with http.NotFound (404 text).
var apiTrailingSlash405 = map[string][]string{
	"users":        {"GET", "POST", "PUT", "DELETE", "PATCH"},
	"repositories": {"POST", "PUT", "DELETE", "PATCH"},
	"projects":     {"POST", "PUT", "DELETE", "PATCH"},
	"tasks":        {"POST", "PUT", "DELETE", "PATCH"},
	"auth/tokens":  {"GET", "POST", "PUT", "PATCH"},
	"otel":         {"GET", "PUT", "DELETE", "PATCH"},
}

// masterTrailingSlashCompat reproduces how the master subtree handlers treated
// "/api requests with a trailing slash", so the two gateway implementations
// (net/http prefix mounts vs gin exact routing) answer edge paths the same
// way. It returns true when a response has been written.
func masterTrailingSlashCompat(c *gin.Context, s *Server) bool {
	p := c.Request.URL.Path
	if !strings.HasPrefix(p, "/api/") || !strings.HasSuffix(p, "/") {
		return false
	}
	entity := trailingSlashEntity(strings.TrimPrefix(p, "/api/"))
	// master authToken handler: anything other than DELETE gets 405; DELETE passes
	// the method check and then the sign-in check (401 when signed out; once
	// signed in, an empty id gets 400 "Token ID is required").
	if entity == "auth/tokens" {
		if c.Request.Method != http.MethodDelete {
			c.JSON(http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		} else if _, logged := s.requestUser(c.Request, false); logged {
			c.JSON(http.StatusBadRequest, map[string]string{"error": "Token ID is required"})
		} else {
			c.JSON(http.StatusUnauthorized, map[string]string{"error": "sign in to manage personal tokens"})
		}
		return true
	}
	methods, ok := apiTrailingSlash405[entity]
	if ok && slices.Contains(methods, c.Request.Method) {
		c.JSON(http.StatusMethodNotAllowed, map[string]string{"error": "method not allowed"})
		return true
	}
	// Everything else (the method is supported but the id is empty or has several
	// segments, or the entity has no 405 semantics): master subtree handlers
	// answered an empty or multi-segment id with http.NotFound (404 text/plain).
	// Typical case: otel's POST /api/otel/ (not a /v1/traces path) → 404 text.
	http.NotFound(c.Writer, c.Request)
	return true
}

// trailingSlashEntity parses the compatibility-table key from the path after
// "/api/": the first segment by default; a two-segment subtree such as
// "auth/tokens" uses both segments as the key (/api/auth/ itself has no
// subtree registered, so the first segment would miss), and the two-segment
// key is used only when it exists in apiTrailingSlash405.
func trailingSlashEntity(rest string) string {
	entity, tail, found := strings.Cut(rest, "/")
	if !found || tail == "" {
		return entity
	}
	second, _, _ := strings.Cut(tail, "/")
	if _, ok := apiTrailingSlash405[entity+"/"+second]; ok {
		return entity + "/" + second
	}
	return entity
}
