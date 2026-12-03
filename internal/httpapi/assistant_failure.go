package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/engine"
	"agentflow/internal/runtime"
)

var errAssistantMissingResult = errors.New("CLI did not return a non-empty answer in type=result")
var errAssistantExecutionUnavailable = errors.New("conversation execution machine unavailable")
var errAssistantRunnerAccessRevoked = errors.New("the runner bound to this conversation is not available to you right now; start a new conversation or ask the person who bound the runner to restore sharing")

func assistantCLIMaxTurns(text string) bool {
	text = strings.ToLower(strings.TrimSpace(text))
	return strings.HasPrefix(text, "max turns (") && strings.HasSuffix(text, ") exceeded")
}

// Some CLI failures are emitted as assistant text instead of type=result.
// Keep their terminal cause even when the process itself exits successfully.
func assistantCLIStreamFailure(line string) error {
	var event struct {
		Type    string          `json:"type"`
		Error   json.RawMessage `json:"error"`
		Message struct {
			Content []struct {
				Text string `json:"text"`
			} `json:"content"`
		} `json:"message"`
	}
	if json.Unmarshal([]byte(line), &event) != nil {
		return nil
	}
	if event.Type == "assistant" {
		for _, block := range event.Message.Content {
			if assistantCLIMaxTurns(block.Text) {
				return runtime.ErrMaxTurns
			}
		}
	}
	if event.Type == "error" {
		var message string
		if json.Unmarshal(event.Error, &message) != nil {
			var detail struct {
				Message string `json:"message"`
			}
			_ = json.Unmarshal(event.Error, &detail)
			message = detail.Message
		}
		if assistantCLIMaxTurns(message) {
			return runtime.ErrMaxTurns
		}
		if strings.TrimSpace(message) != "" {
			return errors.New(message)
		}
	}
	return nil
}

// Summaries use fixed wording; sanitized provider details are available in the
// diagnostic report instead of interpolating arbitrary stderr into the UI.
func assistantGenerationFailure(ctx context.Context, err error) (int, string) {
	failure := classifyAssistantFailure(ctx, err)
	status := http.StatusBadGateway
	switch failure.Code {
	case "EXECUTION_MACHINE_ACCESS_REVOKED":
		status = http.StatusForbidden
	case "SHARED_SESSION_BUSY":
		status = http.StatusConflict
	case "CONVERSATION_STATE_ERROR":
		status = http.StatusInternalServerError
	case "EXECUTION_MACHINE_UNAVAILABLE", "WORKSPACE_BOUND_ELSEWHERE", "WORKSPACE_REBOUND":
		status = http.StatusServiceUnavailable
	case "EXECUTION_CANCELLED", "EXECUTION_TIMEOUT":
		status = http.StatusGatewayTimeout
	}
	return status, failure.Message
}

