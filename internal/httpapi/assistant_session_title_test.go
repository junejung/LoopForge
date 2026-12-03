package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"agentflow/internal/domain"
	"agentflow/internal/repo"
	"github.com/gin-gonic/gin"
)

func callRenameSession(h *assistantHandlers, user domain.User, id, title string) (int, string) {
	body, _ := json.Marshal(gin.H{"title": title})
	c, rec := workbenchContext(user, "PUT", "/api/assistant/sessions/"+id+"/title", bytes.NewBuffer(body))
	c.Params = gin.Params{{Key: "id", Value: id}}
	h.renameSession(c)
	return rec.Code, rec.Body.String()
}

func TestRenameAssistantSessionDuringGeneration(t *testing.T) {
	h, owner, peer, _, _ := sharedWorkbenchFixture(t)
	entered, release := make(chan struct{}), make(chan struct{})
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	h.generate = func(turnCtx context.Context, _ string, _ domain.User) (string, error) {
		close(entered)
		select {
		case <-release:
			return `{"message":"generation complete","drafts":[]}`, nil
		case <-ctx.Done():
			return "", ctx.Err()
		case <-turnCtx.Done():
			return "", turnCtx.Err()
		}
	}

	const id = "running-title"
	if err := h.repo.PutAssistantSession(owner.ID, domain.AssistantSession{
		ID: id, ProjectID: "workbench", Title: "Name set manually earlier", TitleEdited: true,
	}); err != nil {
		t.Fatal(err)
	}
	c, rec := workbenchContext(owner, "POST", "/api/assistant/generations", bytes.NewBufferString(
		`{"sessionId":"running-title","projectId":"workbench","messages":[{"role":"user","content":"rename requested during generation"}]}`,
	))
	h.startGeneration(c)
	if rec.Code != 202 {
		t.Fatalf("start: %d %s", rec.Code, rec.Body.String())
	}
	select {
	case <-entered:
	case <-time.After(5 * time.Second):
		t.Fatal("generation did not start")
	}

	before, _ := h.repo.AssistantSession(owner.ID, id)
	// i18n:zh-fixture — 60 runes (180 bytes) must pass the 128-character title limit: it counts runes, not bytes
	title := strings.Repeat("会话", 30)
	code, response := callRenameSession(h, peer, id, "  "+title+"  ")
	if code != 200 {
		t.Fatalf("rename: %d %s", code, response)
	}
	var saved map[string]any
	if err := json.Unmarshal([]byte(response), &saved); err != nil || len(saved) != 2 || saved["title"] != title || saved["titleEdited"] != true {
		t.Fatalf("rename response: %s", response)
	}
	after, _ := h.repo.AssistantSession(owner.ID, id)
	before.Title = title
	if !reflect.DeepEqual(after, before) {
		t.Fatalf("rename changed more than the title: got %+v, want %+v", after, before)
	}
	g, _ := h.repo.PeekAssistantGeneration(owner.ID, id)
	if g.Status != "running" {
		t.Fatalf("rename changed the running turn to %q", g.Status)
	}
	transcript, _ := json.Marshal(after)
	if code, _ := callSession(h, peer, "PUT", id, transcript); code != 409 {
		t.Fatalf("full conversation PUT during a generation returned %d", code)
	}

	close(release)
	completed := waitForCompletedGeneration(t, h, owner.ID, id)
	if completed.Title != title || !completed.TitleEdited || len(completed.Messages) != 2 {
		t.Fatalf("reply did not preserve the chosen title and transcript: %+v", completed)
	}
	for _, row := range h.repo.ListAssistantSessions(owner.ID) {
		if row.ID == id && row.Title == title && row.TitleEdited {
			return
		}
	}
	t.Fatal("the history list did not show the renamed session")
}

func TestRenameAssistantSessionPermissionsAndValidation(t *testing.T) {
	h, owner, peer, outsider, flowRun := sharedWorkbenchFixture(t)
	for _, session := range []domain.AssistantSession{
		{ID: "private-title", Title: "Private chat"},
		{ID: "project-title", Title: "Project chat", ProjectID: "workbench"},
	} {
		if err := h.repo.PutAssistantSession(owner.ID, session); err != nil {
			t.Fatal(err)
		}
	}
	if err := h.repo.PutAssistantSession(outsider.ID, domain.AssistantSession{
		ID: "old-run-title", ProjectID: "workbench", RunID: flowRun.RunID,
	}); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name  string
		user  domain.User
		id    string
		title string
		code  int
	}{
		{"private owner", owner, "private-title", strings.Repeat("🙂", 128), 200},
		{"private outsider", peer, "private-title", "rename", 404},
		{"project member", peer, "project-title", "New project name", 200},
		{"project outsider", outsider, "project-title", "rename", 403},
		{"legacy run owner outside the project", outsider, "old-run-title", "rename", 403},
		{"shared flow run", owner, flowRun.ID, "rename", 403},
		{"missing conversation", owner, "missing-title", "rename", 404},
		{"blank title", owner, "private-title", " \t　", 400},
		// i18n:zh-fixture — 129 runes exceed the limit although a byte count would not distinguish them
		{"long title", owner, "private-title", strings.Repeat("会", 129), 400},
	} {
		t.Run(tc.name, func(t *testing.T) {
			if code, response := callRenameSession(h, tc.user, tc.id, tc.title); code != tc.code {
				t.Fatalf("rename: %d %s, want %d", code, response, tc.code)
			}
		})
	}
}

