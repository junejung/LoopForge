import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createInstallation, downloadZip, fetchMetadata, fetchResources, previewSchema, type AgentClient, type Installation } from "./api";
import { ProductCard } from "./components/ProductCard";
import { ResourcePanel } from "./components/ResourcePanel";
import { SchemaInspector } from "./components/SchemaInspector";
import { resolveRegions } from "./regions";
import { uniqueAlias } from "./slug";
import type {
  BoundResources,
  Metadata,
  Preview,
  ResourceCatalog,
  ResourceItem,
  Selection,
} from "./types";

const emptyResources = (): BoundResources => ({
  redis: [],
  cdb: [],
  tdsqlc: [],
  tke: [],
  cls: [],
  cos: [],
});

const emptyCatalog = (): ResourceCatalog => ({
  redis: [],
  cdb: [],
  tdsqlc: [],
  tke: [],
  cls: [],
  cos: [],
  errors: {},
});

const PRODUCT_ORDER = ["redis", "cdb", "tdsqlc", "tke", "cls", "cos"] as const;

const PRODUCT_STEP: Record<string, { title: string; short: string }> = {
  redis: { title: "Bind Redis", short: "Redis" },
  cdb: { title: "Bind CDB", short: "CDB" },
  tdsqlc: { title: "Bind TDSQL-C", short: "TDSQL-C" },
  tke: { title: "Bind TKE", short: "TKE" },
  cls: { title: "Bind CLS", short: "CLS" },
  cos: { title: "Bind COS", short: "COS" },
};

type WizardStep = { id: string; title: string; short: string; product?: string };

function buildSteps(selected: string[]): WizardStep[] {
  const resourceSteps = PRODUCT_ORDER.filter((id) => selected.includes(id)).map((id) => ({
    id: `res-${id}`,
    product: id,
    ...PRODUCT_STEP[id],
  }));
  return [
    { id: "welcome", title: "Get started", short: "Guide" },
    { id: "project", title: "Project settings", short: "Project" },
    { id: "products", title: "Select products", short: "Products" },
    ...resourceSteps,
    { id: "schema", title: "MCP Schema", short: "Preview" },
    { id: "install", title: "Install and deploy", short: "Install" },
  ];
}

