package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/gin-gonic/gin"

	"agentflow/internal/auth"
	"agentflow/internal/domain"
)

const (
	assistantProposalStart = "start"
	assistantProposalEnd   = "end"

	assistantProposalReasonMax = 500
)

// assistantProposal marks a draft Main Bot submits on its own to hand work to
// a LOOP. Roles never need one: Main Bot dispatches them directly.
type assistantProposal struct {
	Reason string `json:"reason"`
	// Timing is start when the whole request belongs to the LOOP and Main Bot
	// asks before doing the work, end when Main Bot finished its part and
	// offers follow-up work the turn does not depend on.
	Timing string `json:"timing"`
	// ExpiresAt is when an unanswered timing=start proposal hands the work
	// back to Main Bot. Host-stamped; model output never sets it.
	ExpiresAt *time.Time `json:"expiresAt,omitempty"`
}

func assistantProposalSchema() map[string]any {
	return map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []string{"reason", "timing"},
		"description":          "Proposal to use a LOOP: required when the user did not @ a LOOP or ask for a LOOP or the full flow and you decided on your own to hand the work to a LOOP (issues_save that creates a requirement bound to a LOOP, issues_dispatch, runs_start); leave it out when the user asked explicitly",
		"properties": map[string]any{
			"reason": map[string]any{"type": "string", "description": "One sentence on why this work is better suited to a LOOP"},
			"timing": map[string]any{"type": "string", "enum": []string{assistantProposalStart, assistantProposalEnd}, "description": "start: the whole job goes to the LOOP and you have not started; end: you finished your own part and this is optional follow-up work"},
		},
	}
}

// assistantSOPDraft reports whether a draft hands work to a LOOP: dispatching
// an issue, starting a run, or a new requirement bound to a LOOP, which is how
// the LOOP route starts when the requirement does not exist yet.
func assistantSOPDraft(d assistantDraft) bool {
	switch d.Tool {
	case "issues_dispatch", "runs_start":
		return true
	case "issues_save":
		var body struct {
			ID string `json:"id"`
		}
		_ = json.Unmarshal(d.Body, &body)
		return strings.TrimSpace(body.ID) == "" && assistantProposalTarget(d) != ""
	default:
		return false
	}
}

func validateAssistantProposal(d *assistantDraft) error {
	if d.Proposal != nil && !assistantSOPDraft(*d) {
		d.Proposal = nil
	}
	if d.Proposal == nil {
		return nil
	}
	d.Proposal.Reason = truncateRunes(strings.TrimSpace(d.Proposal.Reason), assistantProposalReasonMax)
	d.Proposal.Timing = strings.TrimSpace(d.Proposal.Timing)
	if d.Proposal.Timing != assistantProposalStart && d.Proposal.Timing != assistantProposalEnd {
		return fmt.Errorf("proposal.timing must be start or end")
	}
	if d.Proposal.Reason == "" {
		return fmt.Errorf("proposal.reason must not be empty; say in one sentence why a LOOP is the better fit")
	}
	return nil
}

// assistantProposalTarget names what a proposal hands the work to: the issue
// whose LOOP it dispatches, or the LOOP it starts or binds.
func assistantProposalTarget(d assistantDraft) string {
	if d.Tool == "issues_dispatch" {
		return assistantPathValue(d.Path, "id")
	}
	var body struct {
		WorkflowID string `json:"workflowId"`
		SOPMode    string `json:"sopMode"`
	}
	_ = json.Unmarshal(d.Body, &body)
	// A requirement that opts out of LOOP drops its workflowId on save.
	if (domain.Issue{SOPMode: body.SOPMode}).WithoutSOP() {
		return ""
	}
	return strings.TrimSpace(body.WorkflowID)
}

// assistantProposalHistory is what the transcript says about earlier
// proposals: whether the user turned them off and in which message, which
// ones were declined, whether an optional add-on was ever declined, and
// whether the latest answered one was taken.
type assistantProposalHistory struct {
	Muted       bool
	MutedAt     int
	DeclinedEnd bool
	Accepted    bool
	Declined    map[string]string
}

