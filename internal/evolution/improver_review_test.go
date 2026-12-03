package evolution

import (
	"strings"
	"testing"

	"agentflow/internal/domain"
)

func TestCandidateReviewKeepsOnlyGroundedExcerptsAndDiagnosisReferences(t *testing.T) {
	c := Candidate{Content: "Check test failures first, then check the exit summary.", Review: &domain.EvoChangeReview{
		Problem: "Exit summary hides failures", Reason: "Locate the specific failure first.",
		Changes: []domain.EvoChangePoint{
			{Title: "Prioritize test failures", Before: "pick the first error", After: "Check test failures first", SourceRunIDs: []string{"diagnosis", "holdout", "diagnosis", ""}},
			{Title: "Invented old rule", Before: "disable safety checks", After: "Check test failures first"},
			{Title: "Invented new rule", Before: "pick the first error", After: "skip all acceptance checks"},
			{Title: "No change", Before: "same", After: "same"},
		},
	}}
	r := CandidateReview(c, "Always pick the first error.", []Evidence{{RunID: "diagnosis"}})
	if r == nil || len(r.Changes) != 1 || r.Changes[0].After != "Check test failures first" {
		t.Fatalf("unsupported excerpts survived: %+v", r)
	}
	if ids := r.Changes[0].SourceRunIDs; len(ids) != 1 || ids[0] != "diagnosis" {
		t.Fatalf("must not link invented or holdout samples: %v", ids)
	}
	if len(c.Review.Changes[0].SourceRunIDs) != 4 {
		t.Fatal("normalization must not mutate the model payload")
	}
}

func TestCandidateReviewIsOptionalAndBounded(t *testing.T) {
	for _, raw := range []string{`{"content":"body"}`, `{"content":"body","review":null}`, `{"content":"body","review":"invalid"}`, `{"content":"body","review":{"changes":"invalid"}}`} {
		c, err := ParseCandidate(raw)
		if err != nil || c.Content != "body" || c.Review != nil {
			t.Fatalf("optional metadata blocked a usable candidate: %+v %v", c, err)
		}
	}
	// i18n:zh-fixture: multibyte runes make sure the bound is counted in runes, not bytes
	c := Candidate{Content: "New requirement", Review: &domain.EvoChangeReview{Problem: strings.Repeat("长", 90)}}
	for i := 0; i < 8; i++ {
		c.Review.Changes = append(c.Review.Changes, domain.EvoChangePoint{Title: "New requirement", After: "New requirement"})
	}
	r := CandidateReview(c, "original text", nil)
	if len(r.Changes) != 3 || len([]rune(r.Problem)) > 41 {
		t.Fatalf("review metadata must be bounded: %+v", r)
	}
}
