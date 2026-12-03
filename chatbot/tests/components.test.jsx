import React from "react";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

const { apiMock, writeMock } = vi.hoisted(() => ({
  apiMock: vi.fn(async (path) => {
    if (path.includes("/telemetry")) return { events: [], nextAfter: 0, hasMore: false };
    if (path.startsWith("/api/workflows?"))
      return [{ id: "wf1", name: "Flow one", projectId: "p1", nodes: [] }];
    if (path.startsWith("/api/runs?"))
      return [{
        id: "r1", status: "succeeded", workflowId: "wf1", input: "Finish the task",
        workflowSnapshot: { name: "Delivery flow", nodes: [{ id: "n1", name: "Implement" }] },
        nodes: { n1: { status: "succeeded", output: "Done" } },
        artifacts: [{ id: "out", name: "out.md", mediaType: "text/markdown" }],
      }];
    if (path.includes("/references"))
      return { items: [{ id: "ISSUE-1", name: "Requirement one" }], nextOffset: 0 };
    if (path.startsWith("/api/issues/"))
      return { id: "ISSUE-1", title: "Requirement one" };
    if (path.startsWith("/api/runs/"))
      return {
        id: "r1", status: "succeeded", input: "Finish the task",
        workflowSnapshot: { name: "Delivery flow", nodes: [{ id: "n1", name: "Implement" }] },
        nodes: { n1: { status: "succeeded", output: "Done" } },
        artifacts: [{ id: "out", name: "out.md", mediaType: "text/markdown" }],
      };
    return [];
  }),
  writeMock: vi.fn(async (_path, body) => ({ id: "created", ...body })),
}));
vi.mock("../src/api.js", async (original) => ({
  ...(await original()),
  api: apiMock,
  write: writeMock,
}));
vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async () => ({ svg: "<svg><text>diagram</text></svg>" })),
  },
}));
vi.mock("../src/presentation.js", async (original) => ({
  ...(await original()),
  exportPresentation: vi.fn(async () => {}),
}));

import ArtifactPanel from "../src/ArtifactPanel.jsx";
import IssueContext from "../src/IssueContext.jsx";
import {
  ArtifactPreview,
  Attachment,
  CodeBlock,
  CopyButton,
  Diagram,
  ImageLightbox,
  RichContent,
  Slides,
  ZoomableImage,
  safeSVG,
} from "../src/RichContent.jsx";
import RunAlerts from "../src/RunAlerts.jsx";
import SessionContextMenu from "../src/SessionContextMenu.jsx";
import SidePanel, { DraftCard } from "../src/SidePanel.jsx";
import SopRunPanel from "../src/SopRunPanel.jsx";
import {
  CredentialAction,
  Dialog,
  IconButton,
  Menu,
  SelectMenu,
} from "../src/ui.jsx";
import { finalReply, mergeActivity, savedActivity } from "../src/activity.js";
import { setLang } from "../src/i18n.js";

const chat = {
  user: { id: 1 },
  projects: [{ id: "p1", name: "Project one" }],
  projectId: "p1",
  issueId: "",
  session: { id: "s1", projectId: "p1", messages: [] },
  busy: false,
  readOnly: false,
  linkIssue: vi.fn(async () => true),
  applyDraft: vi.fn(async () => ({})),
};
const run = {
  id: "r1",
  status: "failed",
  workflowSnapshot: {
    name: "Delivery flow",
    nodes: [{ id: "n1", name: "Implement", type: "agent" }],
  },
  nodes: {
    n1: {
      nodeId: "n1",
      status: "failed",
      error: "CodeBuddy API Key is not configured",
      output: "Nothing produced",
    },
  },
  artifacts: [
    { id: "a1", nodeId: "n1", path: "result.md", mediaType: "text/markdown", size: 12, attempt: 1 },
  ],
};