func proposalHistory(messages []assistantMessage) assistantProposalHistory {
	out := assistantProposalHistory{MutedAt: -1, Declined: map[string]string{}}
	for i, message := range messages {
		if message.Role != "assistant" {
			continue
		}
		var reply struct {
			Drafts []assistantDraft `json:"drafts"`
		}
		if json.Unmarshal([]byte(message.Content), &reply) != nil {
			continue
		}
		for _, d := range reply.Drafts {
			if d.Proposal == nil {
				continue
			}
			switch d.Decision {
			case domain.AssistantProposalAccepted:
				out.Accepted = true
			case "":
				// "Approve for me" runs an approved proposal without anyone answering it.
				if d.Saved {
					out.Accepted = true
				}
			case domain.AssistantProposalMuted:
				out.Muted, out.MutedAt = true, i
				fallthrough
			case domain.AssistantProposalDeclined:
				out.Accepted = false
				out.Declined[assistantProposalTarget(d)] = assistantProposalLabel(d)
				out.DeclinedEnd = out.DeclinedEnd || d.Proposal.Timing == assistantProposalEnd
			case domain.AssistantProposalExpired:
				// Main Bot already took this one over; asking again would
				// block the conversation a second time.
				out.Accepted = false
				out.Declined[assistantProposalTarget(d)] = assistantProposalLabel(d)
			}
		}
	}
	return out
}

func assistantProposalLabel(d assistantDraft) string {
	if d.Tool == "issues_dispatch" {
		return "dispatch the LOOP for requirement " + assistantProposalTarget(d)
	}
	return "start LOOP " + assistantProposalTarget(d)
}

// delegationContext tells Main Bot when to hand work to a role or a LOOP on
// its own, only for what the user turned on in the AI assistant settings, and,
// whenever the project has LOOPs, that outside full access a LOOP it picks
// itself needs the user's or the reviewer's consent. Roles are always
// dispatched directly.
func delegationContext(req *assistantRequest, prefs domain.AssistantPreferences, mode string, hasSOP bool) string {
	if strings.TrimSpace(req.ProjectID) == "" {
		return ""
	}
	var b strings.Builder
	if prefs.ProactiveRoles || prefs.ProactiveSOPs {
		b.WriteString(assistantDelegationHeading)
		b.WriteString(assistantDelegationSelf)
		b.WriteString(assistantDelegationSkill)
		if prefs.ProactiveRoles {
			b.WriteString(assistantDelegationRole)
			b.WriteString(assistantDelegationRoleCheck)
		}
		if prefs.ProactiveSOPs {
			b.WriteString(assistantDelegationSOP)
			if mode == AssistantApprovalAuto {
				b.WriteString(assistantDelegationSOPAuto)
			}
		}
	}
	if mode == AssistantApprovalAuto || !hasSOP {
		return b.String()
	}
	if mode == AssistantApprovalAssisted {
		b.WriteString("## How approval works for handing work to a LOOP\n")
		b.WriteString("Current mode is Approve for me: when you decide on your own to use a LOOP, call the write tool directly (issues_save bound to a LOOP when the requirement does not exist yet, issues_dispatch when it already exists). An independent AI review decides whether this should go to a LOOP, so there is no draft card to submit. If it is refused, adjust to the stated reason or handle it yourself.\n")
		return b.String()
	}
	b.WriteString("## Ask before handing work to a LOOP\n")
	b.WriteString(assistantProposalRules)
	history := proposalHistory(req.Messages)
	if history.Muted {
		b.WriteString("The user turned off LOOP proposals in this conversation: do not submit any draft with a proposal; do the user's request yourself.\n")
	} else if len(history.Declined) > 0 {
		labels := make([]string, 0, len(history.Declined))
		for _, label := range history.Declined {
			labels = append(labels, label)
		}
		b.WriteString("The user declined these proposals in this conversation; do not propose them again: " + strings.Join(labels, ", ") + ".\n")
		if history.DeclinedEnd {
			b.WriteString("The user declined a timing=end follow-up proposal in this conversation: do not propose anything with timing=end again.\n")
		}
	}
	return b.String()
}

// assistantInstructionsContext carries the user's own rules for Main Bot.
func assistantInstructionsContext(prefs domain.AssistantPreferences) string {
	text := strings.TrimSpace(prefs.Instructions)
	if text == "" {
		return ""
	}
	return "## Custom rules from the user\nThese are the rules the user wrote in the AI assistant settings; follow them as long as they do not conflict with the platform rules or the approval mode:\n" + text + "\n"
}

