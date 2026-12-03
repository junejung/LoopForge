package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"agentflow/internal/gitwork"
	"agentflow/internal/gongfeng"

	"github.com/gin-gonic/gin"
)

// Gongfeng (TGit) currently serves a GitLab v3-compatible API (the v4 paths do not exist).
// The target is the PAT a user requests on the Gongfeng "personal access token" page, not a private token;
// cloning / pushing a repository needs both the read_repository and write_repository scopes.
// Calling /personal_access_tokens/self without a token returns 401, which shows the endpoint exists.
// Gongfeng also returns 404 from this endpoint for a working personal access token, so the token type cannot be inferred from it.
// Only when private_token in /user equals the supplied token is it a private token, which cannot clone repositories.
var gongfengAPIBase string

var requiredGitTokenScopes = []string{"read_repository", "write_repository"}

type gitTokenVerifyResult struct {
	Valid              bool     `json:"valid"`
	RepositoryReadable bool     `json:"repositoryReadable,omitempty"`
	Login              string   `json:"login,omitempty"`
	CommitName         string   `json:"commitName,omitempty"`
	CommitEmail        string   `json:"commitEmail,omitempty"`
	Scopes             []string `json:"scopes,omitempty"`
	Missing            []string `json:"missing,omitempty"`
	Error              string   `json:"error,omitempty"`
}

// verifyGitToken checks whether the signed-in user's GitHub Git token works.
// GET verifies the saved token; POST can carry a not-yet-saved token in body.token
// so users can verify right after typing it. The token only goes to the fixed GitHub API address and is never stored.
// Always returns 200 plus a structured result; the frontend renders the verdict from it.
func (h *usersHandlers) verifyGitToken(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil || id <= 0 {
		c.JSON(http.StatusBadRequest, gitTokenVerifyResult{Error: "valid user id is required"})
		return
	}
	current, ok := h.requestUser(c.Request, false)
	if !ok || current.ID != id {
		c.JSON(http.StatusForbidden, gitTokenVerifyResult{Error: "You can only verify your own credentials"})
		return
	}
	token := ""
	if c.Request.Method == http.MethodPost {
		var req struct {
			Token string `json:"token"`
		}
		if !decode(c, &req) {
			return
		}
		token = strings.TrimSpace(req.Token)
	}
	if token == "" {
		if h.repo == nil {
			c.JSON(http.StatusOK, gitTokenVerifyResult{Error: "Storage unavailable"})
			return
		}
		if credential, ok := h.repo.GitHTTPCredentialForHost(c.Request.Context(), id, "github.com"); ok {
			token = credential.Token
		}
	}
	_, token = gitwork.SplitToken(token)
	if token == "" {
		c.JSON(http.StatusOK, gitTokenVerifyResult{Error: "Git token is not configured yet; add one in Personal settings first"})
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Second)
	defer cancel()
	c.JSON(http.StatusOK, verifyGitHubToken(ctx, token))
}

func verifyGitHubToken(ctx context.Context, token string) gitTokenVerifyResult {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://api.github.com/user", nil)
	if err != nil {
		return gitTokenVerifyResult{Error: "Invalid verification request"}
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Accept", "application/vnd.github+json")
	client := &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }}
	res, err := client.Do(req)
	if err != nil {
		return gitTokenVerifyResult{Error: "Could not reach GitHub"}
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return gitTokenVerifyResult{Error: fmt.Sprintf("GitHub returned HTTP %d; check your token", res.StatusCode)}
	}
	var user struct {
		Login string `json:"login"`
	}
	if json.NewDecoder(io.LimitReader(res.Body, 64<<10)).Decode(&user) != nil || user.Login == "" {
		return gitTokenVerifyResult{Error: "Invalid GitHub response"}
	}
	// Fine-grained token permissions are repository-specific; /user validates
	// identity only. Repository access is verified when cloning or importing.
	return gitTokenVerifyResult{Valid: true, Login: user.Login}
}

func verifyGongfengToken(ctx context.Context, token string) gitTokenVerifyResult {
	scopes, login, err := gongfengTokenSelf(ctx, token)
	if err != nil {
		return gitTokenVerifyResult{Valid: false, Error: err.Error()}
	}
	missing := missingGitTokenScopes(scopes, requiredGitTokenScopes)
	return gitTokenVerifyResult{Valid: len(missing) == 0, Login: login, Scopes: scopes, Missing: missing}
}

