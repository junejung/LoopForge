import { EXECUTORS, personalEngineConfigured } from "./engines.js";
import { lfT } from "./i18n.js";

// Personal credentials configured under Personal settings → Personal credentials. Field names match
// the inputs there so the parent page can scroll to and focus the right card.
// Keep the rules in sync with credentialHint in web/app/access.js.
const agentCLIFields = EXECUTORS.filter(({ id }) => !["codebuddy", "codex", "claude-code"].includes(id))
  .map(({ id, label }) => [`agentCli.${id}`, id === "cursor" ? "Cursor CLI" : label]);

export const CREDENTIALS = {
  executors: lfT("执行器", "Executors"),
  ...Object.fromEntries(agentCLIFields.map(([field, name]) => [field, `${name} API Key`])),
  codeBuddyApiKey: "CodeBuddy API Key",
  codexApiKey: "Codex API Key",
  claudeCodeApiKey: "Claude Code API Key",
  gitToken: "GitHub Git Token",
  gitSshKey: lfT("Git SSH 密钥", "Git SSH key"),
  gitHttpCredentials: lfT("Git 访问令牌", "Git access token"),
};

export function credentialFieldForEngine(engine) {
  if (engine === "codebuddy") return "codeBuddyApiKey";
  if (engine === "codex") return "codexApiKey";
  if (engine === "claude-code") return "claudeCodeApiKey";
  const field = `agentCli.${engine}`;
  return Object.hasOwn(CREDENTIALS, field) ? field : "executors";
}

// A CodeBuddy key only works on the edition that issued it, and the CLI
// treats an unrecognized environment as the international site. Keep in sync with
// CODEBUDDY_ENVIRONMENTS in web/app/workbench.js and
// domain.NormalizeCodeBuddyInternetEnvironment.
export const CODEBUDDY_ENVIRONMENTS = [
  {
    value: "",
    label: lfT("国际站", "International site"),
    site: "codebuddy.ai",
    keyUrl: "https://www.codebuddy.ai/profile/keys",
  },
  {
    value: "internal",
    label: lfT("国内站", "China site"),
    site: "copilot.tencent.com",
    keyUrl: "https://copilot.tencent.com/profile/",
  },
  {
    value: "ioa",
    label: "iOA",
    site: "tencent.sso.copilot.tencent.com",
    keyUrl: "https://tencent.sso.copilot.tencent.com/profile/keys",
  },
];

const CODEBUDDY_ENVIRONMENT_ALIASES = new Map([
  ["public", ""],
  ["intl", ""],
  ["international", ""],
  ["国际站", ""], // i18n:zh-compat
  ["china", "internal"],
  ["cn", "internal"],
  ["国内站", "internal"], // i18n:zh-compat
]);

// codeBuddyEnvironment returns null for a value the CLI would not recognize.
// The CLI receives the stored text as-is, so only the exact values count.
export function codeBuddyEnvironment(value) {
  const key = String(value || "").trim();
  return CODEBUDDY_ENVIRONMENTS.find((env) => env.value === key) || null;
}

// codeBuddyEnvironmentIntent guesses what an old free-text value meant
// (china → China site) so the fix can be preselected.
export function codeBuddyEnvironmentIntent(value) {
  const key = String(value || "").trim().toLowerCase();
  const normalized = CODEBUDDY_ENVIRONMENT_ALIASES.has(key)
    ? CODEBUDDY_ENVIRONMENT_ALIASES.get(key)
    : key;
  return CODEBUDDY_ENVIRONMENTS.find((env) => env.value === normalized) || null;
}

// codeBuddyEnvironmentLegacy is true for a stored value the CLI does not take
// as written; it connects to the international site until the value is saved again.
export function codeBuddyEnvironmentLegacy(value) {
  const raw = String(value || "").trim();
  return !!raw && !codeBuddyEnvironment(raw);
}

export function codeBuddyKeyURL(value) {
  return (codeBuddyEnvironmentIntent(value) || CODEBUDDY_ENVIRONMENTS[0])
    .keyUrl;
}

// Advisory only: a third-party model key is accepted but CodeBuddy answers it
// with 401.
export function codeBuddyKeyWarning(key) {
  const text = String(key || "").trim();
  if (!text || text.startsWith("ck_")) return "";
  return /^sk-/i.test(text)
    ? lfT("这像是 DeepSeek、OpenAI 等第三方模型的 Key，CodeBuddy 会拒绝；第三方 Key 请在个人配置中改填到 Claude Code 或 Codex 凭证并设置 Base URL", "This looks like a key for a third-party model such as DeepSeek or OpenAI, which CodeBuddy rejects. Enter third-party keys under the Claude Code or Codex credentials in Personal settings and set a Base URL")
    : lfT("CodeBuddy API Key 通常以 ck_ 开头，请确认复制的是 CodeBuddy 的 Key", "CodeBuddy API keys usually start with ck_; make sure you copied a CodeBuddy key");
}