const (
	assistantDelegationHeading   = "## Do it yourself, use a skill, or hand off to a role or LOOP\n"
	assistantDelegationSelf      = "- Default to doing it yourself: Q&A, explanations, read-only queries, small changes, and anything the user told you to do (\"you do it\", \"just change it\").\n"
	assistantDelegationSkill     = "- Skill: when the task matches a skill's description, load it with the Skill tool first and follow its instructions; loading a skill needs no user confirmation.\n"
	assistantDelegationRole      = "- Dispatch a role: the whole job is one role's core duty (such as an independent review or a full test pass) and is not small; or your code changes this turn touch places where mistakes are costly (money/points, concurrency, authentication and permissions, data migrations, external interfaces) and a review or test role should check them independently; or several pieces of work are independent and can run in parallel. When one of these applies, dispatch the matching subagent directly with the Agent tool, with no need to ask for consent; before dispatching, tell the user in one sentence who it goes to and why.\n"
	assistantDelegationRoleCheck = "- Final check: before replying, look back. If this turn changed the high-risk code described above and the project has a review or test role, first dispatch it with the Agent tool for an independent check (the prompt should name the repository, the changed files and the points to check closely), verify its conclusion, and report both together; otherwise reply as usual.\n"
	assistantDelegationSOP       = "- Use a LOOP: the user asks for a new requirement or feature that lands in a repository (not a bug fix or a small change) and the project has a LOOP that fits; \"push this forward\", \"deliver this\" or \"do this requirement\" is this kind of request. Hand it to the LOOP before you start implementing; do not do it all yourself first and mention it afterwards.\n"
	assistantDelegationSOPAuto   = "Current mode is Full access: when you use a LOOP, call the write tool directly (issues_save bound to a LOOP when the requirement does not exist yet, issues_dispatch when it already exists) and say in your reply which LOOP you handed it to and why.\n"

	assistantProposalRules = `When the user did not @ a LOOP or ask for a LOOP or the full flow, a hand-off to a LOOP that you decide on yourself is a proposal: submit it in drafts with proposal={reason, timing}. When the requirement does not exist yet, submit issues_save bound to a LOOP (body with workflowId); that card is the proposal. When the requirement already exists, submit issues_dispatch. Once the user accepts, later dispatches are what the user asked for and carry no proposal.
- Merely saying "push this forward", "deliver this" or "implement this requirement" does not count as naming a LOOP.
- timing=start: the whole job belongs in a LOOP and doing it yourself would not pay off. Run only the few read-only queries you need to decide, then submit right away; do not work for a long time and ask afterwards. The card shows the confirmation time limit, so do not mention it in message.
- timing=end: finish what you can do yourself and report it in message first, then submit the optional follow-up LOOP as a proposal; the user not clicking it does not affect this turn's delivery.
- Do not submit a proposal halfway through the work; at most one per turn; do not propose for Q&A, read-only queries or small changes.
- When the user declines a timing=start proposal, finish the work yourself on the next turn.
`
)

// vetProposalDrafts makes Main Bot ask before a LOOP the user did not ask
// for, outside full access, and rejects proposals the conversation no longer
// accepts, before submit_assistant_reply ends the turn.
func (h *assistantHandlers) vetProposalDrafts(session *AgentToolSession, reply *assistantReply) error {
	if session.ExecMode.AutoWrite {
		return nil
	}
	var messages []assistantMessage
	var history *assistantProposalHistory
	load := func() *assistantProposalHistory {
		if history == nil {
			// Prefer the request. A new personal session is stored after the
			// reply, so a LOOP the user just named is only here.
			messages = append([]assistantMessage(nil), session.turnMessages...)
			if len(messages) == 0 {
				if conv, ok := h.repo.AssistantSession(session.ChatOwnerID, session.ChatSessionID); ok {
					messages = conv.Messages
				}
			}
			loaded := proposalHistory(messages)
			history = &loaded
		}
		return history
	}
	for i := range reply.Drafts {
		d := &reply.Drafts[i]
		if !assistantSOPDraft(*d) {
			continue
		}
		if d.Proposal == nil {
			// Only what the user said after turning proposals off counts.
			if h.sopRequested(session.ProjectID, messages[load().MutedAt+1:]) {
				continue
			}
			if history.Muted {
				return errors.New("the user turned off LOOP proposals in this conversation and has not asked for a LOOP since: do the user's request yourself")
			}
			if history.Accepted {
				continue
			}
			return fmt.Errorf("the user did not @ a LOOP or ask for one, so this %s card is your proposal: add proposal={reason, timing:\"start\"}; the user can choose to have you do it yourself", d.Tool)
		}
		load()
		if history.Muted {
			return errors.New("the user turned off LOOP proposals in this conversation: do the user's request yourself; if the user explicitly asks for a LOOP this turn, ask them to start it with @LOOP")
		}
		if _, declined := history.Declined[assistantProposalTarget(*d)]; declined {
			return errors.New("the user already declined this proposal in this conversation; do not propose it again: do it yourself or take a different approach")
		}
		if history.DeclinedEnd && d.Proposal.Timing == assistantProposalEnd {
			return errors.New("the user declined a follow-up proposal in this conversation; do not propose timing=end again: remove the draft and reply with this turn's result")
		}
	}
	return nil
}

