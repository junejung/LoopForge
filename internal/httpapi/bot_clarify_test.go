package httpapi

import (
	"context"
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"

	"agentflow/internal/botinteraction"
	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"agentflow/internal/tracker"
)

// clarifyChatFixture: a Feishu or DingTalk Bot of project LOOP with the
// project owner (42, ou_owner) and a member (43, ou_member) bound, the
// requirement LOOP-7, and scripted clarification rounds.
type clarifyChatFixture struct {
	s       *repo.Store
	h       *assistantHandlers
	bot     domain.NotificationBot
	mu      sync.Mutex
	rounds  []map[string]any
	inputs  []chatClarifyRequest
	classes []string
}

func newClarifyChatFixture(t *testing.T, channel string) *clarifyChatFixture {
	t.Helper()
	s, h, bot := botFixture(t)
	bot.ID, bot.BotID, bot.Channel, bot.TenantKey, bot.TenantState = "b-clarify-"+channel, "app-clarify-"+channel, channel, "tenant", domain.BotTenantLocked
	bot.WriteApproval = domain.BotWriteConfirm
	if err := s.SaveNotificationBot(bot, "secret"); err != nil {
		t.Fatal(err)
	}
	bot, _ = s.NotificationBot(bot.ID)
	bindBotTestUser(t, s, bot, "ou_member", 43)
	bindBotTestUser(t, s, bot, "ou_owner", 42)
	project, _ := s.Project("p")
	project.Key = "LOOP"
	s.PutProject(project)
	if err := s.PutIssue(domain.Issue{ID: "iss-7", ProjectID: "p", Number: 7, Title: "Login improvement", Description: "Support phone number login"}); err != nil {
		t.Fatal(err)
	}
	f := &clarifyChatFixture{s: s, h: h, bot: bot}
	stream := &streamHandlers{deps: h.deps}
	stream.jobs = newClarifyHub(stream)
	stream.clarifyRun = func(ctx context.Context, issue domain.Issue, request chatClarifyRequest, emit func(string, any)) (any, string, map[string]any, error) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.inputs = append(f.inputs, request)
		if len(f.rounds) == 0 {
			t.Error("unexpected clarification round")
			return nil, "", nil, context.Canceled
		}
		round := f.rounds[0]
		f.rounds = f.rounds[1:]
		raw, _ := json.Marshal(round)
		return round, string(raw), nil, nil
	}
	h.clarify = stream
	h.clarifyClassify = func(ctx context.Context, user domain.User, payload string) (string, error) {
		f.mu.Lock()
		defer f.mu.Unlock()
		if len(f.classes) == 0 {
			t.Errorf("unexpected classification of %s", payload)
			return "", context.Canceled
		}
		out := f.classes[0]
		f.classes = f.classes[1:]
		return out, nil
	}
	h.generate = func(context.Context, string, domain.User) (string, error) {
		return "Normal chat reply", nil
	}
	return f
}

var clarifyQuestionsRound = map[string]any{"summary": "Acceptance and SMS need confirming", "ready": false, "questions": []any{
	map[string]any{"id": "q1", "question": "How should acceptance be confirmed?", "options": []any{"API regression", "Manual acceptance"}},
	map[string]any{"id": "q2", "question": "Is an SMS verification code needed?", "options": []any{"Yes", "No"}},
}}

var clarifyReadyRound = map[string]any{"summary": "Only phone number login with an SMS verification code, accepted by API regression.", "ready": true, "questions": []any{}}

// message persists a chat message and returns it with its conversation.
func (f *clarifyChatFixture) message(t *testing.T, kind, chat, sender, text string) (domain.BotInteraction, domain.BotConversation) {
	t.Helper()
	item := domain.BotInteraction{ID: "msg-" + time.Now().Format("150405.000000000"), BotID: f.bot.ID, SenderID: sender, Content: text}
	if _, err := f.s.EnqueueBotInteraction(item, kind, chat); err != nil {
		t.Fatal(err)
	}
	stored, _ := f.s.BotInteraction(item.ID)
	conv, _ := f.s.BotConversation(stored.ConversationID)
	return stored, conv
}

func (f *clarifyChatFixture) say(t *testing.T, kind, chat, sender, text string) (string, domain.BotInteraction) {
	t.Helper()
	item, conv := f.message(t, kind, chat, sender, text)
	reply, err := f.h.generateBotReply(context.Background(), f.bot, conv, nil, item)
	if err != nil {
		t.Fatal(err)
	}
	return reply, item
}

func (f *clarifyChatFixture) waitStatus(t *testing.T, conv string, want string) domain.BotClarifySession {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		var sess domain.BotClarifySession
		var ok bool
		if sess, ok = f.s.ActiveBotClarifySession(conv); !ok {
			sess, _ = f.lastSession(conv)
		}
		if sess.Status == want {
			return sess
		}
		time.Sleep(20 * time.Millisecond)
	}
	sess, _ := f.lastSession(conv)
	t.Fatalf("session status = %q, want %q (%+v)", sess.Status, want, sess)
	return sess
}

func (f *clarifyChatFixture) lastSession(conv string) (domain.BotClarifySession, bool) {
	sessions, _ := f.s.OpenBotClarifySessions(50)
	for _, s := range sessions {
		if s.ConversationID == conv {
			return s, true
		}
	}
	return f.s.ActiveBotClarifySession(conv)
}

