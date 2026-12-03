import { afterEach, test } from "vitest";
import assert from "node:assert/strict";
import { runProblems } from "../src/runs.js";
import { CREDENTIAL_GUIDES, credentialHint } from "../src/credentials.js";
import { setLang } from "../src/i18n.js";

afterEach(() => setLang("en"));

const run = (status, nodes) => ({
  id: "run-1",
  status,
  workflowSnapshot: {
    name: "Backend delivery LOOP",
    nodes: [
      { id: "design", name: "Design", type: "agent" },
      { id: "mr", name: "Submit MR", type: "agent" },
      { id: "approve", name: "Release approval", type: "approval" },
    ],
  },
  nodes,
});

test("failed and waiting nodes surface with the reason in workflow order", () => {
  const problems = runProblems(
    run("failed", {
      approve: { status: "waiting_approval", attempt: 1 },
      mr: {
        status: "waiting_approval",
        attempt: 1,
        error: "agent requested human confirmation: push rejected",
        gateResult: {
          reason: "The run account has no write access",
          actionRequired: "Add as Developer",
        },
      },
      design: {
        status: "failed",
        attempt: 2,
        reworkCount: 0,
        error:
          "repository checkout: git clone https://git.example.com/a/b.git: exit status 128 (fatal: could not read Username for 'https://git.example.com': terminal prompts disabled)",
      },
    }),
  );
  assert.deepEqual(
    problems.map((p) => [p.nodeName, p.kind]),
    [
      ["Design", "failed"],
      ["Submit MR", "waiting_approval"],
      ["Release approval", "waiting_approval"],
    ],
  );
  assert.deepEqual(
    problems.map((p) => p.gate),
    [undefined, "agent", "approval"],
  );
  assert.equal(
    problems[1].reason,
    "The run account has no write access; action required: Add as Developer",
  );
  assert.equal(
    problems[2].reason,
    'LOOP "Backend delivery LOOP" has an approval gate at this step: an authorized member needs to approve, then the run ends.',
  );
  assert.deepEqual(problems[0].expected, {
    status: "failed",
    attempt: 2,
    reworkCount: 0,
  });
  const hint = credentialHint(problems[0].reason);
  assert.equal(hint?.field, "gitToken");
  assert.match(
    CREDENTIAL_GUIDES.gitToken.steps.join(""),
    /Contents and Pull requests/,
  );
});

test("finished runs and healthy nodes raise nothing", () => {
  assert.deepEqual(
    runProblems(run("canceled", { design: { status: "failed" } })),
    [],
  );
  assert.deepEqual(
    runProblems(run("running", { design: { status: "running" } })),
    [],
  );
  assert.deepEqual(runProblems(null), []);
});

test("engine credential messages map to the owner's setting", () => {
  for (const [text, field] of [
    [
      "the run owner has not configured a Git Token, so the repository cannot be fetched: set one in Personal settings. Original error: exit status 128",
      "gitToken",
    ],
    [
      "the run owner has not configured a CodeBuddy API Key: set one in Personal settings first",
      "codeBuddyApiKey",
    ],
    // i18n:zh-fixture: runs stored before the backend moved to English carry Chinese messages
    [
      "运行责任人未配置 Git Token，无法拉取仓库。请责任人到「个人配置 → GitHub Git Token」配置",
      "gitToken",
    ],
    [
      // i18n:zh-fixture
      "当前责任人未配置 CodeBuddy API Key：请先在个人配置中配置",
      "codeBuddyApiKey",
    ],
  ]) {
    const hint = credentialHint(text);
    assert.equal(hint?.field, field, text);
    assert.equal(hint.owner, true, text);
    assert.ok(CREDENTIAL_GUIDES[field].url, field);
  }
});

const approvalRun = () => ({
  workflowSnapshot: {
    name: "Backend delivery LOOP",
    nodes: [
      { id: "impl", name: "Implement" },
      { id: "test", name: "Test" },
      {
        id: "gate",
        name: "Release approval",
        type: "approval",
        rejectTo: "impl",
        taskPrompt: "Check the test report and the MR change scope",
      },
      { id: "release", name: "Release" },
    ],
    edges: [
      { source: "impl", target: "gate" },
      { source: "test", target: "gate" },
      { source: "gate", target: "release" },
    ],
  },
  nodes: { impl: { status: "succeeded" }, test: { status: "succeeded" } },
});

test("approval reason names completed upstream, downstream, rework and instructions", async () => {
  const { approvalWaitReason } = await import("../src/runs.js");
  const run = approvalRun();
  // Same expectation as TestApprovalWaitReason in internal/domain.
  const reason =
    'LOOP "Backend delivery LOOP" has an approval gate at this step: "Implement", "Test" completed, and an authorized member needs to review the results and approve, then the run continues with "Release"; if rejected, it goes back to "Implement" for rework. Approval instructions: Check the test report and the MR change scope';
  assert.equal(approvalWaitReason(run, "gate"), reason);
  run.nodes.impl.status = "skipped";
  assert.equal(
    approvalWaitReason(run, "gate"),
    reason.replace('"Implement", ', ""),
  );
});

test("approval reason reads in Chinese when the Chinese UI is selected", async () => {
  const { approvalWaitReason } = await import("../src/runs.js");
  setLang("zh");
  // i18n:zh-fixture: Chinese-mode wording of the approval gate reason
  const reason =
    "LOOP「Backend delivery LOOP」在这一步设置了人工门禁：「Implement」、「Test」已完成，需要有权限的成员检查结果后确认，确认后继续「Release」；不通过可打回到「Implement」重做。确认要求：Check the test report and the MR change scope";
  assert.equal(approvalWaitReason(approvalRun(), "gate"), reason);
});
