import React, { useRef, useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import {
  buildKnowledgeSummary,
  extractCitedIdsInOrder,
  filterKnowledgeReadsForAttempt,
  formatTextForCopy,
  maskIncompleteStreamingCitation,
} from "../src/knowledge-citations.js";
import { ArtifactPreview, RichContent } from "../src/RichContent.jsx";
import KnowledgeSources from "../src/KnowledgeSources.jsx";
import { ReplyTimeline } from "../src/ActivityTrace.jsx";
import SopRunPanel from "../src/SopRunPanel.jsx";
import { activityFace, activityTarget } from "../src/activity.js";

// i18n:zh-fixture: knowledge read status as the Go backend stores it on the wire
const HIT = "命中";

const sampleReads = [
  {
    id: "kr_cat_1",
    serverId: "agentflow-knowledge",
    tool: "list_documents",
    status: HIT,
    evidences: [
      {
        id: "ev_cat_1",
        documentId: "doc-catalog-only",
        title: "Unrelated catalog doc.md",
      },
    ],
  },
  {
    id: "kr_search_1",
    serverId: "agentflow-knowledge",
    tool: "search_knowledge",
    query: "service port",
    status: HIT,
    cited: true,
    evidences: [
      {
        id: "ev_aaa_1",
        sourceId: "wk::kb1",
        sourceName: "Engineering standards",
        documentId: "wk::doc1",
        title: "Deployment guide.md",
        locator: "#chunk-2",
        cited: true,
      },
      {
        id: "ev_aaa_2",
        sourceId: "wk::kb1",
        sourceName: "Engineering standards",
        documentId: "wk::doc2",
        title: "Alerting runbook.md",
        locator: "#chunk-0",
        cited: false,
      },
    ],
  },
  {
    id: "kr_read_1",
    serverId: "agentflow-knowledge",
    tool: "read_document",
    query: "wk::doc3",
    status: HIT,
    cited: false,
    evidences: [
      {
        id: "ev_bbb_1",
        sourceId: "wk::kb1",
        sourceName: "Engineering standards",
        documentId: "wk::doc3",
        title: "Release process.md",
        locator: "#chunk-0..#chunk-2",
        cited: false,
      },
    ],
  },
];

describe("knowledge citations & two-layer summary", () => {
  test("buildKnowledgeSummary separates strict cited docs from retrieved docs and excludes catalog tools", () => {
    const summary = buildKnowledgeSummary(sampleReads, [
      "The service port is 8080 [[knowledge:ev_aaa_1]].",
    ]);
    expect(summary.callCount).toBe(3);
    expect(summary.hasContentCalls).toBe(true);
    expect(summary.hasCatalogOnly).toBe(false);
    expect(summary.usedDocs).toHaveLength(1);
    expect(summary.usedDocs[0]).toMatchObject({
      citeIndex: 1,
      label: "Deployment guide.md",
      sourceName: "Engineering standards",
      used: true,
    });
    expect(summary.referencedDocs.map((d) => d.label)).toEqual([
      "Deployment guide.md",
      "Release process.md",
      "Alerting runbook.md",
    ]);
    expect(summary.referencedDocs[1].readFull).toBe(true);
    expect(summary.referencedDocs[2].readFull).toBe(false);
    expect(summary.byCiteId.get("ev_aaa_1")?.citeIndex).toBe(1);
    expect(summary.byCiteId.get("ev_aaa_2")).toBeUndefined();
  });

  test("buildKnowledgeSummary deduplicates same document across search and read_document", () => {
    const reads = [
      {
        id: "r1",
        tool: "search_knowledge",
        status: HIT,
        cited: true,
        evidences: [
          {
            id: "ev_111_1",
            sourceName: "Architecture KB",
            documentId: "doc-1",
            title: "Architecture design.md",
            locator: "#chunk-1",
            cited: true,
          },
        ],
      },
      {
        id: "r2",
        tool: "read_document",
        status: HIT,
        cited: false,
        evidences: [
          {
            id: "ev_222_1",
            sourceName: "Architecture KB",
            documentId: "doc-1",
            title: "Architecture design.md",
            locator: "#chunk-0..#chunk-3",
            cited: false,
          },
        ],
      },
    ];
    const summary = buildKnowledgeSummary(reads, ["See [[knowledge:ev_111_1]]"]);
    expect(summary.referencedDocs).toHaveLength(1);
    expect(summary.usedDocs).toHaveLength(1);
    expect(summary.usedDocs[0].readFull).toBe(true);
    expect(summary.usedDocs[0].locators).toEqual([
      "#chunk-1",
      "#chunk-0..#chunk-3",
    ]);

    // If model emits both search and read IDs of the same document side-by-side,
    // RichContent and formatTextForCopy collapse the duplicate [1][1] into a single [1],
    // while keeping distinct documents [1][2] intact when multiple docs are cited.
    const multiDocReads = [
      ...reads,
      {
        id: "r3",
        tool: "read_document",
        status: HIT,
        cited: true,
        evidences: [
          {
            id: "ev_333_1",
            sourceName: "Network KB",
            documentId: "doc-2",
            title: "Network standards.md",
            locator: "#chunk-0",
            cited: true,
          },
        ],
      },
    ];
    const multiText =
      "Same document repeated [[knowledge:ev_111_1]][[knowledge:ev_222_1]], several documents cited together [[knowledge:ev_111_1]][[knowledge:ev_333_1]].";
    const { container } = render(
      <RichContent message={multiText} knowledgeReads={multiDocReads} />,
    );
    const buttons = container.querySelectorAll("button.knowledge-cite-sup");
    expect(Array.from(buttons).map((b) => b.textContent)).toEqual([
      "1",
      "1",
      "2",
    ]);
    const copiedMulti = formatTextForCopy(multiText, multiDocReads, [
      multiText,
    ]);
    expect(copiedMulti).toContain(
      "Same document repeated [1], several documents cited together [1][2].",
    );
  });

  test("RichContent renders numbered superscripts and clicking highlights matching KnowledgeSources row", () => {
    function Harness() {
      const [highlighted, setHighlighted] = useState(null);
      const ref = useRef(null);
      const text =
        "The service listens on port 8080 by default [[knowledge:ev_aaa_1]], with an unmatched marker [[knowledge:ev_missing]].";
      return (
        <div>
          <RichContent
            message={text}
            knowledgeReads={sampleReads}
            onCitationClick={setHighlighted}
          />
          <KnowledgeSources
            knowledgeReads={sampleReads}
            text={text}
            highlightedIndex={highlighted}
            containerRef={ref}
          />
        </div>
      );
    }

    const { container } = render(<Harness />);
    expect(container.textContent).not.toContain("[[knowledge:");

    const citeBtn = screen.getByRole("button", { name: "Citation [1] Deployment guide.md" });
    expect(citeBtn).toHaveTextContent("1");
    expect(citeBtn).toHaveAttribute(
      "title",
      "Engineering standards · Deployment guide.md · #chunk-2",
    );
    expect(container.querySelector(".knowledge-cite-sup.is-unresolved")).toHaveTextContent("?");

    expect(screen.getByText("1 used · 3 retrieved or read")).toBeInTheDocument();
    // Default collapsed: details are hidden until toggled or a citation superscript is clicked.
    expect(screen.queryByText("[1] Used in the answer")).not.toBeInTheDocument();

    const headerToggle = screen.getByRole("button", { name: /Knowledge base sources/ });
    expect(headerToggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(headerToggle);
    expect(headerToggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("[1] Used in the answer")).toBeInTheDocument();
    expect(screen.getByText("Read in full · not cited")).toBeInTheDocument();
    expect(screen.getByText("Retrieved only · not used")).toBeInTheDocument();
    expect(container.textContent).not.toContain("Unrelated catalog doc.md");

    // Clicking header again hides the drawer.
    fireEvent.click(headerToggle);
    expect(headerToggle).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("[1] Used in the answer")).not.toBeInTheDocument();

    // Clicking an inline citation superscript automatically opens the drawer and highlights the row.
    fireEvent.click(citeBtn);
    expect(headerToggle).toHaveAttribute("aria-expanded", "true");
    const usedRow = container.querySelector('.knowledge-doc-row[data-cite-index="1"]');
    expect(usedRow).toHaveClass("is-highlighted");
  });

  test("RichContent preserves literal [[knowledge:...]] for non-KB messages and renders streaming numbers when enabled", () => {
    const { container, rerender } = render(
      <RichContent message="Literal example [[knowledge:demo]]" />,
    );
    expect(container.textContent).toContain("[[knowledge:demo]]");

    rerender(
      <RichContent
        message="Drafting a conclusion [[knowledge:ev_stream_1]]"
        citationsEnabled
      />,
    );
    expect(container.textContent).not.toContain("[[knowledge:");
    expect(
      container.querySelector(".knowledge-cite-sup.is-streaming"),
    ).toHaveTextContent("1");
  });

  test("KnowledgeSources strict empty states, catalog-only notice, and >6 expand toggle", () => {
    const manyReads = [
      {
        id: "kr_many",
        serverId: "agentflow-knowledge",
        tool: "search_knowledge",
        status: HIT,
        cited: false,
        evidences: Array.from({ length: 8 }, (_, idx) => ({
          id: `ev_m_${idx + 1}`,
          documentId: `doc-${idx + 1}`,
          title: `Candidate ${idx + 1}.md`,
          cited: false,
        })),
      },
    ];
    const { rerender } = render(
      <KnowledgeSources knowledgeReads={manyReads} text="Plain answer without markers" />,
    );
    expect(screen.getByText("0 used · 8 retrieved or read")).toBeInTheDocument();
    expect(
      screen.queryByText("No specific cited documents were marked (below are the candidate documents retrieved or read this turn)"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Knowledge base sources/ }));
    expect(
      screen.getByText("No specific cited documents were marked (below are the candidate documents retrieved or read this turn)"),
    ).toBeInTheDocument();

    const expandBtn = screen.getByRole("button", { name: "Show 2 more" });
    expect(screen.queryByText("Candidate 8.md")).not.toBeInTheDocument();
    fireEvent.click(expandBtn);
    expect(screen.getByText("Candidate 8.md")).toBeInTheDocument();

    rerender(
      <KnowledgeSources
        knowledgeReads={[
          {
            id: "kr_cat_only",
            serverId: "agentflow-knowledge",
            tool: "list_knowledge_bases",
            status: HIT,
          },
        ]}
        text="Show catalog"
      />,
    );
    expect(
      screen.getByText("Only a knowledge base catalog query ran; no specific documents were read"),
    ).toBeInTheDocument();
  });

  test("ArtifactPreview passes knowledgeReads to Markdown RichContent", () => {
    const { container } = render(
      <ArtifactPreview
        artifact={{
          id: "art-1",
          name: "report.md",
          mimeType: "text/markdown",
          content: "See the standard for port settings [[knowledge:ev_aaa_1]].",
        }}
        knowledgeReads={sampleReads}
      />,
    );
    expect(container.textContent).not.toContain("[[knowledge:");
    expect(
      screen.getByRole("button", { name: "Citation [1] Deployment guide.md" }),
    ).toBeInTheDocument();
  });

  test("attempt filtering isolates empty retries, cross-KB keys don't collide, title upgrades, and legacy read.cited doesn't inflate", () => {
    const attempt1Only = [
      { id: "kr_old", attempt: 1, status: "hit", cited: true, evidences: [{ id: "ev_old", title: "Old.md", cited: true }] },
    ];
    expect(filterKnowledgeReadsForAttempt(attempt1Only, 2)).toEqual([]);
    expect(filterKnowledgeReadsForAttempt(attempt1Only, 1)).toHaveLength(1);

    const crossKBReads = [
      {
        id: "r_a",
        serverId: "srv-a",
        tool: "search_knowledge",
        status: "hit",
        evidences: [{ id: "ev_a", sourceId: "kb-1", documentId: "doc-1", locator: "#chunk-1", cited: true }],
      },
      {
        id: "r_a_read",
        serverId: "srv-a",
        tool: "read_document",
        status: "hit",
        evidences: [{ id: "ev_a_read", sourceId: "kb-1", documentId: "doc-1", title: "Real title.md", locator: "#chunk-0..#chunk-4", cited: false }],
      },
      {
        id: "r_b",
        serverId: "srv-b",
        tool: "search_knowledge",
        status: "hit",
        evidences: [{ id: "ev_b", sourceId: "kb-2", documentId: "doc-1", title: "Same-name doc.md", locator: "#chunk-0", cited: false }],
      },
      {
        id: "r_legacy_multi",
        serverId: "srv-a",
        tool: "search_knowledge",
        query: "concurrency",
        status: "hit",
        cited: true,
        evidences: [
          { id: "ev_m1", sourceId: "kb-9", documentId: "m1", title: "Candidate one.md", cited: false },
          { id: "ev_m2", sourceId: "kb-9", documentId: "m2", title: "Candidate two.md", cited: false },
        ],
      },
    ];
    const summary = buildKnowledgeSummary(crossKBReads, [
      "Finding one [[knowledge:ev_a]], finding two [[knowledge:r_legacy_multi]].",
    ]);
    expect(summary.referencedDocs.filter((d) => d.serverId === "srv-a" && d.documentId === "doc-1")).toHaveLength(1);
    const mergedDoc = summary.referencedDocs.find((d) => d.serverId === "srv-a" && d.documentId === "doc-1");
    expect(mergedDoc.label).toBe("Real title.md");
    expect(mergedDoc.citedLocators).toEqual(["#chunk-1"]);
    expect(mergedDoc.locators).toEqual(["#chunk-1", "#chunk-0..#chunk-4"]);
    expect(summary.referencedDocs.some((d) => d.serverId === "srv-b" && d.documentId === "doc-1")).toBe(true);

    // Multi-evidence legacy call-level citation must NOT mark m1/m2 candidates as used.
    expect(summary.referencedDocs.find((d) => d.title === "Candidate one.md")?.used).toBe(false);
    expect(summary.referencedDocs.find((d) => d.title === "Candidate two.md")?.used).toBe(false);
    expect(summary.usedDocs).toHaveLength(2);
    expect(summary.byCiteId.get("r_legacy_multi")?.citeIndex).toBe(2);

    const fileNameSummary = buildKnowledgeSummary([
      {
        id: "r_fn_1",
        serverId: "agentflow-knowledge",
        tool: "read_document",
        status: "hit",
        evidences: [
          { id: "ev_fn_1", sourceName: "loopforge-knowledge", documentId: "d1", title: "Who am I", fileName: "Who am I.md", locator: "#chunk-0", cited: true },
          { id: "ev_fn_2", sourceName: "loopforge-knowledge", documentId: "d2", title: "Deployment guide", fileName: "deploy.pdf", locator: "#chunk-1", cited: false },
        ],
      },
    ], ["See [[knowledge:ev_fn_1]]"]);
    expect(fileNameSummary.usedDocs[0].label).toBe("Who am I.md");
    expect(fileNameSummary.referencedDocs[1].label).toBe("Deployment guide (deploy.pdf)");

    // Adjacent markers for the same document collapse to one [1], while distinct docs keep [1][2].
    const dedupReads = [
      {
        id: "r_s",
        serverId: "agentflow-knowledge",
        tool: "search_knowledge",
        status: "hit",
        evidences: [
          { id: "ev_s1", sourceId: "kb1", sourceName: "KB one", documentId: "doc1", title: "Who am I", fileName: "Who am I.md", cited: true },
          { id: "ev_s2", sourceId: "kb2", sourceName: "KB two", documentId: "doc2", title: "Who am I", fileName: "Who am I.md", cited: true },
        ],
      },
      {
        id: "r_r",
        serverId: "agentflow-knowledge",
        tool: "read_document",
        status: "hit",
        evidences: [
          { id: "ev_r1", sourceId: "kb1", sourceName: "KB one", documentId: "doc1", title: "Who am I", fileName: "Who am I.md", cited: true },
        ],
      },
    ];
    const multiText = "Same document repeated [[knowledge:ev_s1]][[knowledge:ev_r1]], multi-document synthesis [[knowledge:ev_s1]][[knowledge:ev_s2]].";
    const { container: dedupContainer } = render(
      <RichContent message={multiText} knowledgeReads={dedupReads} />,
    );
    const supButtons = [...dedupContainer.querySelectorAll("button.knowledge-cite-sup")].map((b) => b.textContent);
    expect(supButtons).toEqual(["1", "1", "2"]);
    const copiedMulti = formatTextForCopy(multiText, dedupReads, [multiText]);
    expect(copiedMulti).toContain("Same document repeated [1], multi-document synthesis [1][2].");
  });

  test("ignores markers inside code blocks/inline code and formats clean copy text & streaming mask", () => {
    const textWithCode =
      "Example ```[[knowledge:ev_aaa_2]]```\n\n```markdown\n[[knowledge:ev_aaa_2]]\n```\n\nBody citation [[knowledge:ev_aaa_1]].";
    expect(extractCitedIdsInOrder([textWithCode])).toEqual(["ev_aaa_1"]);
    const copied = formatTextForCopy(textWithCode, sampleReads, [textWithCode]);
    expect(copied).toContain("Example ```[[knowledge:ev_aaa_2]]```");
    expect(copied).toContain("Body citation [1].");
    expect(copied).toContain("References:\n[1] Deployment guide.md (Engineering standards · #chunk-2)");

    expect(maskIncompleteStreamingCitation("Answer in progress [[knowledge:ev_1")).toBe("Answer in progress ");
    expect(maskIncompleteStreamingCitation("```js\nconst a = '[[knowledge:ev_1'")).toBe(
      "```js\nconst a = '[[knowledge:ev_1'",
    );

    // Non-KB message with literal #knowledge-cite link does not render a fake cite button.
    const { container } = render(
      <RichContent message="Plain link [click](#knowledge-cite:fake) test" />,
    );
    expect(container.querySelector(".knowledge-cite-sup")).toBeNull();
    expect(screen.getByRole("link", { name: "click" })).toBeInTheDocument();
  });

  test("KnowledgeSources renders allContentFailed and hasUnstructuredOnly states & ArtifactPreview scopes footer and copy", () => {
    const { rerender } = render(
      <KnowledgeSources
        knowledgeReads={[{ id: "kr_err", serverId: "srv", tool: "search_knowledge", status: "unavailable" }]}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Knowledge base sources/ }));
    expect(screen.getByText("The knowledge base search failed, so no documents were retrieved")).toBeInTheDocument();

    rerender(
      <KnowledgeSources
        knowledgeReads={[{ id: "kr_unstruct", serverId: "ext", tool: "custom_search", status: "unstructured" }]}
      />,
    );
    expect(screen.getByText("Unstructured content was retrieved, but no cited documents were marked")).toBeInTheDocument();

    const { container } = render(
      <ArtifactPreview
        artifact={{
          id: "art-scoped",
          name: "scoped.md",
          attempt: 1,
          mimeType: "text/markdown",
          content: "Only the second one is cited [[knowledge:ev_aaa_1]].",
        }}
        knowledgeReads={[
          {
            id: "kr_s",
            attempt: 1,
            serverId: "agentflow-knowledge",
            tool: "search_knowledge",
            status: HIT,
            cited: true,
            evidences: [
              { id: "ev_other_art", documentId: "d-other", title: "Other doc.md", cited: true },
              { id: "ev_aaa_1", documentId: "wk::doc1", sourceName: "Engineering standards", title: "Deployment guide.md", locator: "#chunk-2", cited: true },
            ],
          },
          { id: "kr_retry", attempt: 2, tool: "search_knowledge", status: "empty" },
        ]}
      />,
    );
    expect(screen.getByText("Artifact sources")).toBeInTheDocument();
    expect(screen.getByText("1 used · 2 retrieved or read")).toBeInTheDocument();
    expect(container.querySelectorAll(".knowledge-doc-row.is-used-row")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Citation [1] Deployment guide.md" }));
    expect(container.querySelectorAll(".knowledge-doc-row.is-used-row")).toHaveLength(1);
    expect(container.querySelector(".knowledge-doc-row.is-used-row")).toHaveTextContent("Deployment guide.md");
    expect(screen.getByText("Retrieved only · not used")).toBeInTheDocument();
    expect(container.querySelector('.knowledge-doc-row[data-cite-index="1"]')).toHaveClass("is-highlighted");
    const copyBtn = screen.getByRole("button", { name: "Copy content" });
    expect(copyBtn).toBeInTheDocument();
  });

  test("ReplyTimeline narration, SopRunPanel live citations, and activityFace/activityTarget work", async () => {
    expect(activityFace({ kind: "tool", tool: "mcp__knowledge__kb_fetch" }).kind).toBe("read");
    expect(activityFace({ kind: "tool", tool: "mcp__knowledge__search_knowledge" }).kind).toBe("search");
    expect(
      activityTarget({ kind: "tool", tool: "mcp__knowledge__read_document", detail: '{"knowledge_id":"wk::doc-xyz"}' }),
    ).toBe("wk::doc-xyz");

    const summary = buildKnowledgeSummary(sampleReads, ["Found the standard first [[knowledge:ev_aaa_1]]"]);
    render(
      <ReplyTimeline
        steps={[
          { id: "s1", kind: "text", text: "Found the standard first [[knowledge:ev_aaa_1]]" },
          { id: "s2", kind: "tool", tool: "search_knowledge", finishedAt: "2026-01-01T00:00:01Z" },
        ]}
        live
        knowledgeReads={sampleReads}
        knowledgeSummary={summary}
      />,
    );
    expect(screen.getByRole("button", { name: "Citation [1] Deployment guide.md" })).toBeInTheDocument();

    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        events: [
          { sequence: 1, nodeId: "n1", category: "output", phase: "finish", message: "Draft cites [[knowledge:ev_live_1]]" },
        ],
        hasMore: false,
        nextAfter: 1,
      }),
    }));
    try {
      const liveRun = {
        id: "run-live-1",
        status: "running",
        workflowSnapshot: { name: "Demo", nodes: [{ id: "n1", name: "Node 1", type: "agent" }], edges: [] },
        nodes: {
          n1: {
            nodeId: "n1",
            status: "running",
            attempt: 1,
            knowledgeReads: [
              {
                id: "kr_live",
                attempt: 1,
                serverId: "agentflow-knowledge",
                tool: "search_knowledge",
                status: "hit",
                evidences: [
                  { id: "ev_live_1", documentId: "d-live", title: "Live standard.md", locator: "#chunk-0", cited: false },
                ],
              },
            ],
          },
        },
        artifacts: [],
      };
      render(<SopRunPanel runs={[liveRun]} embedded selectedNodeId="n1" onSelectNode={() => {}} />);
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Citation [1] Live standard.md" })).toBeInTheDocument();
      });
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  test("KnowledgeSources honors backend readFull flag for custom MCP read tools like get_content", () => {
    const tencentReads = [
      {
        id: "kr_td_read",
        serverId: "kb_53e7dad4dd0e",
        tool: "get_content",
        status: HIT,
        readFull: true,
        cited: true,
        evidences: [
          {
            id: "ev_td_1",
            documentId: "doc_td_123",
            fileName: "Release process standard.docx",
            cited: true,
          },
        ],
      },
    ];
    const summary = buildKnowledgeSummary(tencentReads, ["See [[knowledge:ev_td_1]]"]);
    expect(summary.usedDocs).toHaveLength(1);
    expect(summary.usedDocs[0].label).toBe("Release process standard.docx");
    expect(summary.usedDocs[0].readFull).toBe(true);
  });
});