// waitPosts waits for clarification messages queued after the session changes.
func (f *clarifyChatFixture) waitPosts(t *testing.T, convID string, count int) []domain.BotInteraction {
	t.Helper()
	deadline := time.Now().Add(10 * time.Second)
	var posts []domain.BotInteraction
	for {
		records, err := f.s.BotInteractionRecords(f.bot.ID)
		if err != nil {
			t.Fatal(err)
		}
		posts = posts[:0]
		for i := len(records) - 1; i >= 0; i-- {
			if records[i].Action == botinteraction.ActionClarifyPost && records[i].ConversationID == convID {
				posts = append(posts, records[i])
			}
		}
		if len(posts) >= count {
			return posts
		}
		if !time.Now().Before(deadline) {
			t.Fatalf("queued clarification posts = %+v, want at least %d", posts, count)
		}
		time.Sleep(20 * time.Millisecond)
	}
}

// Group clarification on Feishu: questions are posted to the group, numbered
// answers and confident judgements are recorded with their speaker, an
// uncertain message is confirmed by its speaker on a card, the next round
// starts once everything is answered, and only the responsible person,
// the starter or a maintainer saves the conclusion, once.
func TestChatClarificationInAGroup(t *testing.T) {
	f := newClarifyChatFixture(t, domain.BotChannelFeishu)
	f.rounds = []map[string]any{clarifyQuestionsRound, clarifyReadyRound}
	// The owner starts it in the group.
	reply, start := f.say(t, "group", "oc_group", "ou_owner", "clarify LOOP-7")
	if !strings.Contains(reply, "Started clarifying LOOP-7 \"Login improvement\"") || !strings.Contains(reply, "by @mentioning me") {
		t.Fatalf("start = %q", reply)
	}
	conv := start.ConversationID
	sess := f.waitStatus(t, conv, domain.BotClarifyAsking)
	if sess.Round != 1 || len(sess.Questions) != 2 || sess.Questions[1].N != 2 || sess.StarterUserID != 42 {
		t.Fatalf("session = %+v", sess)
	}
	posts := f.waitPosts(t, conv, 1)
	if len(posts) != 1 || posts[0].Quote != botinteraction.ClarifyPostQuestions || posts[0].SendRoute != repo.BotSendRoutePushChat || posts[0].SenderID != "ou_owner" {
		t.Fatalf("posts = %+v", posts)
	}
	for _, want := range []string{"LOOP-7 \"Login improvement\" · Clarification round 1", "Q1 How should acceptance be confirmed?", "Options: API regression / Manual acceptance", "Q2 Is an SMS verification code needed?", "reply to (quote) this message and @mention the bot", "Submit answers, next round"} {
		if !strings.Contains(posts[0].Content, want) {
			t.Fatalf("questions text misses %q: %s", want, posts[0].Content)
		}
	}
	if issue, _ := f.s.Issue("iss-7"); issue.Clarification.Status != domain.ClarificationInProgress || len(issue.Clarification.Questions) != 2 {
		t.Fatalf("issue clarification = %+v", issue.Clarification)
	}
	// A second start in the same group is refused.
	if reply, _ := f.say(t, "group", "oc_group", "ou_member", "clarify LOOP-7"); !strings.Contains(reply, "is already clarifying") {
		t.Fatalf("second start = %q", reply)
	}
	// A sentence that merely starts with "clarify" is normal chat.
	f.classes = []string{`{"question":0,"guess":0,"confidence":0.95}`}
	if reply, _ := f.say(t, "group", "oc_group", "ou_member", "Clarify who is on call today"); reply != "Normal chat reply" {
		t.Fatalf("chatter = %q", reply)
	}
	// Rule ②: a numbered answer.
	if reply, _ := f.say(t, "group", "oc_group", "ou_member", "Q1: API regression"); !strings.Contains(reply, "Recorded as the answer to Q1 (other-user).") || !strings.Contains(reply, "Waiting for answers to Q2") {
		t.Fatalf("numbered = %q", reply)
	}
	// Rule ⑤: the model is unsure, the speaker is asked.
	f.classes = []string{`{"question":0,"guess":2,"confidence":0.4}`}
	reply, unsure := f.say(t, "group", "oc_group", "ou_member", "I think we need to send an SMS")
	if !strings.Contains(reply, "is this your answer to Q2?") || !strings.Contains(reply, "Click a button on the card to confirm") {
		t.Fatalf("unsure = %q", reply)
	}
	sess, _ = f.s.ActiveBotClarifySession(conv)
	if len(sess.Pending) != 1 || sess.Pending[0].ID != unsure.ID || sess.Pending[0].N != 2 || sess.AllAnswered() {
		t.Fatalf("pending = %+v", sess)
	}
	// Only the speaker's click counts; it records Q2, everything is
	// answered and the next round starts with attributed answers.
	reply, err := f.h.handleBotCardAction(context.Background(), f.bot, domain.BotInteraction{SenderID: "ou_member", Action: botinteraction.ClarifyActionYes, DeliveryID: sess.ID, Quote: unsure.ID}, domain.BotConversation{ID: conv, ChatType: "group"})
	if err != nil || !strings.Contains(reply, "Recorded as the answer to Q2") || !strings.Contains(reply, "The AI is analyzing round 2") {
		t.Fatalf("confirm = %q %v", reply, err)
	}
	sess = f.waitStatus(t, conv, domain.BotClarifyConcluded)
	f.mu.Lock()
	second := f.inputs[1].Message
	f.mu.Unlock()
	for _, want := range []string{"Q1 How should acceptance be confirmed?\n- other-user: API regression", "Q2 Is an SMS verification code needed?\n- other-user: I think we need to send an SMS", "points of conflict"} {
		if !strings.Contains(second, want) {
			t.Fatalf("round input misses %q: %s", want, second)
		}
	}
	if sess.Summary != "Only phone number login with an SMS verification code, accepted by API regression." {
		t.Fatalf("summary = %q", sess.Summary)
	}
	// The conclusion is not in the requirement until someone saves it.
	issue, _ := f.s.Issue("iss-7")
	if issue.Clarification.Status == domain.ClarificationReady || strings.Contains(issue.Description, "Only phone number login") {
		t.Fatalf("conclusion saved without a click: %+v", issue.Clarification)
	}
	posts = f.waitPosts(t, conv, 2)
	last := posts[len(posts)-1]
	if last.Quote != botinteraction.ClarifyPostConclusion || !strings.Contains(last.Content, "Save clarification") {
		t.Fatalf("conclusion post = %+v", last)
	}
	// A plain member may not save (the owner started it; nobody is assigned).
	if reply, _ := f.say(t, "group", "oc_group", "ou_member", "save clarification"); !strings.Contains(reply, "Only the requirement owner, the person who started the clarification, or a project maintainer can save") {
		t.Fatalf("member save = %q", reply)
	}
	// Switched to read-only after the conclusion: neither the card nor the
	// text command writes the requirement or starts the LOOP.
	readOnly := f.bot
	readOnly.WriteApproval = domain.BotWriteReadOnly
	if err := f.s.SaveNotificationBot(readOnly, "secret"); err != nil {
		t.Fatal(err)
	}
	runs := len(f.s.Runs())
	card, _ := f.h.handleBotCardAction(context.Background(), f.bot, domain.BotInteraction{SenderID: "ou_owner", Action: botinteraction.ClarifyActionSaveStart, DeliveryID: sess.ID, Quote: last.ID}, domain.BotConversation{ID: conv, ChatType: "group"})
	text, _ := f.say(t, "group", "oc_group", "ou_owner", "save and start")
	for _, got := range []string{card, text} {
		if !strings.Contains(got, "read-only, so the clarification result was not saved") {
			t.Fatalf("read-only save = %q", got)
		}
	}
	issue, _ = f.s.Issue("iss-7")
	if issue.Clarification.Status == domain.ClarificationReady || strings.Contains(issue.Description, "Only phone number login") || len(f.s.Runs()) != runs {
		t.Fatalf("read-only bot wrote: %+v runs=%d", issue.Clarification, len(f.s.Runs()))
	}
	if current, ok := f.s.ActiveBotClarifySession(conv); !ok || current.Status != domain.BotClarifyConcluded {
		t.Fatalf("session after read-only save = %+v %v", current, ok)
	}
	if err := f.s.SaveNotificationBot(f.bot, "secret"); err != nil {
		t.Fatal(err)
	}
	reply, err = f.h.handleBotCardAction(context.Background(), f.bot, domain.BotInteraction{SenderID: "ou_owner", Action: botinteraction.ClarifyActionSave, DeliveryID: sess.ID, Quote: last.ID}, domain.BotConversation{ID: conv, ChatType: "group"})
	if err != nil || !strings.Contains(reply, "Clarification result saved to requirement LOOP-7 \"Login improvement\" (bot-owner)") {
		t.Fatalf("save = %q %v", reply, err)
	}
	issue, _ = f.s.Issue("iss-7")
	if issue.Clarification.Status != domain.ClarificationReady || !strings.Contains(issue.Description, "Only phone number login with an SMS verification code") || issue.Clarification.WriteBackStatus != "skipped" {
		t.Fatalf("saved issue = %+v", issue.Clarification)
	}
	if again, _ := f.h.handleBotCardAction(context.Background(), f.bot, domain.BotInteraction{SenderID: "ou_owner", Action: botinteraction.ClarifyActionSave, DeliveryID: sess.ID, Quote: last.ID}, domain.BotConversation{ID: conv, ChatType: "group"}); !strings.Contains(again, "has ended") {
		t.Fatalf("second save = %q", again)
	}
	if _, ok := f.s.ActiveBotClarifySession(conv); ok {
		t.Fatal("session still active after saving")
	}
}