func classifyAssistantFailure(ctx context.Context, err error) domain.AssistantFailure {
	// i18n:zh-compat the generic Message is wire text matched by chatbot cli-install.jsx.
	f := domain.AssistantFailure{Code: "GENERATION_FAILED", Phase: "execution", Message: "AI 助手生成失败，具体原因见诊断信息", Suggestion: "Download the diagnostics and pass them to an administrator; check which operations already ran before retrying."}
	if err == nil {
		return f
	}
	if errors.Is(ctx.Err(), context.DeadlineExceeded) || errors.Is(err, context.DeadlineExceeded) {
		f.Code, f.Message = "EXECUTION_TIMEOUT", "Generation was cancelled or timed out. Try again."
		return f
	}
	if ctx.Err() != nil || errors.Is(err, context.Canceled) {
		f.Code, f.Message = "EXECUTION_CANCELLED", "Generation was cancelled or timed out. Try again."
		return f
	}
	if errors.Is(err, runtime.ErrMaxTurns) || assistantCLIMaxTurns(err.Error()) {
		f.Code, f.Message = "EXECUTION_LIMIT", "The AI assistant reached its turn limit and could not finish the answer. Try again."
		return f
	}
	if errors.Is(err, errAssistantNativeBusy) {
		f.Code, f.Phase, f.Message, f.Suggestion = "SHARED_SESSION_BUSY", "setup", errAssistantNativeBusy.Error(), "Wait for the running request to finish before sending another message."
		return f
	}
	var stateErr *runtime.ConversationStateError
	if errors.As(err, &stateErr) {
		f.Code, f.Phase, f.Message, f.Suggestion = "CONVERSATION_STATE_ERROR", "setup", stateErr.Error(), "Ask an administrator to check the conversation path in the message."
		return f
	}
	if errors.Is(err, errAssistantRunnerAccessRevoked) {
		f.Code, f.Phase, f.Message, f.Suggestion = "EXECUTION_MACHINE_ACCESS_REVOKED", "setup", errAssistantRunnerAccessRevoked.Error(), ""
		return f
	}
	if errors.Is(err, errAssistantExecutionUnavailable) {
		f.Code, f.Phase, f.Message, f.Suggestion = "EXECUTION_MACHINE_UNAVAILABLE", "setup", "The runner bound to this conversation is temporarily unavailable. Wait for the original runner to recover and try again.", "The conversation is pinned to its original runner. Make sure that runner is online, then try again."
		return f
	}
	if errors.Is(err, engine.ErrConversationWorkspaceBound) {
		f.Code, f.Phase, f.Message, f.Suggestion = "WORKSPACE_BOUND_ELSEWHERE", "setup", "The workspace is still bound to another LoopForge instance. Wait for that instance to recover and try again.", "Make sure the instance that holds the workspace is still online; if it has gone offline, a retry is taken over by this instance."
		return f
	}
	if errors.Is(err, engine.ErrConversationWorkspaceLost) {
		f.Code, f.Phase, f.Message, f.Suggestion = "WORKSPACE_REBOUND", "setup", engine.ErrConversationWorkspaceLost.Error(), "Resend the previous message."
		return f
	}
	var missing assistantCLIMissingError
	if errors.As(err, &missing) {
		f.Code, f.Phase, f.Message = "CLI_NOT_INSTALLED", "setup", missing.Error()
		if runtime.OnDemandInstallable(missing.engine) {
			f.Suggestion = "You can install this executor from the conversation, then resend after it is installed."
		}
		return f
	}
	// The process error usually carries the CLI's stderr tail. Classify the
	// error itself first so unrelated stderr words (an earlier retry warning,
	// sandbox notices) cannot outrank the real cause; stderr is the fallback.
	f, _ = classifyAssistantFailureParts(f, err)
	var compacted assistantContextCompactedError
	if f.Code == "CONTEXT_LIMIT_EXCEEDED" && errors.As(err, &compacted) {
		f.Suggestion = "The system tried compacting earlier history but the limit is still exceeded. Shorten this turn's input, switch to a model with a larger context, or start a new conversation."
	}
	return f
}

// assistantFailureGeneric reports codes that only say "the CLI failed" and
// leave room for a more specific cause from stderr or structured events.
func assistantFailureGeneric(code string) bool {
	return code == "GENERATION_FAILED" || code == "CLI_EXIT_NONZERO" || code == "MISSING_RESULT"
}

// classifyAssistantFailureParts classifies the error text before its stderr
// tail first; specific reports whether that part alone named the cause.
func classifyAssistantFailureParts(f domain.AssistantFailure, err error) (domain.AssistantFailure, bool) {
	head, tail, _ := strings.Cut(err.Error(), "; stderr=")
	c := classifyAssistantFailureText(f, err, head)
	if !assistantFailureGeneric(c.Code) || tail == "" {
		return c, !assistantFailureGeneric(c.Code)
	}
	if t := classifyAssistantFailureText(f, err, tail); !assistantFailureGeneric(t.Code) {
		return t, false
	}
	return c, false
}

