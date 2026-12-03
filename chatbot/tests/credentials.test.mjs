import { test } from "vitest";
import assert from "node:assert/strict";
import {
  CREDENTIAL_GUIDES,
  codeBuddyEnvironment,
  codeBuddyEnvironmentIntent,
  codeBuddyEnvironmentLegacy,
  codeBuddyKeyURL,
  codeBuddyKeyWarning,
  credentialGuide,
  credentialFieldConfigured,
  credentialHint,
} from "../src/credentials.js";

test("CodeBuddy key links follow the selected network environment", () => {
  assert.equal(codeBuddyKeyURL(""), "https://www.codebuddy.ai/profile/keys");
  assert.equal(codeBuddyKeyURL("internal"), "https://copilot.tencent.com/profile/");
  assert.equal(
    codeBuddyKeyURL(" iOA "),
    "https://tencent.sso.copilot.tencent.com/profile/keys",
  );
  assert.equal(codeBuddyKeyURL("typo"), "https://www.codebuddy.ai/profile/keys");
  assert.equal(codeBuddyKeyURL("china"), "https://copilot.tencent.com/profile/");
  // The CLI gets the stored text as-is, so only exact values are recognized.
  assert.equal(codeBuddyEnvironment(" internal ")?.value, "internal");
  for (const raw of ["china", "public", "iOA", "private-net"])
    assert.equal(codeBuddyEnvironment(raw), null, raw);
  assert.equal(codeBuddyEnvironmentIntent("china")?.value, "internal");
  assert.equal(codeBuddyEnvironmentIntent("public")?.value, "");
  assert.equal(codeBuddyEnvironmentIntent(" iOA ")?.value, "ioa");
  assert.equal(codeBuddyEnvironmentIntent("private-net"), null);
  assert.deepEqual(
    ["", "internal", "ioa", "china", "iOA", "private-net"].map(
      codeBuddyEnvironmentLegacy,
    ),
    [false, false, false, true, true, true],
  );
  assert.match(
    credentialGuide("codeBuddyApiKey", { codeBuddyInternetEnvironment: "china" })
      .link,
    /China site/,
  );

  const intl = credentialGuide("codeBuddyApiKey", {});
  assert.equal(intl.url, "https://www.codebuddy.ai/profile/keys");
  const china = credentialGuide("codeBuddyApiKey", {
    codeBuddyInternetEnvironment: "internal",
  });
  assert.equal(china.url, "https://copilot.tencent.com/profile/");
  assert.match(china.link, /China site/);
  assert.deepEqual(china.steps, CREDENTIAL_GUIDES.codeBuddyApiKey.steps);
  assert.equal(credentialGuide("gitToken", {}), CREDENTIAL_GUIDES.gitToken);
  assert.equal(credentialGuide("unknown", {}), null);
});

test("third-party model keys are flagged before CodeBuddy rejects them", () => {
  assert.equal(codeBuddyKeyWarning(""), "");
  assert.equal(codeBuddyKeyWarning("ck_abc"), "");
  assert.match(codeBuddyKeyWarning("sk-abc"), /third-party/);
  assert.match(codeBuddyKeyWarning("abc"), /ck_/);
});

test("credential errors from the platform link to the right setting", () => {
  const cases = [
    ["Platform-shared CodeBuddy supports these models (flash). To use any other model, choose an executor with personal credentials configured", "executors", false],
    ["Configure your personal CodeBuddy API Key first", "codeBuddyApiKey", false],
    [
      "CodeBuddy rejected your API Key (401/403): under \"Personal settings → CodeBuddy API Key\", confirm that your network environment matches the site where you created the Key, and that the Key you entered is a CodeBuddy Key rather than a Key for a third-party model such as DeepSeek or OpenAI",
      "codeBuddyApiKey",
      false,
    ],
    [
      "the run owner has not configured a CodeBuddy API Key: set one in Personal settings first",
      "codeBuddyApiKey",
      true,
    ],
    [
      "the run owner has not configured a Codex API Key: set one in Personal settings first, or switch the runner's auth mode back to local login",
      "codexApiKey",
      true,
    ],
    [
      "the requirement owner has not configured a Claude Code API Key: set one in Personal settings first",
      "claudeCodeApiKey",
      true,
    ],
    [
      "git clone https://github.com/a/b.git: exit status 128 (fatal: could not read Username for 'https://github.com': terminal prompts disabled)",
      "gitToken",
      false,
    ],
    [
      "the run owner has not configured a Git Token, so the repository cannot be fetched: add one in Personal settings. Original error: exit status 128",
      "gitToken",
      true,
    ],
    [
      "git clone https://git.example.com/a/b.git: exit status 128 (fatal: could not read Username for 'https://git.example.com': terminal prompts disabled)",
      "gitToken",
      false,
    ],
    [
      "git clone: exit status 128: remote: HTTP Basic: Access denied\nfatal: Authentication failed for 'https://git.example.com/a/b.git/'",
      "gitToken",
      false,
    ],
    [
      "The configured credential is a Gongfeng private token, which only works for the API and cannot clone or push repositories",
      "gitToken",
      false,
    ],
  ];
  for (const [message, field, owner] of cases) {
    const hint = credentialHint(message);
    assert.equal(hint?.field, field, message);
    assert.equal(hint.owner, owner, message);
  }
});