func TestChatClarificationStartAttributesTheSavingMember(t *testing.T) {
	for _, method := range []string{"text", "card"} {
		t.Run(method, func(t *testing.T) {
			f := newClarifyChatFixture(t, domain.BotChannelFeishu)
			f.h.api = New(f.s, f.h.engine, tracker.NewService(), "", "")
			f.rounds = []map[string]any{clarifyReadyRound}
			if err := f.s.PutAgent(domain.AgentDefinition{ID: "dev-agent", Name: "Development"}); err != nil {
				t.Fatal(err)
			}
			if err := f.s.PutWorkflow(domain.WorkflowDefinition{ID: "wf-dev", Name: "Dev delivery", ProjectID: "p", Status: "published", Nodes: []domain.WorkflowNode{{ID: "n1", Name: "Development", Type: "agent", AgentID: "dev-agent"}}}); err != nil {
				t.Fatal(err)
			}
			issue, _ := f.s.Issue("iss-7")
			issue.WorkflowID, issue.AssigneeUserID = "wf-dev", 42
			if err := f.s.PutIssue(issue); err != nil {
				t.Fatal(err)
			}
			_, ask := f.say(t, "group", "oc_group", "ou_member", "clarify LOOP-7")
			sess := f.waitStatus(t, ask.ConversationID, domain.BotClarifyConcluded)
			var reply string
			if method == "card" {
				var err error
				conv, _ := f.s.BotConversation(ask.ConversationID)
				reply, err = f.h.handleBotCardAction(context.Background(), f.bot, domain.BotInteraction{SenderID: "ou_owner", Action: botinteraction.ClarifyActionSaveStart, DeliveryID: sess.ID}, conv)
				if err != nil {
					t.Fatal(err)
				}
			} else {
				reply, _ = f.say(t, "group", "oc_group", "ou_owner", "save and start")
			}
			if !strings.Contains(reply, "Started LOOP") {
				t.Fatalf("save and start = %q", reply)
			}
			op := latestIssueOperation(t, f.s, "dispatch")
			if op.ActorUserID != 42 || op.ActorChannel != domain.BotChannelFeishu || op.ActorSender != "ou_owner" {
				t.Fatalf("dispatch attribution = %+v", op)
			}
			var origin domain.BotChatOrigin
			for _, task := range f.s.Tasks() {
				if task.IssueID == issue.ID {
					origin, _ = f.s.BotRunOrigin(task.RunID)
					break
				}
			}
			if origin.ConversationID != sess.ConversationID || origin.SenderID != "ou_member" || origin.UserID != 43 {
				t.Fatalf("run notification origin = %+v", origin)
			}
		})
	}
}

