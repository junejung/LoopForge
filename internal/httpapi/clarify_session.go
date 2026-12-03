package httpapi

import (
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"agentflow/internal/domain"
	"agentflow/internal/runtime"
)

func clarifySessionBase() string {
	if override := strings.TrimSpace(os.Getenv("AGENTFLOW_CLARIFY_SESSION_DIR")); override != "" {
		return override
	}
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		home = os.TempDir()
	}
	return filepath.Join(home, ".agentflow", "clarify-sessions")
}

func clarifyCLIHome(userID int64) string {
	return filepath.Join(clarifySessionBase(), strconv.FormatInt(userID, 10), "home")
}

// Older assessments have no owner metadata. Only resume those when the
// conversation actually exists inside the current responsible user's HOME.
func canResumeClarifySession(homeDir, sessionID string, sessionUserID, userID int64) bool {
	if sessionUserID != 0 && sessionUserID != userID {
		return false
	}
	if sessionID == "" || strings.ContainsAny(sessionID, `/\\*?[]`) || sessionID == "." || sessionID == ".." {
		return false
	}
	files, err := filepath.Glob(filepath.Join(homeDir, ".codebuddy", "projects", "*", sessionID+".jsonl"))
	if err != nil {
		return false
	}
	for _, file := range files {
		if info, err := os.Stat(file); err == nil && info.Mode().IsRegular() && info.Size() > 0 {
			return true
		}
	}
	return false
}

// CodeBuddy can report a missing resume conversation but still exit with 0.
// Inspect error envelopes as well as the OS exit status so the caller can
// rebuild the conversation from stored history instead of retrying resume.
func clarifySessionOutputError(output string) error {
	for _, line := range strings.Split(output, "\n") {
		var event struct {
			Type    string `json:"type"`
			IsError bool   `json:"is_error"`
		}
		if json.Unmarshal([]byte(line), &event) != nil || (event.Type != "error" && !(event.Type == "result" && event.IsError)) {
			continue
		}
		lower := strings.ToLower(line)
		if strings.Contains(lower, "sessionnotfounderror") || strings.Contains(lower, "no conversation found with session id") {
			return fmt.Errorf("clarification session not found; cannot resume")
		}
	}
	return nil
}

func clarifyWorkspaceDir(userID int64, key string) string {
	key = filepath.Base(strings.TrimSpace(key))
	if key == "" || key == "." || key == ".." {
		key = "draft"
	}
	return filepath.Join(clarifySessionBase(), strconv.FormatInt(userID, 10), "ws", key)
}

func ensureClarifySessionDirs(userID int64) error {
	return os.MkdirAll(filepath.Join(clarifyCLIHome(userID), "tmp"), 0o700)
}

func ensureClarifyWorkspace(userID int64, key string) (string, error) {
	dir := clarifyWorkspaceDir(userID, key)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

func resetClarifyWorkspaceLinks(dir string) {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return
	}
	for _, entry := range entries {
		path := filepath.Join(dir, entry.Name())
		info, err := os.Lstat(path)
		if err != nil {
			continue
		}
		if info.Mode()&os.ModeSymlink != 0 {
			_ = os.Remove(path)
		}
	}
}