// i18n:zh-compat — the Chinese verbs (走/跑/运行/执行/触发/启动/派发) match Chinese requests; the English verbs match "run the loop" and similar.
var assistantLOOPMention = regexp.MustCompile(`\bLOOP\b|(?:走|跑|运行|执行|触发|启动|派发)\s*(?i:loop)\b|(?i:\b(?:use|run|start|trigger|launch|dispatch)\s+(?:the\s+|a\s+)?loop\b)`)

// sopRequested also understands the legacy term in saved and new conversations.
// Match the branded term without confusing LoopForge or a programming loop with it.
func (h *assistantHandlers) sopRequested(projectID string, messages []assistantMessage) bool {
	// i18n:zh-compat — 完整流程 and 走流程 are the Chinese names for the full flow
	names := []string{"sop", "完整流程", "走流程", "full flow"}
	for _, wf := range h.repo.Workflows() {
		if wf.ProjectID == projectID {
			names = append(names, strings.ToLower(wf.ID), strings.ToLower(wf.Name))
		}
	}
	for _, m := range messages {
		if m.Role != "user" || m.Trigger != "" {
			continue
		}
		for _, ref := range m.References {
			if ref.Type == "sop" {
				return true
			}
		}
		for _, match := range assistantLOOPMention.FindAllStringIndex(m.Content, -1) {
			if !assistantMentionNegated(m.Content[:match[0]]) {
				return true
			}
		}
		text := strings.ToLower(m.Content)
		for _, name := range names {
			if name != "" && assistantMentionsUnnegated(text, name) {
				return true
			}
		}
	}
	return false
}

// assistantNegationWindow is how many runes before a mention are checked
// for a negation, so "don't use a LOOP" does not count as asking for one.
// The window is sized for the Chinese negations; English negations use the
// wider assistantEnglishNegationWindow.
const assistantNegationWindow = 6

const assistantEnglishNegationWindow = 40

func assistantMentionsUnnegated(text, name string) bool {
	for from := 0; ; {
		at := strings.Index(text[from:], name)
		if at < 0 {
			return false
		}
		at += from
		if !assistantMentionNegated(text[:at]) {
			return true
		}
		from = at + len(name)
	}
}

func assistantMentionNegated(before string) bool {
	runes := []rune(before)
	english := before
	if len(runes) > assistantEnglishNegationWindow {
		english = string(runes[len(runes)-assistantEnglishNegationWindow:])
	}
	// A negation only reaches into its own clause.
	if i := strings.LastIndexAny(english, ".!?;,\n"); i >= 0 {
		english = english[i+1:]
	}
	if assistantEnglishNegation.MatchString(english) {
		return true
	}
	if len(runes) > assistantNegationWindow {
		before = string(runes[len(runes)-assistantNegationWindow:])
	}
	// i18n:zh-compat — Chinese negations: 不 别 勿 免 无需 没必要
	return strings.ContainsAny(before, "不别勿免") || strings.Contains(before, "无需") || strings.Contains(before, "没必要")
}

// assistantEnglishNegation matches an English negation shortly before a
// mention, such as "don't use the " or "no need to run a ".
var assistantEnglishNegation = regexp.MustCompile(`(?i)\b(?:not|no|never|without|skip|avoid|dont|don't|instead of)\b(?:\s+\S+){0,5}\s*$`)

type assistantProposalFollowUp struct {
	Text string `json:"text"`
}