// In a private chat every message is an answer (no judgement), commands
// work as text, and DingTalk texts name the commands instead of buttons.
func TestChatClarificationInPrivateChat(t *testing.T) {
	f := newClarifyChatFixture(t, domain.BotChannelDingTalk)
	f.rounds = []map[string]any{clarifyQuestionsRound, clarifyQuestionsRound}
	if reply, _ := f.say(t, "single", "cid-p2p", "ou_member", "clarification status"); reply != botClarifyNoSession {
		t.Fatalf("no session = %q", reply)
	}
	if reply, _ := f.say(t, "single", "cid-p2p", "ou_member", "clarify LOOP-99"); !strings.Contains(reply, "No requirement \"LOOP-99\" found") {
		t.Fatalf("unknown issue = %q", reply)
	}
	reply, start := f.say(t, "single", "cid-p2p", "ou_member", "clarify #7")
	if !strings.Contains(reply, "Started clarifying LOOP-7") {
		t.Fatalf("start = %q", reply)
	}
	conv := start.ConversationID
	sess := f.waitStatus(t, conv, domain.BotClarifyAsking)
	posts := f.waitPosts(t, conv, 1)
	if len(posts) != 1 || !strings.Contains(posts[0].Content, "Just reply") || !strings.Contains(posts[0].Content, "send \"next round\"") || strings.Contains(posts[0].Content, "card") {
		t.Fatalf("dingtalk questions = %+v", posts)
	}
	// Two numbered answers in one message, then an unnumbered addition.
	if reply, _ := f.say(t, "single", "cid-p2p", "ou_member", "1. Manual acceptance\n2. No"); !strings.Contains(reply, "Recorded as the answer to Q1, Q2") || !strings.Contains(reply, "The AI is analyzing round 2") {
		t.Fatalf("both answers = %q", reply)
	}
	sess = f.waitStatus(t, conv, domain.BotClarifyAsking)
	if sess.Round != 2 {
		t.Fatalf("round = %d", sess.Round)
	}
	f.waitPosts(t, conv, 2)
	if reply, _ := f.say(t, "single", "cid-p2p", "ou_member", "Existing users must be able to log in too"); !strings.Contains(reply, "Recorded as an additional note") {
		t.Fatalf("general = %q", reply)
	}
	sess, _ = f.s.ActiveBotClarifySession(conv)
	if len(sess.General) != 1 || sess.General[0].Name != "other-user" {
		t.Fatalf("general answers = %+v", sess.General)
	}
	if status, _ := f.say(t, "single", "cid-p2p", "ou_member", "clarification status"); !strings.Contains(status, "round 2") || !strings.Contains(status, "Q1 How should acceptance be confirmed?: unanswered") {
		t.Fatalf("status = %q", status)
	}
	// The starter may end it.
	if reply, _ := f.say(t, "single", "cid-p2p", "ou_member", "end clarification"); !strings.Contains(reply, "Clarification ended") {
		t.Fatalf("end = %q", reply)
	}
	if reply, _ := f.say(t, "single", "cid-p2p", "ou_member", "next round"); reply != botClarifyNoSession {
		t.Fatalf("after end = %q", reply)
	}
}