// assistantQuotaWording names an exhausted balance or quota in the
// provider's own words.
var assistantQuotaWording = []string{"insufficient_quota", "quota exceeded", "credit balance", "insufficient balance", "insufficient credits", "insufficient account balance", "insufficient_balance", "billing", "额度不足", "余额不足"} // i18n:zh-compat provider wording

func assistantQuotaExceeded(f domain.AssistantFailure) domain.AssistantFailure {
	f.Code, f.Phase, f.Message, f.Suggestion = "QUOTA_EXCEEDED", "provider", "The model service quota is used up, so generation cannot continue.", "Check the balance or quota of the model service."
	return f
}

var assistantModelMissingRe = regexp.MustCompile("(?i)\\bmodel\\s+[`'\"]?[^\\s`'\"]*[`'\"]?\\s*(?:does not exist|not found|is not available)")

func classifyAssistantFailureText(f domain.AssistantFailure, err error, text string) domain.AssistantFailure {
	var credential assistantCredentialError
	if errors.As(err, &credential) {
		f.Code, f.Phase, f.Message = "AUTHENTICATION_FAILED", "provider", credential.Error()
		f.StatusCode = credential.status
		f.Suggestion = "Check the API Key and Base URL of the CLI in use."
		if credential.status == http.StatusForbidden {
			f.Code = "PERMISSION_DENIED"
			f.Suggestion = "Ask the model service administrator to confirm the project and model permissions of this account."
		}
		return f
	}
	status := assistantHTTPStatus(text)
	var credentialFailure assistantCredentialError
	codeBuddyCredential := errors.As(err, &credentialFailure) && credentialFailure.engine == assistantEngineCodeBuddy
	message := strings.ToLower(text)
	has := func(parts ...string) bool {
		for _, p := range parts {
			if strings.Contains(message, p) {
				return true
			}
		}
		return false
	}
	switch {
	case status == http.StatusPaymentRequired:
		f.Code, f.Phase, f.Message, f.Suggestion = "QUOTA_EXCEEDED", "provider", "The model service requires payment (HTTP 402).", "Check the balance and billing status of the model service account."
		if has("insufficient balance", "insufficient_balance", "余额不足") { // i18n:zh-compat provider wording
			f.Message = "The model service account balance is insufficient (HTTP 402)."
		}
	case has("本机登录态", "local login on the runner", "local login state of"): // i18n:zh-compat
		f.Code, f.Phase, f.Message, f.Suggestion = "RUNNER_LOGIN_REQUIRED", "setup", "The CLI local login on the runner is unavailable. Check the CLI login on the runner.", "Check the CLI login under the system account that runs the Runner, or switch to personal credentials."
	case has("执行机器需升级至", "runner must be upgraded to"): // i18n:zh-compat
		f.Code, f.Phase, f.Message, f.Suggestion = "EXECUTION_MACHINE_UPDATE_REQUIRED", "setup", "The runner version is too old. Upgrade the Runner and try again.", "Upgrade the Runner on the runner machine and try again."
	case has("执行机器未安装 cli", "is not installed on the runner"): // i18n:zh-compat
		// Reported by the runner (internal/runner, internal/runtime) when the
		// session's CLI is not on that machine; installing it on the platform
		// server would not help, so this is not CLI_NOT_INSTALLED.
		f.Code, f.Phase, f.Message, f.Suggestion = "EXECUTION_MACHINE_CLI_MISSING", "setup", "The CLI selected for this conversation is not installed on the runner.", "Install that CLI on the runner and restart the Runner, switch to an executor installed on this machine, or use another runner."
	case has(assistantQuotaWording...):
		// Quota wording outranks the status it arrives with: OpenAI reports
		// an exhausted quota as HTTP 429 insufficient_quota.
		f = assistantQuotaExceeded(f)
	case has("rate limit", "rate_limit", "too many requests", "http 429", "status 429", "status code 429", "status=429"):
		f.Code, f.Phase, f.Message, f.Suggestion = "RATE_LIMITED", "provider", "The model service is rate limiting requests (429).", "Try again later, or check the rate limit settings of the model service."
	case status == http.StatusForbidden:
		f.Code, f.Phase, f.Message, f.Suggestion = "PERMISSION_DENIED", "provider", "The model service denied access (HTTP 403).", "Check the permissions of the API Key and the models it can access."
		if codeBuddyCredential {
			f.Message = credentialFailure.Error()
		}
	case errors.Is(err, errAssistantCredentialRejected), status == http.StatusUnauthorized, has("unauthorized", "invalid api key", "invalid_api_key", "invalid token", "api key expired", "invalid credential", "authentication_error"):
		f.Code, f.Phase, f.Message, f.Suggestion = "AUTHENTICATION_FAILED", "provider", "The model service credential is invalid or expired. Check your personal settings and try again.", "Check the API Key and Base URL of the CLI in use."
		if err == errAssistantCredentialRejected || codeBuddyCredential {
			f.Message = err.Error()
		}
	case has("payment required"):
		f = assistantQuotaExceeded(f)
	case has("forbidden"):
		f.Code, f.Phase, f.Message, f.Suggestion = "PERMISSION_DENIED", "provider", "The model service denied access.", "Check the permissions of the API Key and the models it can access."
	case has("context_length", "context window", "maximum context", "prompt is too long", "too many tokens"):
		f.Code, f.Phase, f.Message, f.Suggestion = "CONTEXT_LIMIT_EXCEEDED", "provider", "The conversation exceeds the model's context limit.", "Shorten the input, start a new conversation, or use a model with a larger context."
	case has("model_not_found", "model not found", "unknown model", "model does not exist") || assistantModelMissingRe.MatchString(text):
		f.Code, f.Phase, f.Message, f.Suggestion = "MODEL_UNAVAILABLE", "provider", "The selected model does not exist or this account cannot use it.", "Check the model name and access permissions, or switch models."
	case has("upstream unavailable", "service unavailable", "bad gateway", "gateway timeout", "http 502", "http 503", "http 504", "status 502", "status 503", "status 504", "status code 502", "status code 503", "status code 504", "overloaded", "servers are currently busy"):
		f.Code, f.Phase, f.Message, f.Suggestion = "UPSTREAM_UNAVAILABLE", "provider", "The model service is temporarily unavailable.", "Try again later, or switch model services."
	case has("connection refused", "connection reset", "connection closed", "network interrupted", "network error", "network_error", "no such host", "dial tcp", "tls handshake", "tls: ", "i/o timeout", "broken pipe", "stream disconnected", "econnreset", "econnrefused", "unexpected eof"):
		f.Code, f.Phase, f.Message, f.Suggestion = "NETWORK_ERROR", "connection", "The CLI could not reach the model service, or the connection was interrupted.", "Check the model service address, network, and proxy settings."
	default:
		var exit *exec.ExitError
		var path *os.PathError
		switch {
		case errors.As(err, &path), errors.Is(err, exec.ErrNotFound):
			f.Code, f.Phase, f.Message, f.Suggestion = "CLI_START_FAILED", "setup", "The CLI failed to start or initialize.", "Ask an administrator to check the CLI installation, directories, and file permissions."
		case errors.Is(err, errAssistantMissingResult):
			f.Code, f.Phase, f.Message = "MISSING_RESULT", "protocol", "The AI assistant stopped before returning a complete answer. Try again."
		case errors.As(err, &exit), has("exit status"):
			f.Code, f.Message = "CLI_EXIT_NONZERO", "The CLI exited unexpectedly and did not finish this turn's reply."
		}
	}
	if f.Phase == "provider" && status >= 400 && status <= 599 {
		f.StatusCode = status
	}
	return f
}

// assistantGenerationFailedMessage is the generic generation failure. A CLI
// that was missing is reported separately, and a finished install replaces
// both that report and this generic text.
const assistantGenerationFailedMessage = "AI 助手生成失败，请稍后重试" // i18n:zh-compat persisted/wire text matched by chatbot App.jsx, cli-install.jsx and repo.ReplaceInstalledCLIFailure
