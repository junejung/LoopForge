# LoopForge Knowledge User and Operations Guide

> This guide is based on the LoopForge "My knowledge" connector architecture. It covers connecting, binding, and troubleshooting the four native knowledge sources (Obsidian, Notion, SiYuan, Feishu Wiki), WeKnora, and the generic MCP connector.

---

## 1. Open "My knowledge" and add a connector

1. Sign in to the LoopForge console and click **My knowledge** in the left sidebar (`data-view="knowledge"`).
2. The page shows quick-start cards for the four main native connectors, plus entry points for extended connectors:
   - **Obsidian**: connects to the local Obsidian Local REST API (default `https://127.0.0.1:27124`). Enter the API key to search and read notes read-only (hidden config directories such as `.obsidian` and `.git` are excluded automatically).
   - **Notion**: connects to the databases and pages you have authorized, using a Notion Internal Integration Token (Notion blocks are converted to Markdown automatically).
   - **SiYuan**: connects to the local SiYuan kernel (default `http://127.0.0.1:6806`) and authenticates with the SiYuan `api.token`.
   - **Feishu Wiki**: connects to the wiki spaces and cloud docs authorized to your Feishu self-built enterprise app, using its `App ID` and `App Secret`.
   - **WeKnora / generic MCP**: in the new-connector dropdown, choose `WeKnora` (enter the service URL and `X-API-Key`) or `Custom MCP` (supports Bearer token, custom headers, and OAuth 2.0 authorization).
3. After filling in the fields, click **Test connection** to probe connectivity and list the visible knowledge bases and tools. When everything looks right, click **Save**.

---

## 2. Use knowledge in the AI workspace and in LOOPs

1. **AI workspace (chat)**:
   - Click the **Knowledge** picker in the composer toolbar and select the connectors to enable for the current conversation, along with the source scope (all readable sources with `all`, or an explicit source allowlist with `allowlist`).
   - When you mention a role, LOOP, or requirement with `@`, the personal connectors bound to roles with knowledge enabled and to LOOP nodes are merged in automatically.
   - After the model searches and cites knowledge, the answer shows citation badges such as `[1]` and `[2]`. Click a badge to expand the **References** card at the bottom and jump to the matching evidence excerpt and source link.
2. **LOOP design**:
   - In the LOOP canvas, select an **Agent node** and click **Linked knowledge** in the right-hand panel to choose the connectors and source allowlist to bind. Alternatively, turn on a role's knowledge switch under **Roles**.
   - Run details and the artifact panel show every knowledge call in real time, along with the matched documents and the evidence that artifacts ended up citing.
3. **Usage statistics and audit**:
   - At the bottom of the **My knowledge** page you can see each connector's and each popular document's call count, hit count, and citation count (`citedCount`), plus recent call details.

---

## 3. Key environment variables and verification commands

| Environment variable | Purpose |
|---|---|
| `LOOPFORGE_KNOWLEDGE_SECRET` / `AGENTFLOW_SESSION_SECRET` | Key for AES-GCM encryption of connector credentials, OAuth state signing, and issuing `afkb1.` proxy tokens (required in production) |
| `LOOPFORGE_PUBLIC_BASE_URL` | Public base URL of the platform (used to build a fixed, trusted OAuth callback `redirect_uri`) |
| `AGENTFLOW_PLATFORM_MCP_URL` | Internal or external base URL of the platform, so remote or containerized runners can reach `/runners/knowledge/mcp` |

### Local development and test commands

```bash
# Build and restart the local development containers
./start.sh dev

# Show recent platform container logs
docker compose logs --tail 80 platform
```