// The timers: the next round three minutes after the last answer, a pause
// after thirty quiet minutes, and "resume clarification" resumes.
func TestChatClarificationTimers(t *testing.T) {
	f := newClarifyChatFixture(t, domain.BotChannelFeishu)
	f.rounds = []map[string]any{clarifyQuestionsRound, clarifyQuestionsRound}
	_, start := f.say(t, "single", "oc_p2p", "ou_member", "clarify LOOP-7")
	conv := start.ConversationID
	sess := f.waitStatus(t, conv, domain.BotClarifyAsking)
	now := time.Now().UTC()
	f.h.botClarifyTick(now)
	if current, _ := f.s.ActiveBotClarifySession(conv); current.Status != domain.BotClarifyAsking || current.Version != sess.Version {
		t.Fatalf("tick changed a fresh session: %+v", current)
	}
	f.say(t, "single", "oc_p2p", "ou_member", "Q1: Manual acceptance")
	f.h.botClarifyTick(now.Add(4 * time.Minute))
	sess = f.waitStatus(t, conv, domain.BotClarifyAsking)
	if sess.Round != 2 {
		t.Fatalf("idle answers did not start the next round: %+v", sess)
	}
	posts := f.waitPosts(t, conv, 3)
	notice := false
	for _, p := range posts {
		if p.Quote == botinteraction.ClarifyPostNotice && strings.Contains(p.Content, "No new answers for 3 minutes") {
			notice = true
		}
	}
	if !notice {
		t.Fatalf("no notice for the automatic round: %+v", posts)
	}
	f.h.botClarifyTick(time.Now().UTC().Add(31 * time.Minute))
	if paused, _ := f.s.ActiveBotClarifySession(conv); paused.Status != domain.BotClarifyPaused {
		t.Fatalf("not paused: %+v", paused)
	}
	if reply, _ := f.say(t, "single", "oc_p2p", "ou_member", "resume clarification"); !strings.Contains(reply, "Clarification resumed") {
		t.Fatalf("resume = %q", reply)
	}
	if resumed, _ := f.s.ActiveBotClarifySession(conv); resumed.Status != domain.BotClarifyAsking {
		t.Fatalf("resumed = %+v", resumed)
	}
}

// A requirement confirmed and started from a group remembers the group, so
// the run's progress is sent back there.
func TestDraftStartedFromGroupRecordsTheChat(t *testing.T) {
	s, h, bot, _, _ := confirmModeFixtureFor(t, domain.BotChannelFeishu)
	member, _ := s.User(43)
	if err := s.PutAgent(domain.AgentDefinition{ID: "dev-agent", Name: "Development"}); err != nil {
		t.Fatal(err)
	}
	if err := s.PutWorkflow(domain.WorkflowDefinition{ID: "wf-dev", Name: "Dev delivery", ProjectID: "p", Status: "published", Nodes: []domain.WorkflowNode{{ID: "n1", Name: "Development", Type: "agent", AgentID: "dev-agent"}}}); err != nil {
		t.Fatal(err)
	}
	project, _ := s.Project("p")
	project.WorkflowID = "wf-dev"
	s.PutProject(project)
	item := domain.BotInteraction{ID: "group-ask", BotID: bot.ID, SenderID: "new-wecom-user", Content: "Create a requirement for me"}
	if _, err := s.EnqueueBotInteraction(item, "group", "oc_team"); err != nil {
		t.Fatal(err)
	}
	stored, _ := s.BotInteraction(item.ID)
	conv, _ := s.BotConversation(stored.ConversationID)
	reply, err := h.generateBotReply(context.Background(), bot, conv, nil, stored)
	if err != nil {
		t.Fatal(err)
	}
	m := botDraftLink.FindStringSubmatch(reply)
	if m == nil {
		t.Fatalf("no draft: %q", reply)
	}
	if code, out := draftChoice(t, h, member, m[1], `{"choices":[{"index":0,"workflowId":"","start":true}]}`); code != 200 || out["status"] != repo.BotDraftExecuted {
		t.Fatalf("confirm = %d %v", code, out)
	}
	issueID, ok := s.LatestBotChatIssue(conv.ID)
	if !ok {
		t.Fatal("requirement origin not recorded")
	}
	var runID string
	for _, task := range s.Tasks() {
		if task.IssueID == issueID {
			runID = task.RunID
		}
	}
	if runID == "" {
		t.Skip("dispatch did not report a run in this environment")
	}
	origin, ok := s.BotRunOrigin(runID)
	if !ok || origin.ChatType != "group" || origin.ChatID != "oc_team" || origin.SenderID != "new-wecom-user" || origin.ConfigID != bot.ID {
		t.Fatalf("run origin = %+v %v", origin, ok)
	}
	if run, _ := s.RunState(runID); run.ExecutionContext.BotOriginID != repo.BotIssueOriginID(conv.ID, issueID) {
		t.Fatalf("run start origin = %q", run.ExecutionContext.BotOriginID)
	}
}