// decideProposal records the user's answer to a proposal card. The card
// accepts before it runs its operation, so a timeout that already handed the
// work to Main Bot makes the accept fail instead of doing it twice; declining
// a timing=start proposal returns the turn the client sends next.
func (h *assistantHandlers) decideProposal(c *gin.Context) {
	user, ok := h.requestUser(c.Request, true)
	if !ok {
		c.JSON(401, gin.H{"error": "sign in first"})
		return
	}
	id := strings.TrimSpace(c.Param("id"))
	ownerID, shared, err := h.conversationScope(c, id, "", "", user.ID)
	if err != nil {
		c.JSON(403, gin.H{"error": err.Error()})
		return
	}
	var body struct {
		MessageIndex int    `json:"messageIndex"`
		DraftIndex   int    `json:"draftIndex"`
		Decision     string `json:"decision"`
	}
	if !decode(c, &body) {
		return
	}
	switch body.Decision {
	case domain.AssistantProposalAccepted, domain.AssistantProposalDeclined, domain.AssistantProposalMuted:
	default:
		c.JSON(400, gin.H{"error": "unknown decision"})
		return
	}
	if job, ok := h.readGeneration(ownerID, id); ok && job.Status == "running" {
		c.JSON(409, gin.H{"error": "wait for the reply to finish before handling a proposal"})
		return
	}
	existing, err := loadAssistantConversation(h.repo, ownerID, id)
	if err != nil {
		c.JSON(404, gin.H{"error": "conversation not found"})
		return
	}
	if body.MessageIndex < 0 || body.MessageIndex >= len(existing.Messages) || existing.Messages[body.MessageIndex].Role != "assistant" {
		c.JSON(400, gin.H{"error": "proposal not found"})
		return
	}
	var content map[string]any
	if json.Unmarshal([]byte(existing.Messages[body.MessageIndex].Content), &content) != nil {
		c.JSON(400, gin.H{"error": "proposal not found"})
		return
	}
	drafts, _ := content["drafts"].([]any)
	if body.DraftIndex < 0 || body.DraftIndex >= len(drafts) {
		c.JSON(400, gin.H{"error": "proposal not found"})
		return
	}
	raw, _ := drafts[body.DraftIndex].(map[string]any)
	encoded, _ := json.Marshal(raw)
	var draft assistantDraft
	if raw == nil || json.Unmarshal(encoded, &draft) != nil || draft.Proposal == nil {
		c.JSON(400, gin.H{"error": "this is not a dispatch proposal"})
		return
	}
	if draft.Decision != "" {
		c.JSON(409, gin.H{"error": "this proposal has already been handled"})
		return
	}
	raw["decision"] = body.Decision
	next := existing
	next.Messages = append([]assistantMessage(nil), existing.Messages...)
	next.Messages[body.MessageIndex].Content = jsonObject(content)
	// Recording a decision never renames; keep a title saved since the read.
	next.TitleEdited = false
	var saveErr error
	if shared {
		saveErr = h.repo.PutSharedAssistantReceipt(ownerID, next, existing)
	} else {
		saveErr = h.repo.PutAssistantSessionIfUnchanged(ownerID, next, existing)
	}
	if saveErr != nil {
		c.JSON(409, gin.H{"error": "the conversation was updated; refresh and try again"})
		return
	}
	stored, err := loadAssistantConversation(h.repo, ownerID, id)
	if err != nil {
		c.JSON(500, gin.H{"error": "failed to save the conversation"})
		return
	}
	var followUp *assistantProposalFollowUp
	if body.Decision != domain.AssistantProposalAccepted && draft.Proposal.Timing == assistantProposalStart {
		followUp = &assistantProposalFollowUp{Text: assistantProposalDeclinedText}
	}
	c.JSON(200, gin.H{"session": sanitizeAssistantSessionForViewer(stored, user.ID), "followUp": followUp})
}

// The chatbot hides these two texts by exact match (PROPOSAL_DECLINED / PROPOSAL_EXPIRED in chatbot/src/api.js); keep both in sync.
const assistantProposalDeclinedText = "Do not use a LOOP; handle this yourself."

// assistantProposalTimeout is how long a timing=start proposal blocks the
// conversation before Main Bot does the work itself.
const assistantProposalTimeout = 3 * time.Minute

const (
	assistantProposalExpiredText    = "The LOOP proposal timed out without confirmation; handle this yourself."
	assistantProposalTimeoutTrigger = "proposal_timeout"
)