// gongfengTokenSelf prefers /personal_access_tokens/self to read the permission scopes.
// That endpoint also returns 404 for a valid personal access token. Then fall back to /user: a private token shows up verbatim in
// the private_token field and must be rejected; any other token that passes /user is treated as valid, like master.
func gongfengTokenSelf(ctx context.Context, token string) ([]string, string, error) {
	base := gongfengAPIBase
	if base == "" {
		base = gongfeng.ConfigFromEnv().APIBase
	}
	if base == "" {
		return nil, "", errors.New("The Gongfeng host is not configured on the server, so the Gongfeng token cannot be verified")
	}
	client := &http.Client{
		Timeout:       10 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	resp, err := gongfengDo(ctx, client, base+"/personal_access_tokens/self", token)
	if err != nil {
		return nil, "", fmt.Errorf("Could not connect to Gongfeng: %w", err)
	}
	defer resp.Body.Close()
	var info struct {
		Scopes  []string `json:"scopes"`
		Active  bool     `json:"active"`
		Revoked bool     `json:"revoked"`
		User    struct {
			Username string `json:"username"`
		} `json:"user"`
	}
	if resp.StatusCode == http.StatusNotFound {
		login, err := gongfengTokenUser(ctx, client, base, token)
		if err != nil {
			return nil, "", err
		}
		return nil, login, nil
	}
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return nil, "", errors.New("Token is invalid or expired; make sure you entered a Gongfeng personal access token")
	}
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("Gongfeng returned HTTP %d", resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&info); err != nil {
		return nil, "", fmt.Errorf("Gongfeng returned a response that could not be parsed (HTTP %d)", resp.StatusCode)
	}
	if info.Revoked || !info.Active {
		return nil, "", errors.New("Token has been revoked or is not active")
	}
	return info.Scopes, info.User.Username, nil
}

func gongfengTokenUser(ctx context.Context, client *http.Client, base, token string) (string, error) {
	resp, err := gongfengDo(ctx, client, base+"/user", token)
	if err != nil {
		return "", fmt.Errorf("Could not connect to Gongfeng: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusUnauthorized || resp.StatusCode == http.StatusForbidden {
		return "", errors.New("Token is invalid or expired; make sure you entered a Gongfeng personal access token")
	}
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("Gongfeng returned HTTP %d", resp.StatusCode)
	}
	var user struct {
		Username     string `json:"username"`
		PrivateToken string `json:"private_token"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<10)).Decode(&user); err != nil {
		return "", errors.New("The user info returned by Gongfeng could not be parsed; try verifying again later")
	}
	if user.PrivateToken != "" && user.PrivateToken == token {
		return "", errors.New("The configured credential is a Gongfeng private token, which only works for the API and cannot clone or push repositories. Create a personal access token under Gongfeng Personal settings → Account, select the read_repository and write_repository scopes, then replace the saved token and save")
	}
	return user.Username, nil
}

// gongfengDo sends the token as a private token, then retries with a bearer
// header. Personal access tokens use the first form. OAuth access tokens are
// rejected as PRIVATE-TOKEN and accepted as Authorization: Bearer.
func gongfengDo(ctx context.Context, client *http.Client, rawURL, token string) (*http.Response, error) {
	resp, err := gongfengDoOnce(ctx, client, rawURL, token, false)
	if err != nil || (resp.StatusCode != http.StatusUnauthorized && resp.StatusCode != http.StatusForbidden) {
		return resp, err
	}
	resp.Body.Close()
	return gongfengDoOnce(ctx, client, rawURL, token, true)
}

func gongfengDoOnce(ctx context.Context, client *http.Client, rawURL, token string, bearer bool) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	if bearer {
		req.Header.Set("Authorization", "Bearer "+token)
	} else {
		req.Header.Set("PRIVATE-TOKEN", token)
	}
	return client.Do(req)
}

func missingGitTokenScopes(scopes, required []string) []string {
	if len(scopes) == 0 {
		// when the self endpoint returns no scopes, "unreadable" must not be reported as "missing permission".
		return nil
	}
	set := make(map[string]bool, len(scopes))
	for _, s := range scopes {
		set[s] = true
	}
	var missing []string
	for _, s := range required {
		if !set[s] {
			missing = append(missing, s)
		}
	}
	return missing
}