// Edge paths: requirement references, quoted cards, a failed round and its
// retry, an interrupted analysis rerun by the timer, status lines, the end
// while analyzing, and saving a tracker requirement with "save and start".
func TestChatClarificationEdgePaths(t *testing.T) {
	f := newClarifyChatFixture(t, domain.BotChannelFeishu)
	if text := botClarifyText("@_user_1 @bot clarify LOOP-7"); text != "clarify LOOP-7" {
		t.Fatalf("mentions = %q", text)
	}
	if botClarifyText("@bot") != "" || botClarifyControl("Next round.") != "next" || botClarifyControl("Save and start LOOP") != "save_start" || botClarifyControl("save and start") != "save_start" || botClarifyControl("clarification  status!") != "status" || botClarifyControl("Yes") != "yes" || botClarifyControl("clarify LOOP-7") != "" {
		t.Fatal("command parsing")
	}
	// i18n:zh-compat Chinese commands stay accepted next to the English ones.
	if botClarifyControl("下一轮。") != "next" || botClarifyControl("保存并启动 LOOP") != "save_start" || botClarifyControl("保存并启动loop") != "save_start" || botClarifyControl("保存并启动 SOP") != "save_start" || botClarifyControl("结束 澄清") != "end" || botClarifyControl("是") != "yes" {
		t.Fatal("Chinese command parsing")
	}
	for text, ref := range map[string]string{"clarify LOOP-7": "LOOP-7", "Please clarify requirement #7": "#7", "Clarify: LOOP-7": "LOOP-7", "clarify": "",
		// i18n:zh-compat Chinese start phrases stay accepted.
		"澄清 LOOP-7": "LOOP-7", "请开始澄清需求：#7": "#7", "澄清这个需求": "这个需求"} {
		if got, ok := botClarifyStart(text); !ok || got != ref {
			t.Fatalf("start %q = %q %v, want %q", text, got, ok, ref)
		}
	}
	if _, ok := botClarifyStart("clarifying the plan"); ok {
		t.Fatal("\"clarifying\" started a clarification")
	}
	if got := parseBotClarifyAnswers("Preface\nQ1 A\nQuestion 2: B\n3, C", 2); len(got) != 3 || got[0].N != 0 || got[1].Text != "A" || got[2].N != 2 || !strings.Contains(got[2].Text, "3, C") {
		t.Fatalf("parse = %+v", got)
	}
	// i18n:zh-compat Chinese numbering and separators stay accepted.
	if got := parseBotClarifyAnswers("前言\nQ1 甲\n第2题：乙\n3、丙", 2); len(got) != 3 || got[0].N != 0 || got[1].Text != "甲" || got[2].N != 2 || !strings.Contains(got[2].Text, "3、丙") {
		t.Fatalf("parse zh = %+v", got)
	}
	// "this requirement" needs a requirement from this conversation.
	if reply, _ := f.say(t, "group", "oc_edge", "ou_owner", "clarify this requirement"); !strings.Contains(reply, "Include the requirement key") {
		t.Fatalf("this issue without origin = %q", reply)
	}
	// The issue is synced from TAPD; the project owner starts by title.
	issue, _ := f.s.Issue("iss-7")
	issue.Source, issue.ExternalRef = "tapd", &domain.ExternalRef{Source: "tapd", ExternalID: "1001"}
	f.s.PutIssue(issue)
	f.rounds = []map[string]any{clarifyQuestionsRound}
	reply, start := f.say(t, "group", "oc_edge", "ou_owner", "clarify Login improvement")
	if !strings.Contains(reply, "Started clarifying 1001 \"Login improvement\"") {
		t.Fatalf("start by title = %q", reply)
	}
	conv := start.ConversationID
	if status, _ := f.say(t, "group", "oc_edge", "ou_owner", "clarification status"); !strings.Contains(status, "analyzing") && !strings.Contains(status, "round 1") {
		t.Fatalf("status = %q", status)
	}
	sess := f.waitStatus(t, conv, domain.BotClarifyAsking)
	// Rule ①: a quote of the question card is an answer; the model only
	// picks the question.
	post := f.waitPosts(t, conv, 1)[0]
	f.s.DB.Model(&domain.BotInteraction{}).Where("id = ?", post.ID).Update("platform_message_id", "om_questions")
	item := domain.BotInteraction{ID: "msg-quote", BotID: f.bot.ID, SenderID: "ou_member", Content: "Yes to SMS", ReplyTo: "om_questions"}
	f.s.EnqueueBotInteraction(item, "group", "oc_edge")
	quoted, _ := f.s.BotInteraction(item.ID)
	cconv, _ := f.s.BotConversation(quoted.ConversationID)
	f.classes = []string{`{"question":2,"guess":2,"confidence":0.9}`}
	if reply, err := f.h.generateBotReply(context.Background(), f.bot, cconv, nil, quoted); err != nil || !strings.Contains(reply, "Recorded as the answer to Q2") {
		t.Fatalf("quoted = %q %v", reply, err)
	}
	// A failed round keeps the answers and can be retried.
	f.rounds = []map[string]any{nil}
	f.h.clarify.clarifyRun = func(ctx context.Context, issue domain.Issue, request chatClarifyRequest, emit func(string, any)) (any, string, map[string]any, error) {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.inputs = append(f.inputs, request)
		round := f.rounds[0]
		f.rounds = f.rounds[1:]
		if round == nil {
			return nil, "", nil, context.DeadlineExceeded
		}
		raw, _ := json.Marshal(round)
		return round, string(raw), nil, nil
	}
	if reply, _ := f.say(t, "group", "oc_edge", "ou_member", "next round"); !strings.Contains(reply, "The AI is analyzing round 2") {
		t.Fatalf("next = %q", reply)
	}
	sess = f.waitStatus(t, conv, domain.BotClarifyAsking)
	if sess.Error == "" || sess.Round != 1 || sess.AnswerCount() != 1 {
		t.Fatalf("failed round = %+v", sess)
	}
	posts := f.waitPosts(t, conv, 2)
	if last := posts[len(posts)-1]; last.Quote != botinteraction.ClarifyPostNotice || !strings.Contains(last.Content, "did not finish") {
		t.Fatalf("failure notice = %+v", last)
	}
	if status, _ := f.say(t, "group", "oc_edge", "ou_member", "clarification status"); !strings.Contains(status, "previous round's analysis did not finish") || !strings.Contains(status, "answered (other-user)") {
		t.Fatalf("status after failure = %q", status)
	}
	// An interrupted analysis is run again by the timer.
	f.rounds = []map[string]any{clarifyReadyRound}
	f.s.UpdateBotClarifySession(sess.ID, func(s *domain.BotClarifySession) error {
		s.Status, s.RoundMessage = domain.BotClarifyAnalyzing, "Addition: SMS needed"
		return nil
	})
	f.h.botClarifyTick(time.Now().UTC().Add(botClarifyStaleRound + time.Minute))
	sess = f.waitStatus(t, conv, domain.BotClarifyConcluded)
	f.mu.Lock()
	rerun := f.inputs[len(f.inputs)-1].Message
	f.mu.Unlock()
	if rerun != "Addition: SMS needed" {
		t.Fatalf("rerun input = %q", rerun)
	}
	if status, _ := f.say(t, "group", "oc_edge", "ou_member", "clarification status"); !strings.Contains(status, "waiting for the requirement owner") {
		t.Fatalf("concluded status = %q", status)
	}
	if reply, _ := f.say(t, "group", "oc_edge", "ou_owner", "resume clarification"); !strings.Contains(reply, "The clarification conclusion is reposted below") {
		t.Fatalf("resume concluded = %q", reply)
	}
	// Save and start: written back fails without tracker sync, the LOOP
	// starts as the clicker and the run's chat is recorded.
	if err := f.s.PutAgent(domain.AgentDefinition{ID: "dev-agent", Name: "Development"}); err != nil {
		t.Fatal(err)
	}
	if err := f.s.PutWorkflow(domain.WorkflowDefinition{ID: "wf-dev", Name: "Dev delivery", ProjectID: "p", Status: "published", Nodes: []domain.WorkflowNode{{ID: "n1", Name: "Development", Type: "agent", AgentID: "dev-agent"}}}); err != nil {
		t.Fatal(err)
	}
	issue, _ = f.s.Issue("iss-7")
	issue.WorkflowID = "wf-dev"
	f.s.PutIssue(issue)
	reply, _ = f.say(t, "group", "oc_edge", "ou_owner", "save and start")
	if !strings.Contains(reply, "Clarification result saved") || !strings.Contains(reply, "Write-back to the original item failed") {
		t.Fatalf("save and start = %q", reply)
	}
	issue, _ = f.s.Issue("iss-7")
	if issue.Clarification.Status != domain.ClarificationReady || issue.Clarification.WriteBackStatus != "failed" {
		t.Fatalf("issue = %+v", issue.Clarification)
	}
	if id, ok := f.s.LatestBotChatIssue(conv); !ok || id != "iss-7" {
		t.Fatalf("origin of the started requirement = %q %v", id, ok)
	}
	// End while analyzing cancels the round; nothing is posted afterwards.
	f.rounds = []map[string]any{clarifyQuestionsRound}
	block := make(chan struct{})
	f.h.clarify.clarifyRun = func(ctx context.Context, issue domain.Issue, request chatClarifyRequest, emit func(string, any)) (any, string, map[string]any, error) {
		<-ctx.Done()
		close(block)
		return nil, "", nil, ctx.Err()
	}
	issue.Clarification.Status = domain.ClarificationInProgress
	f.s.PutIssue(issue)
	if reply, _ := f.say(t, "single", "oc_p2p_edge", "ou_member", "clarify LOOP-7"); !strings.Contains(reply, "Started clarifying") {
		t.Fatalf("restart = %q", reply)
	}
	if reply, _ := f.say(t, "single", "oc_p2p_edge", "ou_member", "Just saying something"); !strings.Contains(reply, "The AI is analyzing") {
		t.Fatalf("during analysis = %q", reply)
	}
	if reply, _ := f.say(t, "single", "oc_p2p_edge", "ou_member", "end clarification"); !strings.Contains(reply, "Clarification ended") {
		t.Fatalf("end = %q", reply)
	}
	select {
	case <-block:
	case <-time.After(5 * time.Second):
		t.Fatal("analysis not cancelled")
	}
}