// Where and how to get each credential. Keep in sync with
// assistantCredentialRules in internal/httpapi/assistant_run_view.go.
export const CREDENTIAL_GUIDES = {
  gitSshKey: {
    steps: [
      lfT("把专用公钥添加到代码托管账号，并按需授予仓库写权限", "Add the dedicated public key to your code hosting account and grant write access to the repository as needed"),
      lfT("到「个人配置 → Git SSH 密钥」为该主机添加无口令私钥，同一主机的仓库自动共用；请平台管理员在「平台管理 → Git 主机信任」登记主机公钥", "In Personal settings → Git SSH keys, add a private key without a passphrase for this host; repositories on the same host share it automatically. Ask a platform admin to register the host's public key under Platform admin → Git host trust"),
      lfT("回到这里重试", "Come back here and retry"),
    ],
  },
  gitHttpCredentials: {
    steps: [
      lfT("在代码托管平台创建仓库级、最小权限的个人访问令牌", "On your code hosting platform, create a repository-scoped personal access token with the minimum permissions"),
      lfT("到「个人配置 → Git 访问令牌」为该 HTTPS 主机添加令牌，并开启「提供给工作区」", "In Personal settings → Git access tokens, add the token for this HTTPS host and turn on \"Provide to workspace\""),
      lfT("回到这里重试", "Come back here and retry"),
    ],
  },
  gitToken: {
    url: "/#/settings",
    link: lfT("连接 GitHub", "Connect GitHub"),
    steps: [
      lfT("到「个人配置」点击「连接 GitHub」，复制设备码后前往 GitHub 授权", "In Personal settings, click \"Connect GitHub\", copy the device code, and authorize on GitHub"),
      lfT("添加仓库时点击「选择我的 GitHub 仓库」，选择仓库与主分支", "When adding a repository, click \"Choose from my GitHub repositories\" and pick the repository and its default branch"),
      lfT("管理员尚未配置 GitHub 授权时，也可以手动填写有 Contents 和 Pull requests 读写权限的 PAT", "If an admin has not set up GitHub authorization yet, you can enter a PAT with read and write access to Contents and Pull requests instead"),
      lfT("回到这里点「重试节点」", "Come back here and click \"Retry step\""),
    ],
  },
  codeBuddyApiKey: {
    url: CODEBUDDY_ENVIRONMENTS[0].keyUrl,
    link: lfT("打开 CodeBuddy 创建 Key", "Open CodeBuddy to create a key"),
    steps: [
      lfT("在 CodeBuddy 账号所在站点（国际站、国内站或 iOA）创建 API Key 并复制", "Create an API key on the site your CodeBuddy account belongs to (international site, China site or iOA) and copy it"),
      lfT("到「个人配置 → CodeBuddy API Key」选择同一网络环境，粘贴 Key 并保存；DeepSeek 等第三方模型的 Key 不能用在这里", "In Personal settings → CodeBuddy API Key, choose the same network environment, paste the key and save. Keys for third-party models such as DeepSeek cannot be used here"),
      lfT("回到这里点「重试节点」", "Come back here and click \"Retry step\""),
    ],
  },
  codexApiKey: {
    steps: [
      lfT("到「个人配置 → Codex API Key」填写 Key（及 Base URL）并保存，或把执行机器的认证方式切回本机登录", "In Personal settings → Codex API Key, enter the key (and Base URL) and save, or switch the runner's authentication back to its local login"),
      lfT("回到这里点「重试节点」", "Come back here and click \"Retry step\""),
    ],
  },
  claudeCodeApiKey: {
    steps: [
      lfT("到「个人配置 → Claude Code API Key」填写 Key（及 Base URL）并保存，或把执行机器的认证方式切回本机登录", "In Personal settings → Claude Code API Key, enter the key (and Base URL) and save, or switch the runner's authentication back to its local login"),
      lfT("回到这里点「重试节点」", "Come back here and click \"Retry step\""),
    ],
  },
};