// stampProposalDeadlines gives each pending timing=start proposal the
// deadline its card counts down to; a zero deadline means no timer will run.
func stampProposalDeadlines(drafts []assistantDraft, deadline time.Time) {
	for i, d := range drafts {
		if d.Proposal == nil {
			continue
		}
		p := *d.Proposal
		p.ExpiresAt = nil
		if !deadline.IsZero() && p.Timing == assistantProposalStart && d.Decision == "" && !d.Saved {
			at := deadline.UTC()
			p.ExpiresAt = &at
		}
		drafts[i].Proposal = &p
	}
}

// pendingStartProposal finds the timing=start proposal the latest reply is
// still waiting on.
func pendingStartProposal(messages []assistantMessage) (messageIndex, draftIndex int, deadline time.Time, ok bool) {
	last := len(messages) - 1
	if last < 0 || messages[last].Role != "assistant" {
		return 0, 0, time.Time{}, false
	}
	var reply struct {
		Drafts []assistantDraft `json:"drafts"`
	}
	if json.Unmarshal([]byte(messages[last].Content), &reply) != nil {
		return 0, 0, time.Time{}, false
	}
	for i, d := range reply.Drafts {
		if d.Proposal != nil && d.Proposal.Timing == assistantProposalStart && d.Proposal.ExpiresAt != nil && d.Decision == "" && !d.Saved {
			return last, i, *d.Proposal.ExpiresAt, true
		}
	}
	return 0, 0, time.Time{}, false
}

// expireProposalLater hands an unanswered timing=start proposal back to Main
// Bot at its deadline, so a task left alone does not stall on
// a card. Anything the user does first — answering it, sending a message,
// starting another turn — leaves the conversation as it is.
func (h *assistantHandlers) expireProposalLater(parent context.Context, g domain.AssistantGeneration, req assistantRequest, actor *auth.User) {
	session, ok := h.repo.AssistantSession(g.UserID, g.SessionID)
	if !ok {
		return
	}
	messageIndex, draftIndex, deadline, ok := pendingStartProposal(session.Messages)
	if !ok {
		return
	}
	time.AfterFunc(time.Until(deadline), func() {
		done := inflightTasks.Add()
		defer done()
		steer := h.expireProposal(g.UserID, g.SessionID, messageIndex, draftIndex, deadline, g.ActorID, g.ActorName)
		if steer == nil {
			return
		}
		steer.Model, steer.Effort, steer.ApprovalMode = req.Model, req.Effort, req.ApprovalMode
		h.followSteer(parent, g, steer, actor)
	})
}

// expireProposal marks the proposal expired and appends the turn that tells
// Main Bot to do the work, or returns nil when the conversation moved on —
// including a regenerated reply whose card is not the one timed.
func (h *assistantHandlers) expireProposal(ownerID int64, sessionID string, messageIndex, draftIndex int, deadline time.Time, actorID int64, actorName string) *domain.AssistantSteer {
	session, ok := h.repo.AssistantSession(ownerID, sessionID)
	if !ok || len(session.Messages) != messageIndex+1 {
		return nil
	}
	var content map[string]any
	if json.Unmarshal([]byte(session.Messages[messageIndex].Content), &content) != nil {
		return nil
	}
	drafts, _ := content["drafts"].([]any)
	if draftIndex < 0 || draftIndex >= len(drafts) {
		return nil
	}
	raw, _ := drafts[draftIndex].(map[string]any)
	if decision, _ := raw["decision"].(string); raw == nil || decision != "" || raw["saved"] == true {
		return nil
	}
	proposal, _ := raw["proposal"].(map[string]any)
	timing, _ := proposal["timing"].(string)
	stamped, _ := proposal["expiresAt"].(string)
	if at, err := time.Parse(time.RFC3339Nano, stamped); timing != assistantProposalStart || err != nil || !at.Equal(deadline) {
		return nil
	}
	raw["decision"] = domain.AssistantProposalExpired
	steer := &domain.AssistantSteer{Content: assistantProposalExpiredText, ActorID: actorID, ActorName: actorName, Trigger: assistantProposalTimeoutTrigger}
	next := session
	next.Messages = append([]assistantMessage(nil), session.Messages...)
	next.Messages[messageIndex].Content = jsonObject(content)
	next.Messages = append(next.Messages, assistantMessage{Role: "user", Content: steer.Content, AuthorID: actorID, AuthorName: actorName, CreatedAt: time.Now().UTC(), Trigger: steer.Trigger})
	if err := h.repo.PutAssistantSessionIfUnchanged(ownerID, next, session); err != nil {
		return nil
	}
	return steer
}