describe("content and panels", () => {
  afterEach(() => setLang("en"));

  const indentedCode = "    first()\n    second()";

  test.each([
    ["one delta", [indentedCode]],
    ["split indentation", ["    ", "first()\n    second()"]],
  ])("renders a code-only reply from %s", (_, deltas) => {
    const steps = mergeActivity(
      [],
      deltas.map((text, sequence) => ({
        data: { kind: "answer", text },
        sequence,
      })),
    );
    expect(finalReply("", steps)).toBe(indentedCode);
    const answer = finalReply(indentedCode, savedActivity({ activity: steps }));
    expect(answer).toBe(indentedCode);
    const { container } = render(<RichContent message={answer} />);
    expect(container.querySelector("pre code")?.textContent).toBe(
      "first()\nsecond()",
    );
    expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
  });

  test("renders recovered indented code as the final answer after tool activity", () => {
    const intro = "Minimal example:";
    const code = indentedCode;
    const full = `${intro}\n\n${code}`;
    const steps = [
      { kind: "text", text: intro },
      { kind: "tool", id: "t1" },
      { kind: "text", text: code },
    ];
    const answer = finalReply(full, steps);
    expect(answer).toBe(code);
    const trimmedSteps = [...steps.slice(0, -1), { kind: "text", text: code.trimStart() }];
    expect(finalReply(full, trimmedSteps)).toBe(code);
    render(<RichContent message={answer} />);
    expect(screen.getByRole("button", { name: "Copy code" })).toBeInTheDocument();
  });

  test("renders rich content formats and preview controls", async () => {
    const user = userEvent.setup();
    expect(safeSVG("<svg><script>x</script><path /></svg>")).not.toContain("script");
    render(
      <>
        <RichContent message={"# Title\n\n[link](https://example.com)\n\n```js\nconst x = 1\n```"} />
        <CopyButton value="copy me" />
        <Diagram source="graph TD; A-->B" />
        <Slides source={"# Demo\n---\n## Second page"} />
        <CodeBlock language="html" source="<h1>Hello</h1>" />
        <Attachment attachment={{ id: "f1", name: "file.txt", size: 20 }} sessionId="s1" />
        <ZoomableImage src="/image.png" alt="Sample image" />
        <ImageLightbox src="/large.png" alt="Large image" onClose={vi.fn()} />
        <ArtifactPreview artifact={{ id: "x", name: "note.md", kind: "code", content: "hello", source: "Test" }} />
        <ArtifactPreview artifact={{ id: "svg", name: "shape.svg", kind: "svg", content: "<svg><circle /></svg>", source: "Test" }} />
        <ArtifactPreview artifact={{ id: "mmd", name: "flow.mmd", kind: "mermaid", content: "graph TD;A-->B", source: "Test" }} />
        <ArtifactPreview artifact={{ id: "html", name: "page.html", kind: "html", content: "<h1>Web page</h1>", source: "Test" }} />
        <ArtifactPreview artifact={{ id: "slides", name: "deck.md", kind: "slides", content: "# Deck\n---\nPage", source: "Test" }} />
        <ArtifactPreview artifact={{ id: "img", name: "pic.png", kind: "attachment", mimeType: "image/png", url: "/pic.png", source: "Test" }} />
      </>,
    );
    expect(screen.getByText("Title")).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "Next" })[0]);
    await waitFor(() => expect(screen.getByText("diagram")).toBeInTheDocument());
    await user.click(screen.getAllByLabelText("Copy")[0]);
    for (const toggle of screen.getAllByRole("button", { name: "View source" }).slice(0, 3))
      await user.click(toggle);
    fireEvent.doubleClick(screen.getByAltText("Sample image"));
    expect(screen.getByRole("dialog", { name: /View larger image Sample image/ })).toBeInTheDocument();
    await user.click(screen.getAllByLabelText("Close image").at(-1));
    const sourceTabs = screen.queryAllByRole("tab", { name: "Source" });
    if (sourceTabs.length) await user.click(sourceTabs[0]);
    const downloads = screen.queryAllByLabelText("Download file");
    if (downloads.length) await user.click(downloads[0]);
  });

  test("loads local and remote artifact contents", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url) => ({
      ok: !String(url).includes("broken"),
      text: async () => "remote body",
    }));
    render(
      <>
        <ArtifactPreview artifact={{
          id: "local-attachment-1",
          name: "local.txt",
          mimeType: "text/plain",
          localDataUrl: `data:text/plain;base64,${btoa("local body")}`,
        }} />
        <ArtifactPreview artifact={{
          id: "remote",
          name: "remote.md",
          mimeType: "text/markdown",
          kind: "markdown",
          url: "/remote.md",
        }} />
        <ArtifactPreview artifact={{
          id: "binary",
          name: "archive.zip",
          mimeType: "application/zip",
          url: "/archive.zip",
        }} />
      </>,
    );
    expect(await screen.findByText("local body")).toBeInTheDocument();
    expect(await screen.findByText("remote body")).toBeInTheDocument();
    expect(screen.getByText("Download this type of file from the top right to view it.")).toBeInTheDocument();
    globalThis.fetch = originalFetch;
  });

  test("offers oversized text artifacts for download instead of loading them", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => "body" }));
    render(
      <>
        <ArtifactPreview artifact={{
          id: "big",
          name: "big.log",
          mimeType: "text/plain",
          url: "/big.log",
          size: 6 * 1024 * 1024,
        }} />
        <ArtifactPreview artifact={{
          id: "small",
          name: "small.log",
          mimeType: "text/plain",
          url: "/small.log",
          size: 1024,
        }} />
      </>,
    );
    expect(await screen.findByText("body")).toBeInTheDocument();
    expect(screen.getByText("This file is large and is not previewed on the page; download it from the top right to view it.")).toBeInTheDocument();
    expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    expect(globalThis.fetch).toHaveBeenCalledWith("/small.log");
    globalThis.fetch = originalFetch;
  });

  test("offers binary content declared as Markdown for download", async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => "PK\u0003\u0004\u0000\u0000garbage" }));
    render(
      <ArtifactPreview artifact={{
        id: "zip",
        name: "pkg.zip",
        mimeType: "text/markdown",
        url: "/pkg.zip",
        size: 2048,
      }} />,
    );
    expect(await screen.findByText("Download this type of file from the top right to view it.")).toBeInTheDocument();
    expect(screen.queryByText(/garbage/)).not.toBeInTheDocument();
    globalThis.fetch = originalFetch;
  });

  test("previews an attached HTML file in the script-only sandbox", async () => {
    const user = userEvent.setup();
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ ok: true, text: async () => "<h1>Demo</h1>" }));
    render(
      <ArtifactPreview artifact={{
        id: "demo",
        name: "sidebar-demo.html",
        kind: "attachment",
        mimeType: "text/html",
        url: "/api/assistant/attachments/demo?sessionId=s1",
      }} />,
    );
    const frame = await screen.findByTitle("HTML artifact preview");
    expect(frame).toHaveAttribute("sandbox", "allow-scripts");
    expect(frame).toHaveAttribute("src", "/chatbot/preview.html");
    await user.click(screen.getByRole("tab", { name: "Source" }));
    expect(screen.getByText("<h1>Demo</h1>")).toBeInTheDocument();
    globalThis.fetch = originalFetch;
  });

  test("exercises common UI primitives", async () => {
    const user = userEvent.setup();
    const close = vi.fn();
    const anchor = document.createElement("button");
    document.body.append(anchor);
    render(
      <>
        <IconButton label="Icon button" onClick={close}>x</IconButton>
        <CredentialAction text="CodeBuddy API Key is not configured" />
        <Menu label="Menu" onClose={close}>
          <button role="menuitem">First item</button>
          <button role="menuitem">Second item</button>
        </Menu>
        <Dialog title="Dialog" onClose={close} footer={<button>OK</button>}>
          <input aria-label="Input" />
        </Dialog>
        <SelectMenu
          label="Options"
          value=""
          options={[
            { id: "a", label: "Alpha", icon: "doc", section: "Common", description: "First item" },
            { id: "b", label: "Beta", section: "Other" },
          ]}
          onSelect={close}
          onClose={close}
          anchorRef={{ current: anchor }}
          searchable
          actions={[{ id: "new", label: "New", icon: "plus", onSelect: close }]}
          open
        />
        <SessionContextMenu x={10} y={10} anchor={anchor} activeSessionId="s1" onClose={close}>
          <button role="menuitem">Session item</button>
        </SessionContextMenu>
      </>,
    );
    await user.click(screen.getByLabelText("Icon button"));
    const combobox = screen.getByRole("combobox");
    await user.type(combobox, "Alpha");
    const select = document.querySelector(".select-menu");
    fireEvent.keyDown(select, { key: "ArrowDown" });
    fireEvent.keyDown(select, { key: "Home" });
    fireEvent.keyDown(select, { key: "Enter" });
    fireEvent.keyDown(document, { key: "Escape" });
    const menu = screen.getByRole("menu", { name: "Menu" });
    screen.getByRole("menuitem", { name: "First item" }).focus();
    fireEvent.keyDown(menu, { key: "End" });
    fireEvent.keyDown(menu, { key: "Home" });
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    fireEvent.pointerDown(document.body);
    fireEvent.mouseDown(document.querySelector(".dialog-backdrop"));
    expect(close).toHaveBeenCalled();
  });

  test("closes a controlled select and runs its action row", async () => {
    const user = userEvent.setup();
    const action = vi.fn();
    function ControlledSelect() {
      const [open, setOpen] = React.useState(true);
      const anchor = React.useRef(null);
      return (
        <div className="chat-shell">
          <button ref={(node) => {
            anchor.current = node;
            if (node)
              node.getBoundingClientRect = () => ({
                top: 200, bottom: 230, left: 200, right: 300,
                width: 100, height: 30,
              });
          }}>anchor</button>
          <SelectMenu
            label="Controlled options"
            value="a"
            options={[]}
            actions={[{ id: "new", label: "New project", icon: "plus", onSelect: action }]}
            onSelect={vi.fn()}
            onClose={() => setOpen(false)}
            anchorRef={anchor}
            open={open}
            emptyText="No options"
          />
        </div>
      );
    }
    render(<ControlledSelect />);
    expect(screen.getByText("No options")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: "New project" }));
    expect(action).toHaveBeenCalled();
  });

  test("links an issue through the selector", async () => {
    const user = userEvent.setup();
    render(<IssueContext chat={chat} open hideTrigger onClose={vi.fn()} />);
    expect(await screen.findByText("Requirement one")).toBeInTheDocument();
    await user.click(screen.getByText("Requirement one"));
    expect(chat.linkIssue).toHaveBeenCalledWith("ISSUE-1");
  });

  test("unlinks an existing issue", async () => {
    const user = userEvent.setup();
    const existingChat = { ...chat, issueId: "ISSUE-1", linkIssue: vi.fn(async () => true) };
    render(<IssueContext chat={existingChat} open hideTrigger onClose={vi.fn()} />);
    await user.click(await screen.findByText("Unlink"));
    expect(existingChat.linkIssue).toHaveBeenCalledWith("");
  });

  test("renders side panel tabs, draft card and artifact directory", async () => {
    const user = userEvent.setup();
    const setSelected = vi.fn();
    const draft = {
      id: "d1",
      name: "Save requirement",
      kind: "operation",
      draft: { tool: "issues_save", body: { projectId: "p1", title: "Requirement" } },
    };
    const { rerender } = render(
      <>
        <SidePanel chat={chat} tab="sop" setTab={vi.fn()} selected={null} setSelected={setSelected} onClose={vi.fn()} />
        <DraftCard artifact={draft} onApply={vi.fn(async () => ({}))} onPreview={vi.fn()} context={chat} />
      </>,
    );
    expect(await screen.findByText("Flow one")).toBeInTheDocument();
    await user.type(screen.getByPlaceholderText("A new flow or what to do this time"), "New task");
    await user.click(screen.getByText("Dispatch LOOP"));
    await waitFor(() => expect(writeMock).toHaveBeenCalled());
    await user.type(screen.getByPlaceholderText("A new flow or what to do this time"), "Copy flow");
    await user.click(screen.getByText("Create LOOP"));
    const runRow = await screen.findByRole("button", { name: /Delivery flow/ });
    await user.click(runRow);
    expect(await screen.findByText("Finish the task")).toBeInTheDocument();

    rerender(
      <div className="chat-shell">
        <header className="conversation-header" />
        <main className="conversation-main" />
        <ArtifactPanel
          artifacts={[
            { id: "f1", name: "readme.md", kind: "code", content: "text", source: "Conversation" },
            { id: "sop1", name: "Flow", kind: "sop", asset: { id: "wf1", status: "published" } },
            draft,
          ]}
          runs={[run]}
          selected={null}
          setSelected={setSelected}
          chat={chat}
          onClose={vi.fn()}
          open
        />
      </div>,
    );
    await user.type(screen.getByLabelText("Search artifacts"), "readme");
    await user.click(screen.getByText("readme.md"));
    expect(setSelected).toHaveBeenCalled();
    rerender(
      <div className="chat-shell">
        <header className="conversation-header" />
        <main className="conversation-main" />
        <ArtifactPanel
          artifacts={[{ id: "f1", name: "readme.md", kind: "code", content: "text", source: "Conversation" }]}
          runs={[run]}
          selected={{ kind: "run", id: "r1", runId: "r1", name: "Delivery flow" }}
          setSelected={setSelected}
          chat={chat}
          onClose={vi.fn()}
          open
        />
      </div>,
    );
    expect(screen.getByLabelText("LOOP run progress")).toBeInTheDocument();
  });

  test("renders file artifacts and validates LOOP actions without a project", async () => {
    const user = userEvent.setup();
    const select = vi.fn();
    const artifactChat = {
      ...chat,
      projectId: "",
      projects: [],
      session: {
        id: "s-files",
        projectId: "",
        messages: [{
          role: "assistant",
          content: JSON.stringify({
            message: "```mermaid\ngraph LR\nA-->B\n```",
            drafts: [{ tool: "workflows_save", body: { name: "File flow" } }],
          }),
          attachments: [{ id: "file1", name: "report.txt", mimeType: "text/plain", size: 2048 }],
        }],
      },
    };
    const { rerender } = render(
      <SidePanel
        chat={artifactChat}
        tab="files"
        setTab={vi.fn()}
        selected={null}
        setSelected={select}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByText("report.txt"));
    expect(select).toHaveBeenCalled();
    rerender(
      <SidePanel
        chat={artifactChat}
        tab="sop"
        setTab={vi.fn()}
        selected={null}
        setSelected={select}
        onClose={vi.fn()}
      />,
    );
    await user.type(screen.getByPlaceholderText("A new flow or what to do this time"), "Task");
    await user.click(screen.getByText("Dispatch LOOP"));
    expect(screen.getByRole("alert")).toHaveTextContent("Select or bind a project first using the project name at the top right");
  });

  test("renders selected draft and definition previews", async () => {
    const draft = {
      id: "d2",
      name: "Role draft",
      kind: "role",
      draft: {
        tool: "agents_save",
        body: { id: "role1", name: "Review role", description: "Reviews the changes", prompt: "Check carefully" },
      },
    };
    const { rerender } = render(
      <SidePanel
        chat={{ ...chat, session: { ...chat.session, messages: [{ role: "assistant", content: JSON.stringify({ message: "Draft", drafts: [draft.draft] }) }] } }}
        tab="files"
        setTab={vi.fn()}
        selected={draft}
        setSelected={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByText("Review role")).toBeInTheDocument();
    rerender(
      <div className="chat-shell">
        <header className="conversation-header" />
        <main className="conversation-main" />
        <ArtifactPanel
          artifacts={[draft]}
          runs={[run]}
          selected={draft}
          setSelected={vi.fn()}
          chat={chat}
          onClose={vi.fn()}
          open
        />
      </div>,
    );
    expect(screen.getAllByText("Review role").length).toBeGreaterThan(0);
  });

  test("loads saved definitions and previews executed operations", async () => {
    apiMock.mockResolvedValueOnce({
      id: "wf-saved",
      name: "Saved flow",
      description: "Flow description",
      status: "published",
      nodes: [{ id: "n1", name: "Implement", type: "agent" }],
    });
    const { rerender } = render(
      <div className="chat-shell">
        <header className="conversation-header" />
        <main className="conversation-main" />
        <ArtifactPanel
          artifacts={[]}
          runs={[run]}
          selected={{ id: "saved-sop", kind: "sop", name: "Flow", asset: { id: "wf-saved" } }}
          setSelected={vi.fn()}
          chat={chat}
          onClose={vi.fn()}
          open
        />
      </div>,
    );
    expect(await screen.findByText("Saved flow")).toBeInTheDocument();
    rerender(
      <div className="chat-shell">
        <header className="conversation-header" />
        <main className="conversation-main" />
        <ArtifactPanel
          artifacts={[]}
          runs={[run]}
          selected={{
            id: "operation1",
            kind: "operation",
            name: "Execution result",
            draft: { tool: "runs_start", saved: true, savedResult: { data: { runId: "r1" } }, body: {} },
          }}
          setSelected={vi.fn()}
          chat={chat}
          onClose={vi.fn()}
          open
        />
      </div>,
    );
    expect(screen.getByLabelText("Conversation artifacts")).toBeInTheDocument();
  });

  test("scopes artifact knowledge reads to the selected run", () => {
    const otherRunReads = [
      {
        id: "kr_other",
        serverId: "srv",
        tool: "search_knowledge",
        status: "hit",
        evidences: [{ id: "ev_other_1", title: "other-round-notes.md", cited: true }],
      },
    ];
    const artifact = {
      id: "kb-art",
      name: "report.md",
      kind: "code",
      mimeType: "text/markdown",
      content: "Port configuration is described in [[knowledge:ev_other_1]].",
      runId: "r-target",
      nodeId: "n1",
    };
    const runs = [
      { id: "r-target", nodes: { n1: { status: "succeeded" } } },
      {
        id: "r-other",
        nodes: { n1: { status: "succeeded", knowledgeReads: otherRunReads } },
      },
    ];
    const panel = (selected) => (
      <div className="chat-shell">
        <header className="conversation-header" />
        <main className="conversation-main" />
        <ArtifactPanel
          artifacts={[artifact]}
          runs={runs}
          selected={selected}
          setSelected={vi.fn()}
          chat={chat}
          onClose={vi.fn()}
          open
        />
      </div>
    );
    const { container, rerender } = render(panel(artifact));
    expect(container.textContent).toContain("Port configuration is described in");
    // The selected run has no reads for this node: never borrow another run's.
    expect(screen.queryByText("Artifact sources")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Citation \[1\] other-round-notes\.md/ }),
    ).not.toBeInTheDocument();
    // Without a runId the nodeId fallback keeps working.
    rerender(panel({ ...artifact, runId: undefined }));
    expect(screen.getByText("Artifact sources")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Citation \[1\] other-round-notes\.md/ }),
    ).toBeInTheDocument();
  });

  test("loads repository choices and applies an import draft", async () => {
    const user = userEvent.setup();
    apiMock.mockResolvedValueOnce([
      { id: "repo1", name: "Repository one", projectId: "p1" },
      { id: "repo2", name: "Repository two", projectId: "p1" },
    ]);
    const apply = vi.fn(async () => ({}));
    render(
      <DraftCard
        artifact={{
          id: "import1",
          messageIndex: 1,
          draftIndex: 0,
          name: "Import TAPD requirement",
          kind: "operation",
          draft: {
            tool: "issues_import_tapd",
            body: { projectId: "p1", workspaceId: "tapd", repositoryIds: [] },
            warnings: ["Check before importing"],
          },
        }}
        onApply={apply}
        onPreview={vi.fn()}
        context={{ projectId: "p1", projects: chat.projects, references: [] }}
      />,
    );
    await user.click(await screen.findByLabelText("Repository one"));
    const confirm = screen.queryByRole("button", { name: /^Confirm/ });
    if (confirm && !confirm.disabled) await user.click(confirm);
    expect(screen.getByText("Check before importing")).toBeInTheDocument();
  });

  test("an existing project edited from another chat shows its private LOOP name", async () => {
    const previous = apiMock.getMockImplementation();
    apiMock.mockImplementation(async (path) => {
      const url = new URL(path, "http://localhost");
      const match = url.pathname === "/api/assistant/references" &&
        url.searchParams.get("projectId") === "target-project" && url.searchParams.get("q") === "private-sop";
      return match ? [{ type: "sop", id: "private-sop", name: "Target-only LOOP" }] : [];
    });
    try {
      render(<DraftCard artifact={{ id: "edit-project", kind: "operation", name: "Edit project",
        draft: { tool: "projects_save", body: { id: "target-project", name: "Target", workflowId: "private-sop" } },
      }} context={{ projectId: "chat-project", projects: [{ id: "target-project", name: "Target" }] }} />);
      expect(await screen.findByText("Target-only LOOP")).toBeInTheDocument();
      expect(screen.queryByText("private-sop")).not.toBeInTheDocument();
    } finally { apiMock.mockImplementation(previous); }
  });

  test("a confirmation card shows LOOP, repository and requirement names, not IDs", async () => {
    const defaultApi = apiMock.getMockImplementation();
    apiMock.mockImplementation(async (path) => {
      if (!path.startsWith("/api/assistant/references?")) return [];
      const q = new URLSearchParams(path.split("?")[1]);
      const rows = {
        "sop:sop-mx2wdu0t-00nl": { type: "sop", id: "sop-mx2wdu0t-00nl", name: "Backend delivery LOOP" },
        "repository:repo-1796": { type: "repository", id: "repo-1796", name: "loopforge-sweep" },
        "issue:gh-3": { type: "issue", id: "gh-3", name: "wrap_words hard line breaks" },
      };
      const row = q.get("projectId") === "p1" && rows[`${q.get("type")}:${q.get("q")}`];
      return row ? [row] : [];
    });
    try {
      render(
        <DraftCard
          artifact={{
            id: "named1",
            messageIndex: 1,
            draftIndex: 0,
            name: "wrap_words hard line breaks",
            kind: "operation",
            draft: {
              tool: "issues_save",
              body: { id: "gh-3", projectId: "p1", title: "wrap_words hard line breaks", repositoryId: "repo-1796", workflowId: "sop-mx2wdu0t-00nl" },
            },
          }}
          onApply={vi.fn()}
          onPreview={vi.fn()}
          context={{ projectId: "p1", projects: chat.projects, references: [] }}
        />,
      );
      expect(await screen.findByText("Backend delivery LOOP")).toBeInTheDocument();
      expect(screen.getByText("loopforge-sweep")).toBeInTheDocument();
      // The resolved target only repeats the title, so it is not listed again.
      expect(screen.queryByText("Target")).not.toBeInTheDocument();
      expect(screen.queryByText("sop-mx2wdu0t-00nl")).not.toBeInTheDocument();
      // Lookups are scoped to the draft's project, by type and ID.
      const calls = apiMock.mock.calls.map(([path]) => path).filter((path) => path.startsWith("/api/assistant/references?"));
      expect(calls).toEqual(
        expect.arrayContaining([
          "/api/assistant/references?projectId=p1&type=sop&q=sop-mx2wdu0t-00nl",
          "/api/assistant/references?projectId=p1&type=repository&q=repo-1796",
          "/api/assistant/references?projectId=p1&type=issue&q=gh-3",
        ]),
      );
    } finally {
      apiMock.mockImplementation(defaultApi);
    }
  });

  // A conversation that saves a requirement and then dispatches it shows two
  // cards for the same ID within seconds. The second card must name what the
  // first one wrote, not what the lookup saw before the write.
  function referencesMock(names) {
    return async (path) => {
      if (!path.startsWith("/api/assistant/references?")) return [];
      const q = new URLSearchParams(path.split("?")[1]);
      const name = q.get("projectId") === "p1" && q.get("type") === "issue" && names[q.get("q")];
      return name ? [{ type: "issue", id: q.get("q"), name }] : [];
    };
  }
  const dispatchCard = (id) => ({
    id: `dispatch-${id}`, kind: "operation", name: "Dispatch LOOP",
    draft: { tool: "issues_dispatch", path: { id }, body: { rerun: false } },
  });

  test("a requirement created with its own ID is named on the next card", async () => {
    const defaultApi = apiMock.getMockImplementation();
    const names = {};
    apiMock.mockImplementation(referencesMock(names));
    try {
      const save = {
        id: "save-new-id", kind: "operation", name: "format_amount thousands separator",
        draft: { tool: "issues_save", body: { id: "req-created-in-chat", projectId: "p1", title: "format_amount thousands separator" } },
      };
      const first = render(<DraftCard artifact={save} context={{ projectId: "p1", projects: chat.projects }} />);
      await waitFor(() => expect(apiMock).toHaveBeenCalledWith(
        "/api/assistant/references?projectId=p1&type=issue&q=req-created-in-chat"));
      // Not found yet: the card is about to create it.
      expect(await screen.findByText("req-created-in-chat")).toBeInTheDocument();
      names["req-created-in-chat"] = "format_amount thousands separator";
      first.rerender(<DraftCard artifact={{ ...save, draft: { ...save.draft, saved: true } }} context={{ projectId: "p1", projects: chat.projects }} />);
      first.unmount();

      render(<DraftCard artifact={dispatchCard("req-created-in-chat")} context={{ projectId: "p1", projects: chat.projects }} />);
      expect(await screen.findByText("format_amount thousands separator")).toBeInTheDocument();
      expect(screen.queryByText("req-created-in-chat")).not.toBeInTheDocument();
    } finally {
      apiMock.mockImplementation(defaultApi);
    }
  });

  test("a requirement renamed in the conversation shows its new name on the next card", async () => {
    const defaultApi = apiMock.getMockImplementation();
    const names = { "req-renamed-in-chat": "Old title" };
    apiMock.mockImplementation(referencesMock(names));
    try {
      const save = {
        id: "save-rename", kind: "operation", name: "New title",
        draft: { tool: "issues_save", body: { id: "req-renamed-in-chat", projectId: "p1", title: "New title" } },
      };
      const first = render(<DraftCard artifact={save} context={{ projectId: "p1", projects: chat.projects }} />);
      expect(await screen.findByText("Old title")).toBeInTheDocument();
      names["req-renamed-in-chat"] = "New title";
      first.rerender(<DraftCard artifact={{ ...save, draft: { ...save.draft, saved: true } }} context={{ projectId: "p1", projects: chat.projects }} />);
      first.unmount();

      render(<DraftCard artifact={dispatchCard("req-renamed-in-chat")} context={{ projectId: "p1", projects: chat.projects }} />);
      expect(await screen.findByText("New title")).toBeInTheDocument();
      expect(screen.queryByText("Old title")).not.toBeInTheDocument();
    } finally {
      apiMock.mockImplementation(defaultApi);
    }
  });

  // The model may put the save and the dispatch in one reply: both cards are
  // on screen before the save runs, so the dispatch card must look the name up
  // again once the save card reports it wrote the requirement.
  test.each([
    ["created with its own ID", "req-same-reply-new", undefined, "Requirement created in the same reply"],
    ["renamed", "req-same-reply-rename", "Title before rename", "Title after rename"],
  ])("a dispatch card shown with the save card names the requirement once it is %s", async (_, id, before, after) => {
    const defaultApi = apiMock.getMockImplementation();
    const names = before ? { [id]: before } : {};
    apiMock.mockImplementation(referencesMock(names));
    try {
      const save = {
        id: `save-${id}`, kind: "operation", name: after,
        draft: { tool: "issues_save", body: { id, projectId: "p1", title: after } },
      };
      const context = { projectId: "p1", projects: chat.projects };
      const cards = (saved) => (
        <>
          <DraftCard artifact={saved ? { ...save, draft: { ...save.draft, saved: true } } : save} context={context} />
          <DraftCard artifact={dispatchCard(id)} context={context} />
        </>
      );
      const view = render(cards(false));
      const dispatch = () => within(view.container.querySelectorAll(".draft-card")[1]);
      await waitFor(() => expect(apiMock).toHaveBeenCalledWith(
        `/api/assistant/references?projectId=p1&type=issue&q=${id}`));
      // Before the save the dispatch card can only show what exists now.
      expect(await dispatch().findByText(before || id)).toBeInTheDocument();
      names[id] = after;
      view.rerender(cards(true));
      expect(await dispatch().findByText(after)).toBeInTheDocument();
      expect(screen.queryByText(id)).not.toBeInTheDocument();
      if (before) expect(screen.queryByText(before)).not.toBeInTheDocument();
    } finally {
      apiMock.mockImplementation(defaultApi);
    }
  });

  test("a LOOP proposal is declined or muted from its card", async () => {
    const user = userEvent.setup();
    const decide = vi.fn(async () => ({}));
    const artifact = (draft) => ({
      id: "sop2",
      messageIndex: 3,
      draftIndex: 0,
      name: "Points leaderboard",
      kind: "operation",
      draft: {
        tool: "issues_save",
        body: { projectId: "p1", title: "Points leaderboard", kind: "requirement", workflowId: "delivery" },
        proposal: { reason: "a full delivery could follow as a LOOP", timing: "end" },
        ...draft,
      },
    });
    const context = { projectId: "p1", projects: chat.projects, references: [] };
    const { rerender } = render(
      <DraftCard artifact={artifact({})} onApply={vi.fn()} onDecide={decide} onPreview={vi.fn()} context={context} />,
    );
    expect(screen.getByText(/Optional follow-up: a full delivery could follow as a LOOP/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Not needed" }));
    expect(decide).toHaveBeenLastCalledWith(3, 0, "declined");
    await user.click(screen.getByRole("button", { name: "Don't suggest again in this conversation" }));
    expect(decide).toHaveBeenLastCalledWith(3, 0, "muted");

    rerender(
      <DraftCard
        artifact={artifact({ proposal: { reason: "run the whole requirement as a LOOP", timing: "start" } })}
        onApply={vi.fn()}
        onDecide={decide}
        onPreview={vi.fn()}
        context={context}
      />,
    );
    expect(screen.getByRole("button", { name: "Let the assistant handle it" })).toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();

    const expiresAt = new Date(Date.now() + 125_000).toISOString();
    rerender(
      <DraftCard
        artifact={artifact({ proposal: { reason: "run the whole requirement as a LOOP", timing: "start", expiresAt } })}
        onApply={vi.fn()}
        onDecide={decide}
        onPreview={vi.fn()}
        context={context}
      />,
    );
    expect(screen.getByRole("timer")).toHaveTextContent(/^The assistant will proceed on its own in 2:0[45] unless you confirm$/);

    rerender(
      <DraftCard
        artifact={artifact({
          proposal: { reason: "run the whole requirement as a LOOP", timing: "start", expiresAt: new Date(Date.now() - 1000).toISOString() },
        })}
        onApply={vi.fn()}
        onDecide={decide}
        onPreview={vi.fn()}
        context={context}
      />,
    );
    expect(screen.getByRole("timer")).toHaveTextContent("Timed out; the assistant is about to proceed on its own");

    rerender(
      <DraftCard
        artifact={artifact({ proposal: { reason: "run the whole requirement as a LOOP", timing: "start", expiresAt }, decision: "expired" })}
        onApply={vi.fn()}
        onDecide={decide}
        onPreview={vi.fn()}
        context={context}
      />,
    );
    expect(screen.getByRole("button", { name: "Timed out; the assistant proceeded on its own" })).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Create requirement and run LOOP" })).not.toBeInTheDocument();
    expect(screen.queryByRole("timer")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Let the assistant handle it" })).not.toBeInTheDocument();

    rerender(
      <DraftCard artifact={artifact({ decision: "declined" })} onApply={vi.fn()} onDecide={decide} onPreview={vi.fn()} context={context} />,
    );
    expect(screen.getByText(/Declined/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create requirement and run LOOP" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Don't suggest again in this conversation" })).not.toBeInTheDocument();

    rerender(
      <DraftCard
        artifact={artifact({ decision: "rejected", review: { model: "claude-code:claude-haiku-4-5", rationale: "Missing release authorization" } })}
        onApply={vi.fn()}
        onDecide={decide}
        onPreview={vi.fn()}
        context={context}
      />,
    );
    expect(screen.getByText(/Rejected by AI/)).toBeInTheDocument();
    expect(screen.getByText(/Missing release authorization/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create requirement and run LOOP" })).not.toBeInTheDocument();
  });

  test("a LOOP proposal card names the LOOP route", async () => {
    const user = userEvent.setup();
    const apply = vi.fn(async () => ({}));
    const decide = vi.fn(async () => ({}));
    render(
      <DraftCard
        artifact={{
          id: "sop1",
          messageIndex: 1,
          draftIndex: 0,
          name: "Points leaderboard",
          kind: "operation",
          draft: {
            tool: "issues_save",
            body: { projectId: "p1", title: "Points leaderboard", kind: "requirement", workflowId: "delivery" },
            proposal: { reason: "New feature, a good fit for LOOP", timing: "start" },
          },
        }}
        onApply={apply}
        onDecide={decide}
        onPreview={vi.fn()}
        context={{ projectId: "p1", projects: [{ id: "p1", name: "Project one" }], references: [] }}
      />,
    );
    expect(screen.getByText(/Suggested: run the whole task as a LOOP: New feature/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Create requirement and run LOOP" }));
    expect(apply).toHaveBeenCalledWith(1, 0, expect.anything());
    await user.click(screen.getByRole("button", { name: "Let the assistant handle it" }));
    expect(decide).toHaveBeenLastCalledWith(1, 0, "declined");
  });

  test("opens LOOP node conversation and its artifacts", async () => {
    const user = userEvent.setup();
    render(<SopRunPanel runs={[run]} onClose={vi.fn()} />);
    await user.click(screen.getByText("Implement"));
    expect(await screen.findByText("Conversation")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Artifacts/ }));
    await user.click(screen.getByText("result.md"));
    expect(screen.getByText("Back to step artifacts")).toBeInTheDocument();
  });

  test("switches among runs and renders mixed node statuses", async () => {
    const user = userEvent.setup();
    const mixed = {
      id: "r2",
      status: "running",
      input: "Run the mixed flow",
      workflowSnapshot: {
        name: "Mixed flow",
        nodes: [
          { id: "done", name: "Completed step", type: "agent" },
          { id: "active", name: "Running step", type: "agent" },
          { id: "pending", name: "Pending step", type: "agent" },
        ],
      },
      nodes: {
        done: { nodeId: "done", status: "succeeded", output: "Completed output" },
        active: { nodeId: "active", status: "running", activity: "Processing" },
      },
      artifacts: [],
    };
    render(<SopRunPanel runs={[run, mixed]} onClose={vi.fn()} embedded />);
    await user.click(screen.getByLabelText(/^Choose a run linked to this conversation: /));
    await user.click(screen.getByRole("option", { name: "Mixed flow" }));
    expect(screen.getAllByText("Mixed flow").length).toBeGreaterThan(0);
    expect(screen.getByText("Pending")).toBeInTheDocument();
    await user.click(screen.getByText("Running step"));
    expect(await screen.findByText("Run the mixed flow")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: /Artifacts/ }));
    expect(screen.getByText("This step has not produced any artifacts yet.")).toBeInTheDocument();
  });

  test("shows and operates a failed run alert", async () => {
    const user = userEvent.setup();
    const onAsk = vi.fn();
    render(
      <RunAlerts
        runs={[run]}
        user={{ id: 1 }}
        users={[]}
        readOnly={false}
        onOpenNode={vi.fn()}
        onAsk={onAsk}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText(/Failed/)).toBeInTheDocument();
    await user.click(screen.getByText("Retry step"));
    await user.click(screen.getByText("Ask AI to analyze"));
    expect(onAsk).toHaveBeenCalled();
  });

  test("a CodeBuddy key alert links to the key page of the owner's network environment", () => {
    const { unmount } = render(
      <RunAlerts
        runs={[run]}
        user={{ id: 1 }}
        users={[{ id: 1, codeBuddyInternetEnvironment: "internal" }]}
        readOnly={false}
        onOpenNode={vi.fn()}
        onAsk={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByRole("link", { name: /Open CodeBuddy China site to create a key/ })).toHaveAttribute(
      "href",
      "https://copilot.tencent.com/profile/",
    );
    unmount();
    render(
      <RunAlerts
        runs={[{ ...run, executionContext: { responsibleUserId: 2 } }]}
        user={{ id: 1, codeBuddyInternetEnvironment: "internal" }}
        users={[{ id: 2, loginName: "owner", codeBuddyInternetEnvironment: "ioa" }]}
        readOnly={false}
        onOpenNode={vi.fn()}
        onAsk={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByRole("link", { name: /Open CodeBuddy iOA to create a key/ })).toHaveAttribute(
      "href",
      "https://tencent.sso.copilot.tencent.com/profile/keys",
    );
  });

  test("renders a waiting approval alert", () => {
    render(
      <RunAlerts
        runs={[{ ...run, status: "waiting", nodes: { n1: { nodeId: "n1", status: "waiting_approval" } } }]}
        user={{ id: 1 }}
        users={[]}
        readOnly
        onOpenNode={vi.fn()}
        onAsk={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/Waiting for human confirmation/).length).toBeGreaterThan(0);
    expect(screen.getByText("Review")).toBeInTheDocument();
  });

  test("lists a submitted merge request in the artifact panel and opens it on the code host", () => {
    const mr = {
      id: "mr-example/agent-flow/631",
      name: "agent-flow !631",
      kind: "merge-request",
      url: "https://git.example.com/example/agent-flow/merge_requests/631",
      external: true,
      source: "MR · example/agent-flow",
    };
    render(
      <div className="chat-shell">
        <header className="conversation-header" />
        <main className="conversation-main" />
        <ArtifactPanel
          artifacts={[mr]}
          runs={[]}
          selected={null}
          setSelected={vi.fn()}
          chat={chat}
          onClose={vi.fn()}
          open
        />
      </div>,
    );
    expect(screen.getByText("Merge requests")).toBeInTheDocument();
    const link = screen.getByTitle("agent-flow !631 · Open in the repository");
    expect(link.getAttribute("href")).toBe(mr.url);
    expect(link.getAttribute("target")).toBe("_blank");
  });

  test("a legacy Chinese credential error still offers the key link", () => {
    // i18n:zh-fixture the engine's old Chinese error text is still matched
    const legacy = { ...run, nodes: { n1: { ...run.nodes.n1, error: "未配置 CodeBuddy API Key" } } };
    render(
      <RunAlerts
        runs={[legacy]}
        user={{ id: 1 }}
        users={[]}
        readOnly={false}
        onOpenNode={vi.fn()}
        onAsk={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByRole("link", { name: /Open CodeBuddy International site to create a key/ })).toHaveAttribute(
      "href",
      "https://www.codebuddy.ai/profile/keys",
    );
  });

  // i18n:zh-fixture Chinese is a selectable UI language; these strings resolve at render time.
  test("renders Chinese copy when the Chinese language is selected", async () => {
    setLang("zh");
    const { unmount } = render(<RichContent message={"```js\nconst x = 1\n```"} />);
    expect(screen.getByRole("button", { name: "复制代码" })).toBeInTheDocument(); // i18n:zh-fixture
    unmount();

    const alerts = render(
      <RunAlerts
        runs={[run]}
        user={{ id: 1 }}
        users={[]}
        readOnly={false}
        onOpenNode={vi.fn()}
        onAsk={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    expect(screen.getByText("重试节点")).toBeInTheDocument(); // i18n:zh-fixture
    expect(screen.getByText("让 AI 分析")).toBeInTheDocument(); // i18n:zh-fixture
    alerts.unmount();

    render(
      <DraftCard
        artifact={{
          id: "zh-proposal",
          messageIndex: 1,
          draftIndex: 0,
          name: "Points leaderboard",
          kind: "operation",
          draft: {
            tool: "issues_save",
            body: { projectId: "p1", title: "Points leaderboard", kind: "requirement", workflowId: "delivery" },
            proposal: { reason: "新功能，LOOP 用途对得上", timing: "start" }, // i18n:zh-fixture
          },
        }}
        onApply={vi.fn()}
        onDecide={vi.fn()}
        onPreview={vi.fn()}
        context={{ projectId: "p1", projects: chat.projects, references: [] }}
      />,
    );
    expect(screen.getByText(/建议整件事走 LOOP：新功能/)).toBeInTheDocument(); // i18n:zh-fixture
    expect(screen.getByRole("button", { name: "让 AI 助手自己做" })).toBeInTheDocument(); // i18n:zh-fixture
  });

});
