import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import ChangesPanel from "../src/ChangesPanel.jsx";
import { diffTotals, mergeChanges, parseUnifiedDiff } from "../src/changes.js";

const PATCH = [
  "diff --git a/web/app/approvals.js b/web/app/approvals.js",
  "--- a/web/app/approvals.js",
  "+++ b/web/app/approvals.js",
  "@@ -10,4 +10,5 @@ render()",
  " const state = load();",
  "-render(state);",
  "+render(state, { batch: true });",
  "+track(state);",
  " return state;",
].join("\n");

function readyChanges(overrides = {}) {
  const files = mergeChanges(
    [
      { path: "web/app/approvals.js", index: " ", worktree: "M" },
      { path: "web/app/new.js", index: "?", worktree: "?" },
    ],
    parseUnifiedDiff(PATCH),
  );
  return {
    status: "ready",
    files,
    repositories: [],
    additions: diffTotals(files).additions,
    deletions: diffTotals(files).deletions,
    truncated: false,
    warning: "",
    reason: "",
    refresh: vi.fn(),
    loadFile: vi.fn(async () => ({ binary: false, hunks: [], additions: 0, deletions: 0 })),
    ...overrides,
  };
}

test("lists changed files with status and line counts", () => {
  const changes = readyChanges();
  render(<ChangesPanel changes={changes} />);
  expect(screen.getByText("approvals.js")).toBeInTheDocument();
  expect(screen.getAllByText("web/app")).toHaveLength(2);
  expect(screen.getByText("files")).toBeInTheDocument();
  expect(screen.getAllByText("+2").length).toBeGreaterThan(0);
  expect(screen.getAllByText("−1").length).toBeGreaterThan(0);
  expect(screen.getByText("Untracked")).toBeInTheDocument();
});

test("opens a file diff and returns to the list", () => {
  const changes = readyChanges();
  render(<ChangesPanel changes={changes} />);
  fireEvent.click(screen.getByText("approvals.js"));
  expect(screen.getByText("Back to changes")).toBeInTheDocument();
  expect(screen.getByText("@@ -10,4 +10,5 @@ render()")).toBeInTheDocument();
  expect(screen.getByText("render(state, { batch: true });")).toBeInTheDocument();
  expect(screen.getByText("render(state);")).toBeInTheDocument();
  fireEvent.click(screen.getByText("Back to changes"));
  expect(screen.getByText("new.js")).toBeInTheDocument();
});

test("loads untracked file content on demand", async () => {
  const changes = readyChanges({
    loadFile: vi.fn(async () => ({
      binary: false,
      additions: 1,
      deletions: 0,
      hunks: [
        {
          header: "@@ -0,0 +1,1 @@",
          section: "",
          lines: [{ kind: "add", text: "export const ready = true;", oldNo: 0, newNo: 1 }],
        },
      ],
    })),
  });
  render(<ChangesPanel changes={changes} />);
  fireEvent.click(screen.getByText("new.js"));
  expect(await screen.findByText("This file is not tracked by git yet; its full content is shown below.")).toBeInTheDocument();
  expect(changes.loadFile).toHaveBeenCalledTimes(1);
});

test("prepares a workflow draft from the selected workspace text preview", async () => {
  const loadFile = vi.fn(async () => ({ binary: false, additions: 1, deletions: 0, hunks: [
    { header: "@@ -0,0 +1 @@", lines: [{ kind: "add", text: "# Launch plan", newNo: 1 }] },
  ] }));
  const prepare = vi.fn();
  const files = mergeChanges([
    { path: "docs/launch.md", index: "?", worktree: "?" },
    { path: "docs/deleted.md", index: " ", worktree: "D" },
  ], []);
  render(<ChangesPanel changes={readyChanges({ files, loadFile })} onPrepareWorkflowDraft={prepare} />);
  fireEvent.click(screen.getByText("launch.md"));
  const use = await screen.findByRole("button", { name: "Save as flow draft" });
  fireEvent.click(use);
  expect(prepare).toHaveBeenCalledWith({ workspacePath: "docs/launch.md" });
  fireEvent.click(screen.getByText("Back to changes"));
  fireEvent.click(screen.getByText("deleted.md"));
  expect(await screen.findByText("# Launch plan")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save as flow draft" })).toBeNull();
});

test("shows the empty state and the workspace reason", () => {
  const { rerender } = render(
    <ChangesPanel changes={readyChanges({ files: [], additions: 0, deletions: 0 })} />,
  );
  expect(screen.getByText("The workspace has no uncommitted changes.")).toBeInTheDocument();
  expect(screen.getByText("Changes that are already committed or pushed are not counted here.")).toBeInTheDocument();
  rerender(
    <ChangesPanel
      changes={readyChanges({
        status: "unavailable",
        files: [],
        additions: 0,
        deletions: 0,
        reason: "The workspace was reclaimed; a saved snapshot can be restored on demand",
      })}
    />,
  );
  expect(
    screen.getByText("The workspace was reclaimed; a saved snapshot can be restored on demand"),
  ).toBeInTheDocument();
});

// Committed work never reaches the panel, so the empty state names the branch
// and links to the code host instead of leaving "Changes 0"looking like a broken panel.
test("empty state points at the work branch on the code host", () => {
  render(
    <ChangesPanel
      changes={readyChanges({
        files: [],
        additions: 0,
        deletions: 0,
        repositories: [
          {
            name: "agent-flow",
            cloneUrl: "git@github.com:example/agent-flow.git",
            baseBranch: "main",
            workBranch: "feature/fix-20261102-1912",
          },
        ],
      })}
    />,
  );
  expect(screen.getByText("feature/fix-20261102-1912")).toBeInTheDocument();
  expect(screen.getByText("main")).toBeInTheDocument();
  const link = screen.getByRole("link", { name: /View this branch's changes in the repository/ });
  expect(link).toHaveAttribute(
    "href",
    "https://github.com/example/agent-flow/compare/main...feature/fix-20261102-1912",
  );
});

test("git failures surface above the empty state", () => {
  render(
    <ChangesPanel
      changes={readyChanges({
        files: [],
        additions: 0,
        deletions: 0,
        warning: "Could not read the Git status",
      })}
    />,
  );
  expect(screen.getByRole("alert")).toHaveTextContent("Could not read the Git status");
});

// A reclaimed workspace is the usual state once the work is pushed, so the
// branch entry stays available there too.
test("a reclaimed workspace still points at the work branch on the code host", () => {
  render(
    <ChangesPanel
      changes={readyChanges({
        status: "unavailable",
        files: [],
        reason: "The workspace was reclaimed; a saved snapshot can be restored on demand",
        repositories: [
          {
            name: "agent-flow",
            cloneUrl: "https://github.com/example/agent-flow.git",
            baseBranch: "main",
            workBranch: "feature/fix-1",
          },
        ],
      })}
    />,
  );
  expect(screen.getByText("The workspace was reclaimed; a saved snapshot can be restored on demand")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: /View this branch's changes in the repository/ })).toHaveAttribute(
    "href",
    "https://github.com/example/agent-flow/compare/main...feature/fix-1",
  );
});
