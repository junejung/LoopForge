package httpapi

import (
	"slices"
	"strings"
	"testing"

	"agentflow/internal/domain"
)

func TestConversationRequirementIssueDefaults(t *testing.T) {
	s := &AgentToolSession{ProjectID: "p", UserID: 7, User: domain.User{LoginName: "alice", ChineseName: " Alice Liddell "}, ChatSessionID: "chat-1"}
	run := domain.Run{ID: "ws-1", Repositories: []domain.RepositoryContext{{RepositoryID: "repo-web"}, {Name: "no-id"}, {RepositoryID: "repo-api"}}}
	issue := conversationRequirementIssue(s, run, domain.AssistantSession{Title: "Fix login page"}, conversationRequirement{Title: "Fix login page copy", Description: "The button label is wrong"})

	if !strings.HasPrefix(issue.ID, "issue-") || issue.ProjectID != "p" || issue.Title != "Fix login page copy" || issue.Description != "The button label is wrong" {
		t.Fatalf("identity fields = %+v", issue)
	}
	if issue.Status != "in_progress" || issue.Priority != "medium" || issue.Kind != "requirement" || issue.Source != "local" || issue.AutomationState != "ignored" {
		t.Fatalf("default fields = %+v", issue)
	}
	if issue.AssigneeUserID != 7 || issue.ConversationSessionID != "chat-1" {
		t.Fatalf("owner fields = %+v", issue)
	}
	if !slices.Equal(issue.RepositoryIDs, []string{"repo-web", "repo-api"}) || issue.RepositoryID != "repo-web" {
		t.Fatalf("repositories = %v / %q", issue.RepositoryIDs, issue.RepositoryID)
	}
	if len(issue.Operations) != 1 {
		t.Fatalf("operations = %+v", issue.Operations)
	}
	op := issue.Operations[0]
	if op.Actor != "Alice Liddell" || op.ActorUserID != 7 || op.Action != "create" || op.At.IsZero() {
		t.Fatalf("operation = %+v", op)
	}
	if op.Detail != "Recognized as a requirement in conversation \"Fix login page\" and created; code changes are made directly in conversation workspace ws-1" {
		t.Fatalf("detail = %q", op.Detail)
	}
}

func TestConversationRequirementIssueFallbacks(t *testing.T) {
	s := &AgentToolSession{ProjectID: "p", UserID: 7, User: domain.User{LoginName: "alice", ChineseName: "  "}}
	long := strings.Repeat("长", 250) // i18n:zh-fixture rune (not byte) truncation needs multi-byte text
	issue := conversationRequirementIssue(s, domain.Run{ID: "ws-2"}, domain.AssistantSession{Title: "  "}, conversationRequirement{Title: long})

	if issue.Title != truncateRunes(long, 200) {
		t.Fatalf("title must be truncated to 200 runes, got %d", len([]rune(issue.Title)))
	}
	if issue.RepositoryIDs != nil || issue.RepositoryID != "" {
		t.Fatalf("a run without repositories must not set any: %v / %q", issue.RepositoryIDs, issue.RepositoryID)
	}
	op := issue.Operations[0]
	if op.Actor != "alice" {
		t.Fatalf("actor must fall back to the login name, got %q", op.Actor)
	}
	if op.Detail != "Recognized as a requirement in the conversation and created; code changes are made directly in conversation workspace ws-2" {
		t.Fatalf("detail = %q", op.Detail)
	}

	// i18n:zh-fixture rune truncation of a long multi-byte title.
	titled := conversationRequirementIssue(s, domain.Run{ID: "ws-3"}, domain.AssistantSession{Title: strings.Repeat("题", 50)}, conversationRequirement{Title: "t"})
	want := "Recognized as a requirement in conversation \"" + truncateRunes(strings.Repeat("题", 50), 40) + "\" and created; code changes are made directly in conversation workspace ws-3"
	if got := titled.Operations[0].Detail; got != want {
		t.Fatalf("detail = %q, want %q", got, want)
	}
}