// credentialGuide points the CodeBuddy link at the key page of the edition
// the credential owner has selected.
export function credentialGuide(field, owner) {
  if (field === "executors") return { steps: [lfT("在个人配置中添加要使用的执行器，再重试", "Add the executor you want to use in Personal settings, then retry")] };
  if (field?.startsWith("agentCli.") && Object.hasOwn(CREDENTIALS, field)) {
    return { steps: [lfT(`到「个人配置 → ${CREDENTIALS[field]}」检查凭据，保存后重试`, `Check the credentials under Personal settings → ${CREDENTIALS[field]}, save, then retry`)] };
  }
  const guide = CREDENTIAL_GUIDES[field];
  if (!guide || field !== "codeBuddyApiKey") return guide || null;
  if (owner?.codeBuddyBaseUrl) {
    return { steps: [lfT("在个人配置核对 CodeBuddy 自定义网关的 Base URL、密钥和模型权限", "In Personal settings, check the Base URL, key and model permissions of your custom CodeBuddy gateway"), lfT("使用「测试连接」验证网关，再返回重试", "Use \"Test connection\" to verify the gateway, then come back and retry")] };
  }
  const env =
    codeBuddyEnvironmentIntent(owner?.codeBuddyInternetEnvironment) ||
    CODEBUDDY_ENVIRONMENTS[0];
  return { ...guide, url: env.keyUrl, link: lfT(`打开 CodeBuddy ${env.label}创建 Key`, `Open CodeBuddy ${env.label} to create a key`) };
}

export function credentialFieldConfigured(user, field) {
  if (field === "executors") return EXECUTORS.some(({ id }) => personalEngineConfigured(user, id));
  if (field.startsWith("agentCli.")) return personalEngineConfigured(user, field.slice("agentCli.".length));
  return Boolean(user?.[`${field}Configured`]);
}

const RULES = [
  ["executors", /配置至少一个 CLI 的凭据|选择已配置个人凭据的执行器|choose an executor with personal credentials configured|credentials for at least one CLI/i], // i18n:zh-compat
  ...agentCLIFields.map(([field, name]) => [field, new RegExp(`\\b${name}[^。\\n]{0,20}API Key`, "i")]),
  ["codexApiKey", /Codex[^。\n]{0,64}(?:API Key|\b40[13]\b)|\b40[13]\b[^。\n]{0,64}Codex/i],
  ["claudeCodeApiKey", /Claude Code[^。\n]{0,16}API Key/i],
  [
    "codeBuddyApiKey",
    /CodeBuddy[^。\n]{0,20}(API Key|Key|凭据|credential)/i, // i18n:zh-compat
  ],
  [
    "gitSshKey",
    /Git SSH (?:密钥|私钥|private key|key)/i, // i18n:zh-compat
  ],
  [
    "gitToken",
    /Git Token|工蜂[^。\n]{0,12}令牌|Gongfeng[^.\n]{0,12}token|could not read Username|Authentication failed|HTTP Basic: Access denied|terminal prompts disabled|requested URL returned error: 40[13]/i, // i18n:zh-compat
  ],
];

// credentialHint recognizes errors caused by a missing or rejected personal
// credential. owner is true when the message says the credential belongs to
// the responsible user (LOOP runs use their credentials, not the viewer's).
export function credentialHint(text) {
  const message = String(text || "");
  if (!message) return null;
  for (const [field, rule] of RULES)
    if (rule.test(message))
      return {
        field,
        label: CREDENTIALS[field],
        owner: /责任人|Owner|该账号/i.test(message), // i18n:zh-compat
      };
  return null;
}

export function openCredentialSettings(field, sshRemote, { returnToQuickAccess = false } = {}) {
  const credential = field === "executors" || Object.hasOwn(CREDENTIALS, field) ? field : "";
  const resume = credential === "executors" && returnToQuickAccess;
  if (window.parent !== window) {
    window.parent.postMessage(
      {
        type: "agentflow-chat-open-view", view: "settings", credential,
        ...(credential === "gitSshKey" && sshRemote ? { sshRemote } : {}),
        ...(resume ? { returnToQuickAccess: true } : {}),
      },
      location.origin,
    );
  } else if (resume) {
    const current = new URL(location.href);
    current.searchParams.set("quickAccess", "1");
    history.replaceState(history.state, "", current);
    const settings = new URL("/", location.origin);
    for (const [key, source] of [["projectId", "projectId"], ["chatSession", "session"]]) {
      const value = current.searchParams.get(source);
      if (value) settings.searchParams.set(key, value);
    }
    settings.hash = "/settings/executors/quick-access";
    location.assign(settings);
  } else {
    location.href = credential === "executors" ? "/#/settings/executors" : credential ? `/#/settings/credential/${encodeURIComponent(credential)}` : "/#/settings";
  }
}
