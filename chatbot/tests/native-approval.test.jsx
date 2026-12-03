import React from "react";
import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import NativeApprovalPanel, {
  approvalCommandText,
  approvalKind,
  hasHiddenFields,
} from "../src/NativeApprovalPanel";

const decide = vi.fn();
const waited = (seconds) => new Date(Date.now() - (seconds * 1000 + 500)).toISOString();
const approvals = (items, extra = {}) => ({
  items,
  count: items.length,
  saving: "",
  error: "",
  expired: "",
  decide,
  ...extra,
});
const gitPush = {
  id: "a1",
  actorId: 1,
  tool: "Bash",
  summary: "git push",
  input: { command: "git push origin fix" },
  createdAt: waited(32),
};

test("the card states the tool, the redacted command and the risk of a push", () => {
  const { container } = render(<NativeApprovalPanel approvals={approvals([gitPush])} />);
  expect(screen.getByText("Awaiting approval")).toBeInTheDocument();
  expect(container.querySelector(".native-approval-summary")).toHaveTextContent("git push");
  expect(container.querySelector(".native-approval-kind")).toHaveTextContent("git push");
  expect(screen.getByText("git push origin fix")).toBeInTheDocument();
  expect(screen.getByText("Bash")).toBeInTheDocument();
  expect(screen.getByText("Waiting 32s")).toBeInTheDocument();
  expect(
    screen.getByText("Pushes local commits to the remote repository; the platform cannot undo a push."),
  ).toBeInTheDocument();
  // The expiry note gives no number of minutes, so it cannot drift from the backend approval timeout.
  expect(screen.getByText(/This approval expires/)).toBeInTheDocument();
  expect(screen.queryByText(/\d+\s*minutes?/)).toBeNull();
  const card = container.querySelector(".native-approval");
  expect(card.getAttribute("data-approval-id")).toBe("a1");
  expect(card.getAttribute("data-tool")).toBe("Bash");
  // The primary action is rightmost; DOM order is the focus order.
  const buttons = [...card.querySelectorAll(".native-approval-actions button")];
  expect(buttons.map((button) => button.textContent)).toEqual(["Deny", "Approve this action"]);
});

test("a remote repository write names itself and warns that others will see it", () => {
  const { container } = render(
    <NativeApprovalPanel
      approvals={approvals([
        // i18n:zh-fixture: the Go backend still labels external writes in Chinese
        { id: "a2", actorId: 1, tool: "Bash", summary: "GitHub CLI 写操作", input: { command: "gh pr create" } },
      ])}
    />,
  );
  // The kind label shows the backend summary in the UI language; the command block shows the command to approve.
  expect(container.querySelector(".native-approval-kind")).toHaveTextContent("GitHub CLI write");
  expect(container.querySelector(".native-approval-input")).toHaveTextContent("gh pr create");
  expect(
    screen.getByText("Creates or changes records in the remote repository (PRs, issues, comments, releases and so on), visible to others."),
  ).toBeInTheDocument();
});

test("an external MCP write keeps the arguments and flags hidden fields", () => {
  const { container } = render(
    <NativeApprovalPanel
      approvals={approvals([
        {
          id: "mcp1",
          actorId: 1,
          tool: "stories_update",
          summary: "TAPD · stories_update (1 field hidden: token)",
          input: { server: "tapd", tool: "stories_update", arguments: { id: "456", token: "[redacted]" } },
        },
      ])}
    />,
  );
  expect(screen.getByText("External MCP write")).toBeInTheDocument();
  expect(screen.getByText("stories_update")).toBeInTheDocument();
  expect(container.querySelector("pre").textContent).toContain('"token": "[redacted]"');
  expect(screen.getByText("Contains hidden sensitive fields")).toBeInTheDocument();
  expect(
    screen.getByText("Writes to a third-party system through the platform gateway and affects data in that MCP server."),
  ).toBeInTheDocument();
});

test("a command without hidden fields does not claim any", () => {
  render(<NativeApprovalPanel approvals={approvals([gitPush])} />);
  expect(screen.queryByText("Contains hidden sensitive fields")).toBeNull();
});

test("only the card being decided is disabled, so another write can be answered", () => {
  render(
    <NativeApprovalPanel
      approvals={approvals(
        [gitPush, { ...gitPush, id: "a3", input: { command: "git push origin main" }, createdAt: waited(1) }],
        { saving: "a1" },
      )}
    />,
  );
  const cards = [...document.querySelectorAll(".native-approval")];
  expect(cards).toHaveLength(2);
  const [first, second] = cards;
  expect(first.querySelectorAll("button:disabled")).toHaveLength(2);
  expect(second.querySelectorAll("button:disabled")).toHaveLength(0);
});

test("a failed decision is reported with the card still in place", () => {
  render(<NativeApprovalPanel approvals={approvals([gitPush], { error: "Approval failed, try again" })} />);
  expect(screen.getByRole("alert")).toHaveTextContent("Approval failed, try again");
  expect(screen.getByText("git push origin fix")).toBeInTheDocument();
});

test("an expired approval is reported even though its card is gone", () => {
  render(<NativeApprovalPanel approvals={approvals([], { expired: "The turn has ended and the approval expired" })} />);
  expect(screen.getByRole("status")).toHaveTextContent("The turn has ended and the approval expired");
});

test("nothing is rendered while no write waits", () => {
  const { container } = render(<NativeApprovalPanel approvals={approvals([])} />);
  expect(container).toBeEmptyDOMElement();
});

test("the card wording is derived from the summary the server sent", () => {
  expect(approvalKind("git push").kind).toBe("git push");
  // i18n:zh-fixture: the Go backend still sends these labels in Chinese
  expect(approvalKind("GitLab API 写请求")).toEqual({
    kind: "GitLab API write request",
    risk: "Creates or changes records in the remote repository (PRs, issues, comments, releases and so on), visible to others.",
  });
  expect(approvalKind("HTTP 写请求").kind).toBe("HTTP write request"); // i18n:zh-fixture
  expect(approvalKind("推送镜像：app:v1").risk).toMatch(/image repository/); // i18n:zh-fixture
  expect(approvalKind("集群或基础设施变更").risk).toMatch(/cluster/); // i18n:zh-fixture
  // The English labels are accepted as well.
  expect(approvalKind("GitHub CLI write").kind).toBe("GitHub CLI write");
  expect(approvalKind("HTTP write request").kind).toBe("HTTP write request");
  expect(approvalKind("TAPD · stories_update")).toEqual({
    kind: "External MCP write",
    risk: "Writes to a third-party system through the platform gateway and affects data in that MCP server.",
  });
  // An unrecognized summary still gets a clear card and is never hidden.
  expect(approvalKind("")).toEqual({
    kind: "External write",
    risk: "Writes to a system outside this conversation's sandbox.",
  });
});

test("the command block shows the approved payload as the server sent it", () => {
  expect(approvalCommandText({ command: "ls -la" })).toBe("ls -la");
  expect(approvalCommandText({ cmd: ["git", "push"] })).toBe("git push");
  expect(approvalCommandText({ arguments: { a: 1 } })).toBe('{\n  "arguments": {\n    "a": 1\n  }\n}');
  expect(hasHiddenFields("[redacted]")).toBe(true);
  expect(hasHiddenFields("git push")).toBe(false);
});
