package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"slices"
	"strings"
	"time"

	"agentflow/internal/domain"

	"github.com/gin-gonic/gin"
)

const runnerRuntimeTestTimeout = 30 * time.Second

func (h *runnersHandlers) runnerRuntimeTest(c *gin.Context) {
	current, authenticated := h.requestUser(c.Request, true)
	if !authenticated {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "sign in to test runners"})
		return
	}
	var input struct {
		RunnerID string `json:"runnerId"`
		Provider string `json:"provider"`
	}
	if !decode(c, &input) {
		return
	}
	provider := strings.TrimSpace(input.Provider)
	if provider != assistantEngineCodeBuddy && !slices.Contains(assistantCLIEngines(), provider) {
		c.JSON(http.StatusBadRequest, gin.H{"error": "unsupported CLI"})
		return
	}
	runner, found := h.repo.Runner(strings.TrimSpace(input.RunnerID))
	if !found {
		c.JSON(http.StatusNotFound, gin.H{"error": "runner not found"})
		return
	}
	if runner.OwnerUserID != current.ID {
		c.JSON(http.StatusForbidden, gin.H{"error": "you can only test runners bound to you"})
		return
	}
	if runner.Status != domain.RunnerStatusOnline {
		c.JSON(http.StatusConflict, gin.H{"error": "runner is offline; start the Runner and try again"})
		return
	}
	if !runner.SupportsCLISettings() {
		c.JSON(http.StatusConflict, gin.H{"error": fmt.Sprintf("runner must be upgraded to %s to test the CLI", domain.RunnerVersionCLISettings)})
		return
	}
	if !runner.SupportsProvider(provider) {
		c.JSON(http.StatusConflict, gin.H{"error": "this CLI is not installed or has been disabled"})
		return
	}
	user, found := h.repo.User(current.ID)
	if !found {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "sign in to test runners"})
		return
	}
	runnerLogin := runnerUsesLocalLogin(runner, provider)
	if key, _ := assistantEngineCredential(user, provider); key == "" && !runnerLogin {
		c.JSON(http.StatusBadRequest, gin.H{"error": assistantEngineMissingKey(provider)})
		return
	}

	ctx, cancel := context.WithTimeout(c.Request.Context(), runnerRuntimeTestTimeout)
	defer cancel()
	if err := h.assistant.testRunnerCLI(ctx, runner.ID, provider, runnerLogin, user); err != nil {
		status, message := assistantGenerationFailure(ctx, err)
		if status == http.StatusGatewayTimeout {
			message = "CLI test timed out; check the connection between the runner and the model service"
		} else if strings.Contains(err.Error(), "执行机器未安装 CLI") || strings.Contains(err.Error(), "is not installed on the runner") { // i18n:zh-compat
			message = "this CLI is not installed on the runner"
		} else if assistantFailureGeneric(classifyAssistantFailure(ctx, err).Code) {
			message = "CLI test failed; check the CLI, authentication and model service settings on the runner"
		}
		c.JSON(status, gin.H{"error": message})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
