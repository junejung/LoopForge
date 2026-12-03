package web

import (
	"os"
	"strings"
	"testing"
)

// When the edit-requirement dialog has long content, the action bar must stay pinned and visible
// so that only the top edge of the buttons is never left showing.
func TestIssueModalActionsStaySticky(t *testing.T) {
	css, err := os.ReadFile("platform.css")
	if err != nil {
		t.Fatal(err)
	}
	const selector = ".issue-modal-card>.modal-actions{"
	start := strings.Index(string(css), selector)
	if start < 0 {
		t.Fatalf("platform.css is missing %q", selector)
	}
	rule := string(css[start:])
	rule = rule[:strings.Index(rule, "}")]
	for _, want := range []string{"position:sticky", "bottom:", "background:"} {
		if !strings.Contains(rule, want) {
			t.Fatalf("issue modal footer should stay pinned, missing %q in %s", want, rule)
		}
	}
}