// materializeClarifyRepo places a real directory tree at dest so CodeBuddy
// Read/Grep/Glob can see the files. Out-of-tree symlinks are invisible to those
// tools even when they point at a valid cache checkout.
//
// First turns (refresh=true) recopy from src. Later turns reuse an existing
// real directory. Leftover symlinks from older sessions are always replaced.
func materializeClarifyRepo(src, dest string, refresh bool) error {
	src = filepath.Clean(strings.TrimSpace(src))
	dest = filepath.Clean(strings.TrimSpace(dest))
	if src == "" || dest == "" {
		return fmt.Errorf("empty clarify repo path")
	}
	if src == dest {
		return fmt.Errorf("clarify repo source and destination are the same")
	}
	info, err := os.Lstat(dest)
	if err == nil {
		isLink := info.Mode()&os.ModeSymlink != 0
		if !isLink && info.IsDir() && !refresh {
			return nil
		}
		if err := os.RemoveAll(dest); err != nil {
			return err
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	return cloneClarifyTree(src, dest)
}

func cloneClarifyTree(src, dest string) error {
	srcInfo, err := os.Stat(src)
	if err != nil {
		return err
	}
	if !srcInfo.IsDir() {
		return fmt.Errorf("clarify repo source is not a directory: %s", src)
	}
	return filepath.WalkDir(src, func(path string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() && d.Name() == ".git" {
			return fs.SkipDir
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return err
		}
		target := dest
		if rel != "." {
			target = filepath.Join(dest, rel)
		}
		if d.IsDir() {
			return os.MkdirAll(target, 0o700)
		}
		if !d.Type().IsRegular() {
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return err
		}
		if err := os.Link(path, target); err == nil {
			return nil
		}
		return copyClarifyFile(path, target)
	})
}

func copyClarifyFile(src, dest string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	info, err := in.Stat()
	if err != nil {
		return err
	}
	mode := info.Mode().Perm()
	if mode == 0 {
		mode = 0o600
	}
	out, err := os.OpenFile(dest, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, in)
	closeErr := out.Close()
	if copyErr != nil {
		return copyErr
	}
	return closeErr
}

type clarifyCommandOpts struct {
	Bin, Model, Prompt, RunID, SessionID string
	Resume                               bool
	Native                               bool
	MCPConfig, Settings                  string
	SubmitOnly                           bool
}

func prepareClarifyCommand(bin, model, prompt, runID, sessionID string, resume bool) (runtime.CommandSpec, error) {
	return prepareClarifyCommandWith(clarifyCommandOpts{Bin: bin, Model: model, Prompt: prompt, RunID: runID, SessionID: sessionID, Resume: resume, Native: true})
}

func prepareClarifyCommandWith(opts clarifyCommandOpts) (runtime.CommandSpec, error) {
	args := []string{"-p", "--max-turns", "500", "--output-format", "stream-json", "--include-partial-messages"}
	if strings.TrimSpace(opts.MCPConfig) != "" {
		args = append(args, "--mcp-config", opts.MCPConfig, "--strict-mcp-config")
		if strings.TrimSpace(opts.Settings) != "" {
			args = append(args, "--settings", opts.Settings)
		}
	}
	inv := runtime.InvocationOptions{RunID: opts.RunID, NodeID: "clarify"}
	if opts.Resume && strings.TrimSpace(opts.SessionID) != "" {
		inv.ResumeSessionID = opts.SessionID
	} else if strings.TrimSpace(opts.SessionID) != "" {
		args = append(args, "--session-id", opts.SessionID)
	}
	ex := domain.ExecutorDefinition{Kind: "codebuddy", Binary: opts.Bin, Model: opts.Model, Args: args}
	command, err := runtime.PrepareProviderCommand(ex, opts.Prompt, "local", inv)
	if err != nil {
		return runtime.CommandSpec{}, err
	}
	command.Argv = applyNativeToolSafety(command.Argv, AgentToolClarify)
	if opts.SubmitOnly {
		command.Argv = appendDisallowedTools(command.Argv, "Read,Grep,Glob")
	}
	if strings.TrimSpace(opts.MCPConfig) != "" {
		command = command.WithMCPStartupWait(agentToolSessionMCPStartupWait)
	}
	return runtime.PromptOnStdin(command, opts.Prompt), nil
}

func appendDisallowedTools(argv []string, extra string) []string {
	extra = strings.TrimSpace(extra)
	if extra == "" {
		return argv
	}
	for i, arg := range argv {
		if arg == "--disallowedTools" && i+1 < len(argv) {
			cur := strings.TrimSpace(argv[i+1])
			if cur == "" {
				argv[i+1] = extra
			} else {
				argv[i+1] = cur + "," + extra
			}
			return argv
		}
	}
	return append(argv, "--disallowedTools", extra)
}

func captureClarifySessionID(line string) string {
	var event map[string]any
	if json.Unmarshal([]byte(line), &event) != nil {
		return ""
	}
	sid, _ := event["session_id"].(string)
	return strings.TrimSpace(sid)
}

// clarifyResumeTurnPrompt re-anchors every resumed round on the original
// work item: long sessions otherwise drift toward whatever the latest answer
// or the code just read happened to mention.
func clarifyResumeTurnPrompt(title, message string, assistantRounds int) string {
	msg := strings.TrimSpace(message)
	if msg == "" {
		msg = "Continue clarifying based on the information already in the conversation."
	}
	var b strings.Builder
	b.WriteString("This is the user's reply to this round of clarification. Continue from the code, source ticket, comments and conversation already read in this session; do not repeat questions already asked, and do not re-read the same source ticket/comments/documents that were read successfully.")
	if title = strings.TrimSpace(title); title != "" {
		b.WriteString("\nScope anchor: this round clarifies only \"" + title + "\" itself; follow the scope rules set in the first round. If the user's answer brings up a new request outside this requirement, do not follow up on it; write it under \"Out of scope\" in the summary and suggest filing a separate requirement.")
	}
	b.WriteString(clarifyRoundBudgetHint(assistantRounds))
	b.WriteString(" When done, call submit_clarification.\nUser: ")
	b.WriteString(msg)
	return b.String()
}

// clarifyRoundBudgetHint nudges the model to conclude once several rounds
// have passed; without a stop condition it keeps finding "new" questions,
// and the only new ones left are about neighbouring features.
func clarifyRoundBudgetHint(assistantRounds int) string {
	if assistantRounds < 3 {
		return ""
	}
	return fmt.Sprintf("\n%d rounds of clarification so far: unless a gap remains that blocks starting work without an answer, give the conclusion now (ready=true), and make reasonable assumptions for the remaining uncertainties following existing code conventions and write them into the summary.", assistantRounds)
}

func clarifyNativeRetryPrompt() string {
	return "The previous attempt did not submit a valid clarification result, and this round is not finished. Fix the problems reported by the tool validation and call submit_clarification again. ready=false must come with concrete questions, not just a summary; a multiple-choice question's options must include at least two distinct options, and an open-ended question sets freeText=true, options=[]. If no gap actually blocks starting work, submit ready=true with a summary."
}

func isClarifyProtocolObject(v any) bool {
	m, ok := v.(map[string]any)
	if !ok || m == nil {
		return false
	}
	if _, ok := m["summary"]; ok {
		return true
	}
	if _, ok := m["questions"]; ok {
		return true
	}
	if _, ok := m["ready"]; ok {
		return true
	}
	if _, ok := m["mcpCalls"]; ok {
		return true
	}
	return false
}

func classifyClarifyProtocolError(err error) string {
	if err == nil {
		return "ok"
	}
	msg := err.Error()
	switch {
	case strings.Contains(msg, "未返回 JSON") || strings.Contains(msg, "did not return JSON"): // i18n:zh-compat
		return "invalid_json"
	case strings.Contains(msg, "缺少 summary") || strings.Contains(msg, "missing summary"): // i18n:zh-compat
		return "ready_missing_summary"
	case strings.Contains(msg, "既没有 questions") || strings.Contains(msg, "no questions and no conclusion"): // i18n:zh-compat
		return "empty_questions"
	case strings.Contains(msg, "问题文本为空") || strings.Contains(msg, "question text is empty"): // i18n:zh-compat
		return "empty_question_text"
	default:
		return "invalid_schema"
	}
}

func clarifySystemPrompt(intro, mcpStep, focus string) string {
	return fmt.Sprintf(`%s
1. Use Read/Grep/Glob to read the code in the current working directory and locate where this work item changes and how it is implemented today
%s
3. Focusing on %s, judge from the code, the source ticket/comments and the conversation history what blocking information is still missing
4. When done, call submit_clarification. The round ends only when that tool is called.

Scope rules (most important):
- The title and description under "## Requirement" are the boundary of this scope. Clarify only what is needed to finish this one requirement; you are not responsible for planning the whole module or project
- Read code to locate the change points and confirm existing behavior, not to look for other things that could be done along the way. Do not ask about adjacent features, historical problems, optimizations or future extensions you see in the code
- Do not ask questions or offer options that widen the scope (for example "also support X?", "change Y while we're at it?", "should other pages change too?"). If an adjacent item is truly worth flagging, add one line under "Out of scope" in the summary
- When the user's answer brings up a new request outside this requirement, do not follow up on it; record it under "Out of scope" and suggest filing a separate requirement
- Do not ask questions just to have questions: assume details that can reasonably follow existing code conventions and note them in the summary; set ready=true when no gap blocks starting work

Questions must be specific and grounded in the code:
- Do not ask "what is the scope?"; ask "the requirement says to change X, X is handled by A in the code: change A, or add a new entry point?" -- the question must be about something the original requirement already mentions
- Ask only 1-3 of the most critical new questions per round and put them in questions; do not just list gaps in the summary
- When ready=false there must be questions. A multiple-choice question must offer at least two distinct, concrete, actionable options, all within this requirement's scope; for input such as a path or a count use freeText=true, options=[], multiSelect=false, and do not invent options
- When ready=true, give the conclusion in the summary under the sections "In scope / Out of scope / Acceptance criteria / Assumptions"
- If tool validation fails, fix the arguments and resubmit
- TAPD id, workspace_id and entry_id must be strings
- In your reasoning, tell the user in English that you are reading the code or the source ticket
`, intro, mcpStep, focus)
}
