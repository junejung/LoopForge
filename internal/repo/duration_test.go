package repo

import (
	"testing"
	"time"

	"agentflow/internal/domain"
)

func TestRunDurationPrefersLastNodeFinish(t *testing.T) {
	created := time.Date(2026, 8, 17, 16, 6, 46, 0, time.UTC)
	closeAt := time.Date(2026, 8, 17, 17, 40, 17, 0, time.UTC)
	restoredAt := time.Date(2026, 8, 18, 4, 21, 0, 0, time.UTC)
	run := domain.Run{
		Status:    "succeeded",
		CreatedAt: created,
		UpdatedAt: restoredAt,
		Nodes: map[string]*domain.NodeRun{
			"analyze": {FinishedAt: created.Add(7 * time.Minute)},
			"close":   {FinishedAt: closeAt},
		},
	}
	got := runDuration(run, restoredAt)
	want := closeAt.Sub(created).Milliseconds()
	if got != want {
		t.Fatalf("duration=%d want %d (close-created), not restore-created %d", got, want, restoredAt.Sub(created).Milliseconds())
	}
}

func TestRunExecutionDurationSumsNodeTime(t *testing.T) {
	created := time.Date(2026, 8, 17, 16, 0, 0, 0, time.UTC)
	run := domain.Run{
		Status:    "succeeded",
		CreatedAt: created,
		UpdatedAt: created.Add(6 * time.Hour),
		Nodes: map[string]*domain.NodeRun{
			"analyze": {StartedAt: created.Add(time.Hour), FinishedAt: created.Add(70 * time.Minute)},
			// A node with no end time is not counted in execution time.
			"running": {StartedAt: created.Add(2 * time.Hour)},
			// A node with inverted timestamps is skipped as well.
			"broken": {StartedAt: created.Add(3 * time.Hour), FinishedAt: created.Add(2 * time.Hour)},
			"close":  {StartedAt: created.Add(4 * time.Hour), FinishedAt: created.Add(4*time.Hour + 5*time.Minute)},
		},
	}
	got := runExecutionDuration(run)
	want := int64(15 * time.Minute / time.Millisecond)
	if got != want {
		t.Fatalf("execution duration=%d want %d", got, want)
	}
	// Execution time only sums node durations, so it is clearly smaller than the end-to-end wall clock.
	if wall := runDuration(run, created.Add(6*time.Hour)); wall <= got {
		t.Fatalf("wall duration=%d should exceed execution duration=%d", wall, got)
	}
}

func TestRunWaitDurationExcludesExecution(t *testing.T) {
	created := time.Date(2026, 8, 17, 16, 0, 0, 0, time.UTC)
	lastFinished := created.Add(3 * time.Hour)
	run := domain.Run{
		Status:    "succeeded",
		CreatedAt: created,
		Nodes: map[string]*domain.NodeRun{
			"work": {StartedAt: created.Add(2 * time.Hour), FinishedAt: lastFinished},
		},
	}
	// Waiting 2 hours + executing 1 hour = 3 hours end to end.
	if got, want := runExecutionDuration(run), int64(time.Hour/time.Millisecond); got != want {
		t.Fatalf("execution duration=%d want %d", got, want)
	}
	if got, want := runWaitDuration(run, lastFinished), int64(2*time.Hour/time.Millisecond); got != want {
		t.Fatalf("wait duration=%d want %d", got, want)
	}
}

func TestRunWaitDurationMergesParallelNodeIntervals(t *testing.T) {
	created := time.Date(2026, 8, 17, 16, 0, 0, 0, time.UTC)
	finished := created.Add(10 * time.Minute)
	run := domain.Run{Status: "succeeded", CreatedAt: created, Nodes: map[string]*domain.NodeRun{
		"a": {StartedAt: created.Add(5 * time.Minute), FinishedAt: finished},
		"b": {StartedAt: created.Add(5 * time.Minute), FinishedAt: finished},
	}}
	if got, want := runExecutionDuration(run), int64(10*time.Minute/time.Millisecond); got != want {
		t.Fatalf("summed execution duration=%d want %d", got, want)
	}
	if got, want := runActiveDuration(run, finished), int64(5*time.Minute/time.Millisecond); got != want {
		t.Fatalf("active duration=%d want %d", got, want)
	}
	if got, want := runWaitDuration(run, finished), int64(5*time.Minute/time.Millisecond); got != want {
		t.Fatalf("wait duration=%d want %d", got, want)
	}
}

func TestUsageCostKnown(t *testing.T) {
	if !usageCostKnown(domain.TokenUsage{CostStatus: "reported"}) {
		t.Fatal("reported usage should be known")
	}
	if usageCostKnown(domain.TokenUsage{CostStatus: "unknown", CostUSD: 1}) {
		t.Fatal("explicit unknown should stay unknown even with amount")
	}
	// Legacy data has no costStatus: a non-zero amount counts as identified, a zero amount as unidentified.
	if !usageCostKnown(domain.TokenUsage{CostUSD: 0.5}) {
		t.Fatal("legacy usage with amount should be known")
	}
	if usageCostKnown(domain.TokenUsage{}) {
		t.Fatal("legacy usage without amount should be unknown")
	}
}