export function App() {
  const [step, setStep] = useState(0);
  const [meta, setMeta] = useState<Metadata | null>(null);
  const [name, setName] = useState("demo");
  const [description, setDescription] = useState("Tencent Cloud ops MCP");
  const [target, setTarget] = useState("prod");
  const [secretId, setSecretId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [projectId, setProjectId] = useState("");
  const [products, setProducts] = useState<string[]>([]);
  const [disabled, setDisabled] = useState<string[]>([]);
  const [resources, setResources] = useState<BoundResources>(emptyResources);
  const [catalog, setCatalog] = useState<ResourceCatalog>(emptyCatalog);
  const [productRegions, setProductRegions] = useState<Record<string, string>>({});
  const [pulledRegions, setPulledRegions] = useState<Record<string, string[]>>({});
  const [loadingProduct, setLoadingProduct] = useState<string | null>(null);
  const [productErrors, setProductErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mode, setMode] = useState<"grouped" | "flat">("grouped");
  const [genError, setGenError] = useState("");
  const [generating, setGenerating] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [installation, setInstallation] = useState<Installation | null>(null);
  const [agentClient, setAgentClient] = useState<AgentClient>("codebuddy");
  const [copiedInstall, setCopiedInstall] = useState(false);
  const [installCopyError, setInstallCopyError] = useState("");
  const [copied, setCopied] = useState(false);
  const [copiedDocker, setCopiedDocker] = useState(false);
  const [copiedHttp, setCopiedHttp] = useState(false);
  const [authToken] = useState(() => newAuthToken());

  const region = useMemo(() => fallbackRegion(resources, productRegions), [resources, productRegions]);

  const selection: Selection = useMemo(
    () => ({
      project: { name, description, target, region },
      products,
      disabled_tools: disabled,
      resources,
    }),
    [name, description, target, region, products, disabled, resources],
  );
  const latestSelection = useRef(selection);
  latestSelection.current = selection;

  useEffect(() => {
    fetchMetadata().then(setMeta).catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    setInstallation(null);
    setDownloaded(false);
    setCopiedInstall(false);
  }, [selection]);

  useEffect(() => {
    const handle = setTimeout(() => {
      previewSchema(selection).then(setPreview).catch(() => setPreview(null));
    }, 200);
    return () => clearTimeout(handle);
  }, [selection]);

  function toggleProduct(id: string) {
    setProducts((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  function toggleTool(toolName: string) {
    setDisabled((prev) => (prev.includes(toolName) ? prev.filter((x) => x !== toolName) : [...prev, toolName]));
  }

  function setProductRegion(product: string, rid: string) {
    setProductRegions((prev) => ({ ...prev, [product]: rid }));
  }

  async function onFetchProduct(product: string, fetchRegion: string) {
    if (!fetchRegion) {
      setProductErrors((prev) => ({ ...prev, [product]: "Select a region before fetching." }));
      return;
    }
    setProductErrors((prev) => ({ ...prev, [product]: "" }));
    setLoadingProduct(product);
    try {
      const pid = projectId.trim() ? Number(projectId) : null;
      const data = await fetchResources({
        secretId,
        secretKey,
        region: fetchRegion,
        projectId: Number.isFinite(pid as number) ? pid : null,
        products: [product],
      });
      setCatalog((prev) => mergeCatalog(prev, data, product, fetchRegion));
      setPulledRegions((prev) => {
        const cur = prev[product] || [];
        return { ...prev, [product]: cur.includes(fetchRegion) ? cur : [...cur, fetchRegion] };
      });
      if (data.errors[product]) {
        setProductErrors((prev) => ({ ...prev, [product]: `${fetchRegion}: ${data.errors[product]}` }));
      }
    } catch (e) {
      setProductErrors((prev) => ({ ...prev, [product]: `${fetchRegion}: ${e}` }));
    } finally {
      setLoadingProduct(null);
    }
  }

  function onAddSimple(
    kind: "redis" | "cdb" | "tke" | "cos",
    items: { id: string; name: string; region: string; extra?: Record<string, unknown> }[],
  ) {
    setResources((prev) => {
      const used = aliasesOf(prev);
      const list = [...prev[kind]];
      for (const item of items) {
        if (list.some((x) => x.id === item.id)) continue;
        const next: ResourceItem = {
          id: item.id,
          alias: uniqueAlias(item.name || item.id, used),
          name: item.name,
          region: item.region,
          extra: item.extra,
        };
        list.push(next);
      }
      return { ...prev, [kind]: list };
    });
  }

  function onRemoveSimple(kind: "redis" | "cdb" | "tke" | "cos", id: string) {
    setResources((prev) => ({ ...prev, [kind]: prev[kind].filter((x) => x.id !== id) }));
  }

  function onAddTdsqlc(items: { clusterId: string; instanceId: string; name: string; region: string }[]) {
    setResources((prev) => {
      const used = aliasesOf(prev);
      const list = [...prev.tdsqlc];
      for (const item of items) {
        if (list.some((x) => x.clusterId === item.clusterId)) continue;
        list.push({
          clusterId: item.clusterId,
          instanceId: item.instanceId,
          alias: uniqueAlias(item.name || item.clusterId, used),
          name: item.name,
          region: item.region,
        });
      }
      return { ...prev, tdsqlc: list };
    });
  }

  function onRemoveTdsqlc(clusterId: string) {
    setResources((prev) => ({ ...prev, tdsqlc: prev.tdsqlc.filter((x) => x.clusterId !== clusterId) }));
  }

  function onAddTopics(
    items: { logsetId: string; logsetName: string; topicId: string; topicName: string; region: string }[],
  ) {
    setResources((prev) => {
      const used = aliasesOf(prev);
      const cls = prev.cls.map((ls) => ({ ...ls, topics: [...ls.topics] }));
      for (const item of items) {
        let logset = cls.find((x) => x.logsetId === item.logsetId);
        if (!logset) {
          logset = { logsetId: item.logsetId, logsetName: item.logsetName, region: item.region, topics: [] };
          cls.push(logset);
        }
        if (logset.topics.some((t) => t.id === item.topicId)) continue;
        logset.topics.push({
          id: item.topicId,
          alias: uniqueAlias(item.topicName || item.topicId, used),
          name: item.topicName,
        });
      }
      return { ...prev, cls };
    });
  }

  function onRemoveTopic(logsetId: string, topicId: string) {
    setResources((prev) => ({
      ...prev,
      cls: prev.cls
        .map((ls) =>
          ls.logsetId === logsetId ? { ...ls, topics: ls.topics.filter((t) => t.id !== topicId) } : ls,
        )
        .filter((ls) => ls.topics.length > 0),
    }));
  }

  function onAlias(kind: string, id: string, alias: string, logsetId?: string) {
    setResources((prev) => {
      if (kind === "redis" || kind === "cdb" || kind === "tke" || kind === "cos") {
        return { ...prev, [kind]: prev[kind].map((r) => (r.id === id ? { ...r, alias } : r)) };
      }
      if (kind === "tdsqlc") {
        return { ...prev, tdsqlc: prev.tdsqlc.map((r) => (r.clusterId === id ? { ...r, alias } : r)) };
      }
      return {
        ...prev,
        cls: prev.cls.map((ls) =>
          ls.logsetId === logsetId
            ? { ...ls, topics: ls.topics.map((t) => (t.id === id ? { ...t, alias } : t)) }
            : ls,
        ),
      };
    });
  }

  async function onGenerate(advance: boolean) {
    setGenError("");
    setDownloaded(false);
    setCopied(false);
    setGenerating(true);
    try {
      const result = await createInstallation(selection);
      if (latestSelection.current !== selection) {
        setGenError("The selection changed; generate the install command again.");
        return;
      }
      setInstallation(result);
      setCopiedInstall(false);
      setDownloaded(true);
      if (advance) setStep((currentStep) => currentStep + 1);
    } catch (e) {
      setGenError(String(e));
    } finally {
      setGenerating(false);
    }
  }

  const counts = preview?.counts;
  const installCommand = installation
    ? `curl -fsSL '${new URL(installation.paths[agentClient], window.location.origin).href.replace(/'/g, "%27")}' | bash`
    : "";

  async function copyInstallCommand() {
    setInstallCopyError("");
    try {
      await copyText(installCommand);
      setCopiedInstall(true);
    } catch {
      setInstallCopyError("Copy failed; select the command below and copy it manually.");
    }
  }

  async function downloadProject() {
    setGenError("");
    try {
      await downloadZip(selection);
    } catch (e) {
      setGenError(String(e));
    }
  }
  const slug = projectSlug(name);
  const mcpConfigPreview = mcpSnippet(slug, "Enter SecretId", "Enter SecretKey");
  const mcpConfigCopy = mcpSnippet(slug, secretId.trim() || "Enter SecretId", secretKey.trim() || "Enter SecretKey");
  const dockerCommandsPreview = dockerRunSnippet(slug);
  const dockerCommandsCopy = dockerRunSnippet(slug, {
    secretId: secretId.trim(),
    secretKey: secretKey.trim(),
    authToken,
  });
  const httpMcpPreview = httpMcpSnippet(slug, "Enter TCMCP_AUTH_TOKEN");
  const httpMcpCopy = httpMcpSnippet(slug, authToken);

  async function copyMcpConfig() {
    try {
      await copyText(mcpConfigCopy);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  async function copyDockerCommands() {
    try {
      await copyText(`${dockerCommandsCopy}\n\n${httpMcpCopy}`);
      setCopiedDocker(true);
    } catch {
      setCopiedDocker(false);
    }
  }

  async function copyHttpMcp() {
    try {
      await copyText(httpMcpCopy);
      setCopiedHttp(true);
    } catch {
      setCopiedHttp(false);
    }
  }

  const productToolCount = (id: string) =>
    (preview?.grouped[id] ?? []).filter((t) => t.ready && t.enabled).length;

  const steps = useMemo(() => buildSteps(products), [products]);
  const current = steps[Math.min(step, steps.length - 1)] ?? steps[0];
  const resourceProduct = current.product;
  const schemaIndex = steps.findIndex((s) => s.id === "schema");
  const canNext =
    current.id === "welcome"
      ? true
      : current.id === "project"
        ? Boolean(name.trim() && target.trim())
        : current.id === "products"
          ? products.length > 0
          : true;

  useEffect(() => {
    if (step >= steps.length) {
      setStep(steps.length - 1);
      return;
    }
    if (current.id.startsWith("res-") && current.product && !products.includes(current.product)) {
      const idx = steps.findIndex((s) => s.id === "products");
      setStep(idx >= 0 ? idx : 0);
    }
  }, [current.id, current.product, products, step, steps]);

  function next() {
    if (!canNext) return;
    setStep((s) => Math.min(s + 1, steps.length - 1));
  }
  function back() {
    setStep((s) => Math.max(s - 1, 0));
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>
            <span />
          </span>
          <div>
            <h1>Tencent Cloud MCP Initializr</h1>
            <span>Setup wizard · generate an MCP project from products and resources</span>
          </div>
        </div>
        <div className="status">
          <span className="stat">
            <em>{counts?.products ?? products.length}</em> products
          </span>
          <span className="stat">
            <em>{counts?.resources ?? 0}</em> resources
          </span>
          <span className={`stat${preview?.warn ? " warn" : ""}`}>
            <em>{counts?.tools ?? 0}</em>
            {preview ? `/${preview.tools.length + preview.skipped.length}` : ""} tools
          </span>
        </div>
      </header>

      <ol className="stepper" aria-label="Setup steps">
        {steps.map((s, i) => (
          <li key={s.id} className={i === step ? "on" : i < step ? "done" : ""}>
            <button
              type="button"
              onClick={() => (i <= step || (downloaded && s.id === "install")) && setStep(i)}
              disabled={i > step && !(downloaded && s.id === "install")}
            >
              <span className="num">{i < step ? "✓" : i + 1}</span>
              <span className="lab">{s.short}</span>
            </button>
          </li>
        ))}
      </ol>

      {preview?.warn && step >= schemaIndex ? <div className="warn-banner">{preview.warnMessage}</div> : null}

      <main className="wizard">
        <div className={`sheet${["schema", "install"].includes(current.id) || current.id.startsWith("res-") ? " wide" : ""}`}>
          {error ? <div className="err">{error}</div> : null}
          {current.id === "welcome" ? (
            <section className="intro">
              <p className="eyebrow">Setup wizard</p>
              <h2>Generate a lean operations MCP, one product at a time</h2>
              <p className="lead">
                Only the products and cloud resources you select go into the project. Resource IDs live in the config and the model only sees aliases, so too many tools cannot make it hallucinate.
              </p>
              <ul className="guide">
                <li>
                  <strong>1. Project settings</strong>
                  <span>Name and target alias</span>
                </li>
                <li>
                  <strong>2. Select products</strong>
                  <span>Choose from Redis / CDB / TDSQL-C / TKE / CLS</span>
                </li>
                <li>
                  <strong>3. Bind cloud resources</strong>
                  <span>One step per product: fetch, then click a resource to bind it</span>
                </li>
                <li>
                  <strong>4. MCP Schema</strong>
                  <span>Preview the tools and generate a one-line install command</span>
                </li>
              </ul>
            </section>
          ) : null}

          {current.id === "project" ? (
            <section>
              <h2>Project settings</h2>
              <p className="hint">These details appear in the README and mcp.json of the generated project.</p>
              <div className="grid-2">
                <Field label="Project name">
                  <input value={name} onChange={(e) => setName(e.target.value)} />
                </Field>
                <Field label="Target alias (target)">
                  <input className="mono" value={target} onChange={(e) => setTarget(e.target.value)} />
                </Field>
              </div>
              <Field label="Description">
                <input value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
              <div className="callout">
                Enter your cloud API key here. It is only used to fetch resources for this request and is <strong>never written into the zip or to disk</strong>.
              </div>
              <div className="grid-2">
                <Field label="SecretId">
                  <input value={secretId} onChange={(e) => setSecretId(e.target.value)} autoComplete="off" spellCheck={false} />
                </Field>
                <Field label="SecretKey">
                  <input type="password" value={secretKey} onChange={(e) => setSecretKey(e.target.value)} autoComplete="off" />
                </Field>
              </div>
              <Field label="Cloud ProjectId (optional filter)">
                <input value={projectId} onChange={(e) => setProjectId(e.target.value)} placeholder="Leave empty for no filter" />
              </Field>
            </section>
          ) : null}

          {current.id === "products" ? (
            <section>
              <h2>Select products</h2>
              <p className="hint">Select only the products this MCP really needs; the fewer there are, the less likely the model is to pick the wrong tool. Tools are written into the zip only after you bind resources in the next step, so seeing "not bound yet" now is normal.</p>
              <div className="product-grid">
                {(meta?.products ?? []).map((p) => (
                  <ProductCard
                    key={p.id}
                    product={p}
                    on={products.includes(p.id)}
                    toolCount={productToolCount(p.id)}
                    onToggle={() => toggleProduct(p.id)}
                  />
                ))}
              </div>
              {!products.length ? <p className="field-err">Select at least one product to continue.</p> : null}
            </section>
          ) : null}

          {resourceProduct ? (
            <section>
              <h2>{current.title}</h2>
              <p className="hint">Pick a region and fetch, then click a resource on the left to bind it. Switch regions to fetch and bind more. The right side lists everything already bound.</p>
              {!secretId || !secretKey ? (
                <div className="callout">SecretId / SecretKey are missing. Go back to "Project settings" and enter them, otherwise nothing can be fetched.</div>
              ) : null}
              <ResourcePanel
                products={[resourceProduct]}
                productMeta={meta?.products ?? []}
                regions={resolveRegions(meta?.regions)}
                productRegions={productRegions}
                pulledRegions={pulledRegions}
                catalog={catalog}
                bound={resources}
                loadingProduct={loadingProduct}
                productErrors={productErrors}
                onRegion={setProductRegion}
                onFetchProduct={onFetchProduct}
                onAddSimple={onAddSimple}
                onRemoveSimple={onRemoveSimple}
                onAddTdsqlc={onAddTdsqlc}
                onRemoveTdsqlc={onRemoveTdsqlc}
                onAddTopics={onAddTopics}
                onRemoveTopic={onRemoveTopic}
                onAlias={onAlias}
              />
            </section>
          ) : null}

          {current.id === "schema" ? (
            <section>
              <h2>MCP Schema</h2>
              <p className="hint">This is the tools/list the model will see after generation. Turn off tools you do not need; the enums come from the aliases you bound.</p>
              <SchemaInspector preview={preview} mode={mode} onMode={setMode} onToggleTool={toggleTool} />
            </section>
          ) : null}

          {current.id === "install" && downloaded ? (
            <section>
              <p className="eyebrow">Generated</p>
              <h2>Install and deploy</h2>
              <p className="hint">Choose your client and run the copied command in a terminal to download the project, install dependencies, and configure MCP automatically.</p>

              {installation ? (
                <div className="download-help one-click-install">
                  <div className="download-help-head">
                    <div>
                      <strong>One-line install on this machine</strong>
                      <p>Supports macOS / Linux and requires Python 3.11+. Other MCP servers are kept, and a config snapshot and a one-step rollback script are generated.</p>
                    </div>
                    <button className="btn primary" type="button" onClick={copyInstallCommand}>
                      {copiedInstall ? "Copied" : "Copy install command"}
                    </button>
                  </div>
                  <Field label="Agent client">
                    <select value={agentClient} onChange={(e) => { setAgentClient(e.target.value as AgentClient); setCopiedInstall(false); }}>
                      <option value="cursor">Cursor</option>
                      <option value="codebuddy">CodeBuddy</option>
                      <option value="codex">Codex</option>
                      <option value="workbuddy">WorkBuddy</option>
                    </select>
                  </Field>
                  <pre>{installCommand}</pre>
                  {installCopyError ? <p className="field-err">{installCopyError}</p> : null}
                  <p>The installer asks for SecretId / SecretKey in the terminal; typed and pasted input is shown as entered. Keys are saved only in the local client config. After installing, refresh MCP or restart the client.</p>
                  <p>Install ID: <code>{installation.id}</code> · valid until {new Date(installation.expiresAt * 1000).toLocaleString()}. The link contains the selected resources; share it only with people you trust.</p>
                  <button className="btn" type="button" onClick={downloadProject}>Download ZIP (manual install / Docker)</button>
                </div>
              ) : null}

              <details>
                <summary>Manual install and Docker deployment</summary>
              <div className="install-grid">
                <div className="download-help">
                  <div className="download-help-head">
                    <div>
                      <strong>Option 1: Connect Cursor</strong>
                      <p>The launcher checks for Python 3.11+ and, on first connection, creates the environment and installs dependencies. Copying includes the keys you just entered.</p>
                    </div>
                    <button className="btn" type="button" onClick={copyMcpConfig}>
                      {copied ? "Copied" : "Copy config"}
                    </button>
                  </div>
                  <ol>
                    <li>Unzip the archive and change the path below to the absolute path of the unzipped directory.</li>
                    <li>Add the config to <code>~/.cursor/mcp.json</code> or the project <code>.cursor/mcp.json</code>.</li>
                    <li>After pasting, set the path to the real directory and refresh MCP. The keys are already in the copied text, so there is nothing more to fill in.</li>
                  </ol>
                  <pre>{mcpConfigPreview}</pre>
                </div>

                <div className="deploy-help">
                  <div className="download-help-head">
                    <div>
                      <strong>Option 2: Docker Server</strong>
                      <p>
                        HTTP requires Bearer authentication. The container will not start without <code>TCMCP_AUTH_TOKEN</code>.
                        The token below was generated for this run; the copied command includes the keys and the token.
                      </p>
                    </div>
                    <button className="btn" type="button" onClick={copyDockerCommands}>
                      {copiedDocker ? "Copied" : "Copy start command"}
                    </button>
                  </div>
                  <ol>
                    <li>Unzip, then build the image in the project directory.</li>
                    <li>Inject the cloud API keys and <code>TCMCP_AUTH_TOKEN</code> through environment variables.</li>
                    <li>Connect Cursor to <code>http://127.0.0.1:8099/mcp</code> with the HTTP config below.</li>
                  </ol>
                  <pre>{dockerCommandsPreview}</pre>
                  <div className="download-help-head" style={{ marginTop: 12 }}>
                    <p>Connect Cursor to Docker over HTTP (auth header)</p>
                    <button className="btn" type="button" onClick={copyHttpMcp}>
                      {copiedHttp ? "Copied" : "Copy HTTP config"}
                    </button>
                  </div>
                  <pre>{httpMcpPreview}</pre>
                  <p>
                    <code>/healthz</code> does not require auth; <code>/mcp</code> requires
                    <code> Authorization: Bearer &lt;token&gt;</code>。
                    In production, put it behind a TLS gateway and rotate the token.
                  </p>
                </div>
              </div>
              <p className="secret-note">Inject keys only through environment variables; never write them into config.yaml or the Dockerfile, or commit them to Git.</p>
              </details>
            </section>
          ) : null}

          <footer className="wizard-foot">
            <button className="btn" type="button" onClick={back} disabled={step === 0}>
              Back
            </button>
            <div className="foot-right">
              {current.id === "schema" ? (
                <>
                  <span className="ready-count">Tools to install on the client: {preview?.registered.length ?? 0}</span>
                  <button
                    className="btn primary"
                    type="button"
                    disabled={!products.length || generating}
                    onClick={() => onGenerate(true)}
                  >
                    {generating ? "Generating..." : "Generate install command"}
                  </button>
                </>
              ) : current.id === "install" ? (
                <button className="btn primary" type="button" disabled={generating} onClick={() => onGenerate(false)}>
                  {generating ? "Generating..." : "Regenerate install command"}
                </button>
              ) : (
                <button className="btn primary" type="button" disabled={!canNext} onClick={next}>
                  {current.id === "welcome" ? "Start setup" : "Next"}
                </button>
              )}
              {genError ? <div className="err">{genError}</div> : null}
            </div>
          </footer>
        </div>
      </main>
    </div>
  );
}

function mergeCatalog(
  prev: ResourceCatalog,
  incoming: ResourceCatalog,
  product: string,
  region: string,
): ResourceCatalog {
  const next: ResourceCatalog = { ...prev, errors: { ...prev.errors, ...incoming.errors } };
  if (product === "cls") {
    const keep = prev.cls.filter((ls) => (ls.region || "") !== region);
    next.cls = [...keep, ...incoming.cls.map((ls) => ({ ...ls, region: ls.region || region }))];
    return next;
  }
  const key = product as "redis" | "cdb" | "tdsqlc" | "tke" | "cos";
  const keep = (prev[key] ?? []).filter((item) => (item.region || "") !== region);
  next[key] = [...keep, ...(incoming[key] ?? []).map((item) => ({ ...item, region: item.region || region }))];
  return next;
}

function fallbackRegion(res: BoundResources, productRegions: Record<string, string>): string {
  for (const list of [res.redis, res.cdb, res.tke, res.cos]) {
    for (const item of list) if (item.region) return item.region;
  }
  for (const item of res.tdsqlc) if (item.region) return item.region;
  for (const ls of res.cls) if (ls.region) return ls.region;
  for (const id of Object.values(productRegions)) {
    if (id) return id;
  }
  return "ap-guangzhou";
}

function aliasesOf(res: BoundResources): Set<string> {
  const used = new Set<string>();
  for (const r of res.redis) used.add(r.alias);
  for (const r of res.cdb) used.add(r.alias);
  for (const r of res.tdsqlc) used.add(r.alias);
  for (const r of res.tke) used.add(r.alias);
  for (const r of res.cos) used.add(r.alias);
  for (const ls of res.cls) for (const t of ls.topics) used.add(t.alias);
  return used;
}

function projectSlug(value: string): string {
  return value.trim().replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^[-._]+|[-._]+$/g, "") || "tcmcp-project";
}

function mcpSnippet(slug: string, secretId: string, secretKey: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [slug]: {
          command: "/bin/bash",
          args: [`/absolute/path/to/${slug}/run.sh`],
          env: {
            TENCENT_SECRET_ID: secretId,
            TENCENT_SECRET_KEY: secretKey,
          },
        },
      },
    },
    null,
    2,
  );
}

function httpMcpSnippet(slug: string, token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        [`${slug}-http`]: {
          url: "http://127.0.0.1:8099/mcp",
          headers: { Authorization: `Bearer ${token}` },
        },
      },
    },
    null,
    2,
  );
}

function dockerRunSnippet(
  slug: string,
  filled?: { secretId: string; secretKey: string; authToken: string },
): string {
  const sid = filled?.secretId ? `'${filled.secretId}'` : "";
  const skey = filled?.secretKey ? `'${filled.secretKey}'` : "";
  const token = filled?.authToken ? `'${filled.authToken}'` : "";
  const env = filled
    ? `-e TENCENT_SECRET_ID=${sid} \\
  -e TENCENT_SECRET_KEY=${skey} \\
  -e TCMCP_AUTH_TOKEN=${token} \\`
    : `-e TENCENT_SECRET_ID \\
  -e TENCENT_SECRET_KEY \\
  -e TCMCP_AUTH_TOKEN \\`;
  return `cd /absolute/path/to/${slug}
docker build -t ${slug} .
docker run --rm -p 127.0.0.1:8099:8099 \\
  ${env}
  ${slug}`;
}

async function copyText(text: string): Promise<void> {
  if (navigator.clipboard?.writeText && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }

  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const copied = document.execCommand("copy");
    if (!copied) throw new Error("copy failed");
  } finally {
    document.body.removeChild(textarea);
  }
}

function newAuthToken(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field-block">
      <span>{label}</span>
      {children}
    </label>
  );
}