// WeCom clarifies like Feishu: cards with buttons, and a quote of the
// question message (WeCom quotes carry only the text) counts as an answer.
func TestChatClarificationOnWeCom(t *testing.T) {
	f := newClarifyChatFixture(t, domain.BotChannelWeCom)
	f.rounds = []map[string]any{clarifyQuestionsRound}
	reply, start := f.say(t, "group", "wr_group", "ou_owner", "clarify LOOP-7")
	if !strings.Contains(reply, "Started clarifying LOOP-7") {
		t.Fatalf("start = %q", reply)
	}
	conv := start.ConversationID
	f.waitStatus(t, conv, domain.BotClarifyAsking)
	post := f.waitPosts(t, conv, 1)[0]
	if !strings.Contains(post.Content, "click \"Submit answers, next round\" on the card") || post.SendRoute != repo.BotSendRoutePushChat {
		t.Fatalf("questions = %+v", post)
	}
	item := domain.BotInteraction{ID: "wecom-quote", BotID: f.bot.ID, SenderID: "ou_member", Content: "Yes to SMS", Quote: strings.SplitN(post.Content, "\n", 2)[0] + "\nQ1 How should acceptance be confirmed?"}
	f.s.EnqueueBotInteraction(item, "group", "wr_group")
	quoted, _ := f.s.BotInteraction(item.ID)
	cconv, _ := f.s.BotConversation(quoted.ConversationID)
	f.classes = []string{`{"question":2,"guess":2,"confidence":0.4}`}
	reply, err := f.h.generateBotReply(context.Background(), f.bot, cconv, nil, quoted)
	if err != nil || !strings.Contains(reply, "is this your answer to Q2?") || !strings.Contains(reply, "Click a button on the card to confirm") {
		t.Fatalf("quoted = %q %v", reply, err)
	}
	// The speaker answers the question in text.
	if reply, _ := f.say(t, "group", "wr_group", "ou_member", "yes"); !strings.Contains(reply, "Recorded as the answer to Q2") {
		t.Fatalf("yes = %q", reply)
	}
}