// A scheduled reply with a notification block is rewritten after the turn
// ends; that write must keep a manual title longer than a prompt title.
func TestScheduledNotificationReplyKeepsLongManualTitle(t *testing.T) {
	s, err := repo.OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(s.Close)
	if err := s.PutUser(domain.User{LoginName: "rename-owner", CodeBuddyAPIKey: "test-ai-key"}); err != nil {
		t.Fatal(err)
	}
	owner, _ := s.UserByLoginName("rename-owner")
	if err := s.PutProject(domain.Project{ID: "rename-project", Name: "Project", OwnerID: owner.ID}); err != nil {
		t.Fatal(err)
	}
	task := assistantTask{ID: "rename-task", ProjectID: "rename-project", Name: "Patrol", Prompt: "Patrol the service", IntervalSec: 3600}
	if err := s.PutAssistantTask(owner.ID, task); err != nil {
		t.Fatal(err)
	}
	scheduledSession := func() domain.AssistantSession {
		for _, item := range s.ListAssistantSessionsBySource(domain.AssistantSourceScheduled) {
			if item.TaskID == task.ID {
				stored, _ := s.AssistantSession(owner.ID, item.ID)
				return stored
			}
		}
		t.Fatal("scheduled conversation not found")
		return domain.AssistantSession{}
	}
	const reply = "Patrol complete\n```notification\n{\"title\":\"Patrol\",\"summary\":\"All normal\"}\n```"
	h := &assistantHandlers{deps: &deps{repo: s}}

	// Renamed while the scheduled turn is running.
	// i18n:zh-fixture — titles of 50 and 60 runes must not be cut to the 36-rune default
	duringRun := strings.Repeat("巡检", 25)
	h.generate = func(context.Context, string, domain.User) (string, error) {
		session := scheduledSession()
		if err := s.SetAssistantSessionTitle(owner.ID, session.ID, session.ProjectID, duringRun); err != nil {
			t.Error(err)
		}
		return reply, nil
	}
	h.runStoredAssistantTask(owner, task)
	session := scheduledSession()
	if session.Title != duringRun || !session.TitleEdited || strings.Contains(session.Messages[1].Content, "```notification") {
		t.Errorf("rename during the run: title %q edited=%v reply %s", session.Title, session.TitleEdited, session.Messages[1].Content)
	}

	// Renamed before the next run continues the pinned conversation.
	beforeRun := strings.Repeat("续接", 30) // i18n:zh-fixture
	if err := s.SetAssistantSessionTitle(owner.ID, session.ID, session.ProjectID, beforeRun); err != nil {
		t.Fatal(err)
	}
	h.generate = func(context.Context, string, domain.User) (string, error) { return reply, nil }
	ctx := withScheduledSessionPolicy(context.Background(), scheduledSessionPolicy{Continue: session.ID})
	if err := h.executeAssistantTask(ctx, owner, &task); err != nil {
		t.Fatal(err)
	}
	continued, _ := s.AssistantSession(owner.ID, session.ID)
	if continued.Title != beforeRun || !continued.TitleEdited || len(continued.Messages) != 4 {
		t.Fatalf("continued run: title %q edited=%v messages=%d", continued.Title, continued.TitleEdited, len(continued.Messages))
	}
}

// The project picker binds with a session that another device may have renamed
// since this one read it, so it sends no title fields.
func TestProjectBindingKeepsTitleRenamedElsewhere(t *testing.T) {
	h, owner, _, _, _ := sharedWorkbenchFixture(t)
	const id = "bind-title"
	if err := h.repo.PutAssistantSession(owner.ID, domain.AssistantSession{
		ID: id, Title: "Old name", TitleGenerated: true, Messages: []domain.AssistantMessage{{Role: "user", Content: "question"}},
	}); err != nil {
		t.Fatal(err)
	}
	if code, response := callRenameSession(h, owner, id, "New name from another device"); code != 200 {
		t.Fatalf("rename: %d %s", code, response)
	}
	c, rec := workbenchContext(owner, "PUT", "/api/assistant/sessions/"+id, bytes.NewBufferString(
		`{"id":"bind-title","projectId":"workbench","messages":[{"role":"user","content":"question"}]}`,
	))
	c.Params = gin.Params{{Key: "id", Value: id}}
	h.session(c)
	if rec.Code != 200 {
		t.Fatalf("bind: %d %s", rec.Code, rec.Body.String())
	}
	saved, _ := h.repo.AssistantSession(owner.ID, id)
	if saved.ProjectID != "workbench" || saved.Title != "New name from another device" || !saved.TitleEdited || saved.TitleGenerated {
		t.Fatalf("bound session = %+v", saved)
	}
}
