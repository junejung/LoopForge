package repo

import (
	"testing"
	"time"

	"agentflow/internal/domain"
)

func issueRun(t *testing.T, s *Store, id, issueID, status string) {
	t.Helper()
	run := domain.Run{
		ID: id, Status: status,
		ExecutionContext: domain.TelemetryContext{IssueID: issueID},
		Nodes:            map[string]*domain.NodeRun{},
	}
	if err := s.PutRun(run); err != nil {
		t.Fatal(err)
	}
}

// When an issue is retriggered a new run is created and the old run stays failed. A failed run keeps its workspace for retry,
// which also keeps its container around; once the issue reruns from scratch nobody will retry the old run.
func TestSupersededIssueRunIDsFindsReplacedRuns(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	issueRun(t, s, "run-old-failed", "issue-1", "failed")
	issueRun(t, s, "run-old-cancelled", "issue-1", "cancelled")
	issueRun(t, s, "run-old-succeeded", "issue-1", "succeeded")
	issueRun(t, s, "run-new", "issue-1", "running")
	issueRun(t, s, "run-other-issue", "issue-2", "failed")

	got := map[string]bool{}
	for _, id := range s.SupersededIssueRunIDs("issue-1", "run-new") {
		got[id] = true
	}

	if !got["run-old-failed"] || !got["run-old-cancelled"] {
		t.Fatalf("settled runs of the same issue must be superseded: %v", got)
	}
	if got["run-new"] {
		t.Fatal("the run that just started must never be superseded")
	}
	if got["run-other-issue"] {
		t.Fatal("another issue's run must not be touched")
	}
	// Successful runs are handled by the terminal-state cleanup flow, not this path.
	if got["run-old-succeeded"] {
		t.Fatal("succeeded runs are handled by terminal cleanup")
	}
}

// A run whose workspace has already been cleaned up does not need to be reclaimed again.
func TestSupersededIssueRunIDsSkipsAlreadyCleaned(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	issueRun(t, s, "run-cleaned", "issue-1", "cancelled")
	claimed, err := s.ClaimRunWorkspaceCleanup("run-cleaned", time.Now().UTC())
	if err != nil || !claimed {
		t.Fatalf("cleanup claim failed: claimed=%v err=%v", claimed, err)
	}

	if ids := s.SupersededIssueRunIDs("issue-1", ""); len(ids) != 0 {
		t.Fatalf("already cleaned run must not be reclaimed again: %v", ids)
	}
}

func TestIdleSandboxRunIDsUsesPerStatusCutoff(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	for _, status := range []string{"failed", "waiting", "running", "succeeded", "cancelled"} {
		issueRun(t, s, "run-"+status, "", status)
	}
	issueRun(t, s, "run-failed-cleaned", "", "failed")
	if err := s.DB.Model(&runRow{}).Where("id = ?", "run-failed-cleaned").Update("workspace_cleaned_at", time.Now().UTC()).Error; err != nil {
		t.Fatal(err)
	}
	now := time.Now().UTC()
	ids := func(failedBefore, waitingBefore time.Time) map[string]bool {
		got := map[string]bool{}
		for _, id := range s.IdleSandboxRunIDs(failedBefore, waitingBefore) {
			got[id] = true
		}
		return got
	}
	if got := ids(now.Add(-time.Hour), now.Add(-time.Hour)); len(got) != 0 {
		t.Fatalf("runs updated just now are not idle: %v", got)
	}
	if got := ids(now.Add(time.Hour), now.Add(-time.Hour)); len(got) != 1 || !got["run-failed"] {
		t.Fatalf("only the uncleaned failed run passes the failed cutoff: %v", got)
	}
	if got := ids(now.Add(time.Hour), now.Add(time.Hour)); len(got) != 2 || !got["run-failed"] || !got["run-waiting"] {
		t.Fatalf("running and settled runs are never idle candidates: %v", got)
	}
}

func TestSupersededIssueRunIDsIgnoresEmptyIssue(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })

	issueRun(t, s, "run-no-issue", "", "failed")

	if ids := s.SupersededIssueRunIDs("", ""); len(ids) != 0 {
		t.Fatalf("an empty issue must not match every run: %v", ids)
	}
}

// After an idle container is reclaimed, a retry must rebuild it from the same image; once the Dockerfile in the directory
// has been edited, only the run snapshot still references the old image.
func TestLiveSandboxDockerfilesReadsFrozenSnapshots(t *testing.T) {
	s, err := OpenTest()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.Close() })
	put := func(id, content string) {
		run := domain.Run{ID: id, Status: "failed", Nodes: map[string]*domain.NodeRun{}}
		if content != "" {
			run.WorkflowSnapshot.SandboxSnapshot = &domain.RunnerSandboxSpec{Dockerfile: &domain.DockerfileDefinition{ID: "df", Content: content}}
		}
		if err := s.PutRun(run); err != nil {
			t.Fatal(err)
		}
	}
	put("run-live", "FROM old")
	put("run-no-snapshot", "")
	put("run-cleaned", "FROM cleaned")
	if err := s.DB.Model(&runRow{}).Where("id = ?", "run-cleaned").Update("workspace_cleaned_at", time.Now().UTC()).Error; err != nil {
		t.Fatal(err)
	}
	got := s.LiveSandboxDockerfiles()
	if len(got) != 1 || got[0].Content != "FROM old" {
		t.Fatalf("live snapshot dockerfiles = %+v", got)
	}
}