// i18n:zh-fixture Rows saved before the backend switched to English keep the Chinese wording.
test("legacy Chinese credential errors still link to the right setting", () => {
  const cases = [
    ["平台共享 CodeBuddy 支持以下模型（flash）。使用其他模型时，请选择已配置个人凭据的执行器", "executors", false],
    ["请先在个人配置中配置自己的 CodeBuddy API Key", "codeBuddyApiKey", false], // i18n:zh-fixture
    ["请先配置个人 CodeBuddy API Key", "codeBuddyApiKey", false], // i18n:zh-fixture
    [
      "CodeBuddy 拒绝了你的 API Key（401/403）：请在「个人配置 → CodeBuddy API Key」确认网络环境与创建 Key 的站点一致，且填的是 CodeBuddy 的 Key，而不是 DeepSeek、OpenAI 等第三方模型的 Key", // i18n:zh-fixture
      "codeBuddyApiKey",
      false,
    ],
    ["当前责任人未配置 CodeBuddy API Key：请先在个人配置中配置", "codeBuddyApiKey", true], // i18n:zh-fixture
    [
      "当前责任人未配置 Codex API Key：请先在个人配置中配置，或将执行机器认证方式切回本机登录", // i18n:zh-fixture
      "codexApiKey",
      true,
    ],
    ["需求责任人未配置 Claude Code API Key，请在个人配置中配置", "claudeCodeApiKey", true], // i18n:zh-fixture
    [
      "项目责任人未配置工蜂 Git Token（未指定责任人时用项目 Owner），请让该账号到「个人配置 → 个人凭证」填写", // i18n:zh-fixture
      "gitToken",
      true,
    ],
    ["当前配置的是工蜂「私人令牌」，只能用于 API，不能克隆或推送仓库", "gitToken", false], // i18n:zh-fixture
  ];
  for (const [message, field, owner] of cases) {
    const hint = credentialHint(message);
    assert.equal(hint?.field, field, message);
    assert.equal(hint.owner, owner, message);
  }
  assert.equal(credentialHint("当前责任人未配置个人令牌：请先在个人凭证中配置"), null); // i18n:zh-fixture
  assert.equal(credentialHint("MCP GitHub 需要 GitHub Git Token：请先在个人凭证中配置")?.field, "gitToken"); // i18n:zh-fixture
});

test("unknown credential errors do not point at a hidden credential", () => {
  assert.equal(credentialHint("the run owner has not configured a personal token: set one under Personal credentials first"), null);
});

test("MCP calls missing a GitHub token point at the Git token", () => {
  assert.equal(credentialHint("GitHub MCP requires the responsible user's Git token")?.field, "gitToken");
});

test("the Git token guide opens the GitHub connection settings", () => {
  const hint = credentialHint("git clone: exit status 128: Authentication failed");
  assert.equal(hint.label, "GitHub Git Token");
  assert.equal(CREDENTIAL_GUIDES.gitToken.url, "/#/settings");
});

test("unrelated errors do not suggest personal credentials", () => {
  for (const message of [
    "",
    null,
    "Connection lost, reconnecting",
    "group collaboration is unavailable: the server has not configured AGENTFLOW_PLATFORM_MCP_URL",
    "the cloud execution pool is not configured, so no runner can be assigned to this run",
    "git clone: fatal: unable to access 'https://git.example.com/': Could not resolve host",
    "TAPD sync is not configured",
    "executor reported an error: 401 Unauthorized",
  ])
    assert.equal(credentialHint(message), null, String(message));
});


test("each agent CLI rejection links to its own credential and retry guide", () => {
  for (const [id, label] of Object.entries({cursor: "Cursor CLI", opencode: "OpenCode", agy: "Antigravity", kimi: "Kimi Code", pi: "Pi", dsh: "DeepSeek Harness", zcode: "ZCode"})) {
    const hint = credentialHint(`${label} rejected your API Key (401/403)`);
    assert.equal(hint?.field, `agentCli.${id}`);
    assert.ok(credentialGuide(hint.field).steps[0].includes(label));
    assert.ok(credentialFieldConfigured({agentCliCredentials: {[id]: {apiKeyConfigured: true}}}, hint.field));
  }
  assert.equal(credentialHint("rejected your API Key"), null);
  // i18n:zh-fixture a Chinese rejection from an older run still links to the same credential
  assert.equal(credentialHint("OpenCode 拒绝了你的 API Key（401/403）")?.field, "agentCli.opencode");
  assert.equal(credentialHint("拒绝了你的 API Key"), null);
});
