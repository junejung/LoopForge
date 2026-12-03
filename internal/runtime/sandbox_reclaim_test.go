package runtime

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// A machine can host both the control plane's agentflow-run-* containers and
// the runner's agentflow-rt-* containers; the runner cleans the latter up per
// workspace. Ownership is decided by the /workspace binding, never by name.
func TestParseDockerSandboxMountsOnlyClaimsOwnRoot(t *testing.T) {
	root := filepath.Clean("/data/app/skillhub-agent/workspaces")
	out := "/agentflow-run-1\t" + root + "/run-1\n" +
		"/agentflow-run-2\t" + root + "/run-2\n" +
		"/agentflow-rt-9-code\t/root/.agentflow-runner/workspace/runs/run-2\n" +
		"/agentflow-run-3\t" + root + "/nested/run-3\n" +
		"/agentflow-run-4\t\n" +
		"malformed line\n"

	found := parseDockerSandboxMounts(out, root)

	want := map[string]string{"agentflow-run-1": "run-1", "agentflow-run-2": "run-2"}
	if len(found) != len(want) {
		t.Fatalf("found = %v, want %v", found, want)
	}
	for container, workspace := range want {
		if found[container] != workspace {
			t.Fatalf("found[%q] = %q, want %q", container, found[container], workspace)
		}
	}
}

// This is the root cause of the leak: after a worker restart the in-memory
// sandbox handle is gone while the container keeps running. Reclaiming must
// depend only on whether the run still holds its workspace, not on whether
// this process remembers the container.
func TestStaleSandboxContainersKeepsOnlyLiveRuns(t *testing.T) {
	found := map[string]string{
		"agentflow-run-live":      "run-live",
		"agentflow-run-done":      "run-done",
		"agentflow-persist-run-p": "persist-run-p",
	}

	stale := staleSandboxContainers(found, []string{"run-live", "run-p"})

	if _, ok := stale["agentflow-run-live"]; ok {
		t.Fatal("a run that still owns its workspace must keep its container")
	}
	if _, ok := stale["agentflow-persist-run-p"]; ok {
		t.Fatal("persist- workspace of a live run must be kept")
	}
	if stale["agentflow-run-done"] != "run-done" {
		t.Fatalf("finished run must be reclaimed, got %v", stale)
	}
}

// A run that was already deleted is absent from the live list, and its
// container must be reclaimed; such containers stay in the running state, so
// docker prune never touches them.
func TestStaleSandboxContainersReclaimsDeletedRuns(t *testing.T) {
	found := map[string]string{"agentflow-run-gone": "run-gone"}
	if len(staleSandboxContainers(found, nil)) != 1 {
		t.Fatal("container of a deleted run must be reclaimable")
	}
}

func TestCollectDockerSandboxMountsSkipsVanishedContainer(t *testing.T) {
	root := t.TempDir()
	bin := t.TempDir()
	script := `#!/bin/sh
last=""
for a in "$@"; do last="$a"; done
case "$last" in
gone) echo "Error: No such object: gone" >&2; exit 1 ;;
keep) printf '/agentflow-run-1\t%s\n' "$AF_ROOT/run-1" ;;
*) echo "boom" >&2; exit 1 ;;
esac
`
	if err := os.WriteFile(filepath.Join(bin, "docker"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("AF_ROOT", root)
	out, err := collectDockerSandboxMounts(context.Background(), []string{"gone", "keep"})
	if err != nil {
		t.Fatal(err)
	}
	found := parseDockerSandboxMounts(out, root)
	if found["agentflow-run-1"] != "run-1" {
		t.Fatalf("found = %v", found)
	}
	if _, err := collectDockerSandboxMounts(context.Background(), []string{"bad"}); err == nil || !strings.Contains(err.Error(), "boom") {
		t.Fatalf("real inspect failure = %v", err)
	}
}
