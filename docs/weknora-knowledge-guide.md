# WeKnora Knowledge Connector Setup Guide

This guide explains how to connect an existing WeKnora knowledge base service in LoopForge's **My knowledge** page, and then search and cite its documents read-only in AI chat and LOOPs.

---

## 1. Prepare the knowledge base and API key in WeKnora

1. Sign in to your WeKnora console, create a knowledge base, bind an embedding model, and upload documents (make sure the document status is **Parsed**).
2. In the WeKnora console, create or obtain the **`API Key`** needed for access (used for `X-API-Key` header authentication).

---

## 2. Add a WeKnora connector in LoopForge

1. Sign in to the LoopForge console and open **My knowledge** in the left sidebar.
2. Click **New connector** and choose **`WeKnora`** in the type dropdown.
3. Fill in the connection settings:
   - **Name**: for example, `Engineering team WeKnora`
   - **Endpoint**: the WeKnora service address that the LoopForge server can reach (for example, `https://weknora.example.com` or an internal service address)
   - **API Key**: paste the WeKnora `X-API-Key`
4. Click **Test connection**. Once the probe succeeds and lists the visible knowledge bases, you can limit the allowed knowledge bases to an allowlist (`sourceScope`) and the read-only tools (`list_knowledge_bases`, `search_knowledge`, `list_documents`, `read_document`) as needed.
5. Click **Save** to finish adding it.

---

## 3. Bind and use it in chat and LOOPs

1. **AI workspace chat**: click the **Knowledge** button below the chat input, tick the WeKnora connector you just created (you can choose all knowledge bases or only specific ones), and after you send a question, the model searches automatically and generates an answer with `[1]` citation badges.
2. **LOOP nodes**: in the LOOP designer, select the target **Agent node** and click **Linked knowledge** to bind this WeKnora connector; when the LOOP runs, the node searches WeKnora documents securely through the platform's read-only MCP proxy and records citation statistics.