// A chat clarification runs as the bound account of the member who started
// it, not the requirement's responsible person, and stops once that member
// lost the project's execution permission. The platform clarification keeps
// the responsible person.
func TestChatClarificationRunsAsTheStarter(t *testing.T) {
	f := newClarifyChatFixture(t, domain.BotChannelDingTalk)
	f.rounds = []map[string]any{clarifyQuestionsRound}
	reply, start := f.say(t, "single", "cid-starter", "ou_member", "clarify #7")
	if !strings.Contains(reply, "Started clarifying LOOP-7") {
		t.Fatalf("start = %q", reply)
	}
	sess := f.waitStatus(t, start.ConversationID, domain.BotClarifyAsking)
	f.mu.Lock()
	actor := f.inputs[0].ActorUserID
	f.mu.Unlock()
	if actor != 43 {
		t.Fatalf("round ran as %d, want the starter 43", actor)
	}
	issue, _ := f.s.Issue("iss-7")
	if user, err := f.h.clarify.clarifyUser(issue, chatClarifyRequest{ActorUserID: 43}); err != nil || user.ID != 43 {
		t.Fatalf("chat clarification user = %+v %v", user, err)
	}
	responsible, _ := f.s.ResponsibleUser(issue)
	if user, err := f.h.clarify.clarifyUser(issue, chatClarifyRequest{}); err != nil || user.ID != responsible.ID {
		t.Fatalf("platform clarification user = %+v %v", user, err)
	}

	project, _ := f.s.Project("p")
	members := project.Members[:0]
	for _, m := range project.Members {
		if m.UserID != 43 {
			members = append(members, m)
		}
	}
	project.Members = members
	f.s.PutProject(project)
	if err := f.h.runBotClarifyRound(f.bot, sess, "Addition: SMS needed"); err == nil || !strings.Contains(err.Error(), "the member who started the clarification cannot continue") {
		t.Fatalf("round after removal = %v", err)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.inputs) != 1 {
		t.Fatalf("analysis ran after the starter was removed: %d rounds", len(f.inputs))
	}
}

// A GitHub issue synced into the project keeps the tracker number in
// issue.Number, so it shares the number of the platform requirement LOOP-7.
// Each displayed key names exactly one requirement; the bare number stays
// ambiguous and asks for a key.
func TestChatClarificationKeysOfSyncedGitHubIssues(t *testing.T) {
	f := newClarifyChatFixture(t, domain.BotChannelFeishu)
	if err := f.s.PutIssue(domain.Issue{ID: "gh-repo-7", ProjectID: "p", Number: 7, Kind: "issue", Source: "github", Title: "Report export times out",
		ExternalRef: &domain.ExternalRef{Source: "github", ExternalID: "990007", ExternalIID: 7, ExternalType: "issue"}}); err != nil {
		t.Fatal(err)
	}
	local, _ := f.s.Issue("iss-7")
	gh, _ := f.s.Issue("gh-repo-7")
	if got := f.h.botIssueLabel(gh); got != "#7" {
		t.Fatalf("GitHub issue label = %q, want #7", got)
	}
	if got := f.h.botIssueLabel(local); got != "LOOP-7" {
		t.Fatalf("platform requirement label = %q, want LOOP-7", got)
	}
	for ref, want := range map[string]string{"LOOP-7": "iss-7", "loop-7": "iss-7", "#7": "gh-repo-7", "Report export times out": "gh-repo-7"} {
		issue, refusal := f.h.findBotClarifyIssue(f.bot, domain.BotConversation{}, ref)
		if refusal != "" || issue.ID != want {
			t.Fatalf("ref %q = %q (%s), want %s", ref, issue.ID, refusal, want)
		}
	}
	if _, refusal := f.h.findBotClarifyIssue(f.bot, domain.BotConversation{}, "7"); !strings.Contains(refusal, "matches several requirements") {
		t.Fatalf("bare number refusal = %q", refusal)
	}
	// Without a platform requirement of that number the old key still resolves.
	if err := f.s.DeleteIssue("iss-7"); err != nil {
		t.Fatal(err)
	}
	if issue, refusal := f.h.findBotClarifyIssue(f.bot, domain.BotConversation{}, "LOOP-7"); refusal != "" || issue.ID != "gh-repo-7" {
		t.Fatalf("legacy key = %q (%s)", issue.ID, refusal)
	}
}
