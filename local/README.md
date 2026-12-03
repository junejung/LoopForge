# LoopForge Local

> **Deprecated — planned sunset (Local only).** LoopForge Local (`loopforge-cli`) is planned to be sunset and is no longer actively maintained (no new features or releases are planned); the self-hosted **LoopForge platform** is unaffected. Previously published versions of `loopforge-cli` remain available. To work with platform projects and LOOPs, [connect to LoopForge over MCP](https://github.com/Tencent/LoopForge/blob/main/docs/local/usage.md#connect-to-loopforge-with-mcp).

Local workflows for LoopForge, running inside an existing coding assistant (CodeBuddy, Codex, Cursor, Claude Code, Pi, DeepSeek Harness, or Hermes Agent) without the platform server.

Requires **Node.js 20+ and Python 3.8+**, plus a supported coding assistant. This npm package installs Local workflows, not the Docker platform.

Classic workflows configure agent execution permissions and hooks. Review the generated configuration before use; only install into projects you trust and back up existing settings. See the [security policy](https://github.com/Tencent/LoopForge/blob/main/SECURITY.md).

```bash
# Run in the project where you want to install the workflow.
# Replace X.Y.Z with the published version for your setup.
npx -y loopforge-cli@X.Y.Z install claude
npx -y loopforge-cli@X.Y.Z status claude
```

Start with `/start-devflow "<request>"` in Claude Code. Replace `claude` with `codebuddy`, `codex`, or `cursor` when installing for another host; use `skills install pi`, `skills install dsh`, or `skills install hermes` for Portable hosts. DSH uses `/devflow "<request>"` after installing the Skill, and the optional DSH plugin adds `/loopforge` task controls. Hermes loads the project skill after `hermes skills trust .`; its optional native plugin adds the same `/loopforge` controls.

- [Usage guide](https://github.com/Tencent/LoopForge/blob/main/docs/local/usage.md) · <!-- i18n:zh-compat - link text for the Chinese edition of the guide --> [中文](https://github.com/Tencent/LoopForge/blob/main/docs/local/usage.zh-CN.md)
- [Classic / Portable](https://github.com/Tencent/LoopForge/blob/main/docs/local/editions.md)
- [Project](https://github.com/Tencent/LoopForge) · [Contributing](https://github.com/Tencent/LoopForge/blob/main/CONTRIBUTING.md)

Existing package names and commands remain compatible.

Third-party notices are maintained at the repository root. Packaging generates a local notice and includes it with `LICENSE` in npm, Python and release archives. Project policies and release history are shared at the repository root.
