import React, { useEffect, useMemo, useRef, useState } from "react";
import HarnessIcon from "./HarnessIcon";
import { buildKnowledgeSummary } from "./knowledge-citations.js";
import { lfT } from "./i18n.js";

const DEFAULT_REF_LIMIT = 6;

function formatDocMeta(doc, useCitedLocators = false) {
  const source = doc.sourceName || doc.sourceId;
  const locators = useCitedLocators
    ? doc.citedLocators?.length
      ? doc.citedLocators
      : doc.locators
    : doc.locators;
  const parts = [];
  if (source && source !== doc.label) parts.push(lfT(`知识库：${source}`, `Knowledge base: ${source}`));
  if (locators?.length) parts.push(lfT(`片段：${locators.join("、")}`, `Passages: ${locators.join(", ")}`));
  return parts.join(" · ");
}

function docStatusLabel(doc) {
  if (doc.used) return lfT(`[${doc.citeIndex}] 已用于回答`, `[${doc.citeIndex}] Used in the answer`);
  if (doc.readFull) return lfT("已读正文 · 未引用", "Read in full · not cited");
  return lfT("仅检索未采用", "Retrieved only · not used");
}

function docStatusClass(doc) {
  if (doc.used) return "is-used";
  if (doc.readFull) return "is-read";
  return "is-retrieved";
}

function emptyUsedMessage({
  allContentFailed,
  hasUnstructuredOnly,
  referencedCount,
  hasCatalogOnly,
}) {
  if (allContentFailed) return lfT("知识库检索调用失败，未能获取可用文档", "The knowledge base search failed, so no documents were retrieved");
  if (referencedCount > 0) {
    return lfT("未显式标注具体引用文档（以下为本轮检索/读取的候选文档）", "No specific cited documents were marked (below are the candidate documents retrieved or read this turn)");
  }
  if (hasUnstructuredOnly) {
    return lfT("已检索到非结构化内容，未显式标注引用文档", "Unstructured content was retrieved, but no cited documents were marked");
  }
  if (hasCatalogOnly) return lfT("仅执行了知识库目录查询，未读取具体文档", "Only a knowledge base catalog query ran; no specific documents were read");
  return lfT("本次检索未命中可用文档", "This search found no usable documents");
}

export default function KnowledgeSources({
  knowledgeReads = [],
  text = "",
  summary: precomputedSummary = null,
  highlightedIndex = null,
  containerRef = null,
  title = lfT("知识库来源", "Knowledge base sources"),
  usedLabel = lfT("实际用于回答", "Used in the answer"),
  defaultOpen = false,
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [expandedRefs, setExpandedRefs] = useState(false);
  const localRef = useRef(null);
  const setSectionRef = (node) => {
    localRef.current = node;
    if (typeof containerRef === "function") {
      containerRef(node);
    } else if (containerRef && typeof containerRef === "object") {
      containerRef.current = node;
    }
  };
  const summary = useMemo(
    () => precomputedSummary || buildKnowledgeSummary(knowledgeReads, [text]),
    [precomputedSummary, knowledgeReads, text],
  );

  useEffect(() => {
    if (highlightedIndex != null) {
      setOpen(true);
    }
  }, [highlightedIndex]);

  useEffect(() => {
    if (!open || highlightedIndex == null) return;
    const row = localRef.current?.querySelector?.(
      `[data-cite-index="${highlightedIndex}"]`,
    );
    row?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }, [open, highlightedIndex]);

  if (!Array.isArray(knowledgeReads) || knowledgeReads.length === 0) {
    return null;
  }

  const {
    usedDocs,
    referencedDocs,
    hasCatalogOnly,
    allContentFailed,
    hasUnstructuredOnly,
  } = summary;
  const visibleRefs = expandedRefs
    ? referencedDocs
    : referencedDocs.slice(0, DEFAULT_REF_LIMIT);
  const hiddenCount = Math.max(0, referencedDocs.length - DEFAULT_REF_LIMIT);

  return (
    <section
      className={`knowledge-sources ${open ? "is-open" : "is-collapsed"}`}
      aria-label={title}
      ref={setSectionRef}
    >
      <button
        type="button"
        className="knowledge-sources-head knowledge-sources-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="knowledge-sources-title">
          <span
            className={`knowledge-sources-chevron ${open ? "is-open" : ""}`}
            aria-hidden="true"
          >
            ▸
          </span>
          <HarnessIcon name="layers" size={13} interactive={false} />
          <span>{title}</span>
        </span>
        <span className="knowledge-sources-counts">
          {lfT(`实际使用 ${usedDocs.length} 篇 · 检索读取 ${referencedDocs.length} 篇`, `${usedDocs.length} used · ${referencedDocs.length} retrieved or read`)}
        </span>
      </button>

      {open ? (
        <div className="knowledge-sources-drawer">
          <div className="knowledge-sources-group">
            <div className="knowledge-sources-label">{usedLabel}</div>
            {usedDocs.length > 0 ? (
              <ol className="knowledge-doc-list">
                {usedDocs.map((doc) => {
                  const meta = formatDocMeta(doc, true);
                  return (
                    <li
                      key={doc.key}
                      className={`knowledge-doc-row is-used-row ${
                        highlightedIndex === doc.citeIndex
                          ? "is-highlighted"
                          : ""
                      }`}
                      data-cite-index={doc.citeIndex}
                    >
                      <span className="knowledge-doc-index">
                        [{doc.citeIndex}]
                      </span>
                      <span className="knowledge-doc-main">
                        <span className="knowledge-doc-name" title={doc.label}>
                          <HarnessIcon
                            name="doc"
                            size={12}
                            interactive={false}
                          />
                          <span>{doc.label}</span>
                        </span>
                        {meta ? (
                          <span className="knowledge-doc-meta" title={meta}>
                            {meta}
                          </span>
                        ) : null}
                      </span>
                      {doc.readFull ? (
                        <span className="knowledge-doc-tag is-read">
                          {lfT("已读正文", "Read in full")}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            ) : (
              <p className="knowledge-sources-empty">
                {emptyUsedMessage({
                  allContentFailed,
                  hasUnstructuredOnly,
                  referencedCount: referencedDocs.length,
                  hasCatalogOnly,
                })}
              </p>
            )}
          </div>

          {referencedDocs.length > 0 ? (
            <div className="knowledge-sources-group">
              <div className="knowledge-sources-label">
                {lfT(`本轮检索/读取文档（${referencedDocs.length}）`, `Documents retrieved or read this turn (${referencedDocs.length})`)}
              </div>
              <ul className="knowledge-doc-list">
                {visibleRefs.map((doc) => {
                  const meta = formatDocMeta(doc, false);
                  return (
                    <li key={doc.key} className="knowledge-doc-row">
                      <span className="knowledge-doc-main">
                        <span className="knowledge-doc-name" title={doc.label}>
                          <HarnessIcon
                            name="doc"
                            size={12}
                            interactive={false}
                          />
                          <span>{doc.label}</span>
                        </span>
                        {meta ? (
                          <span className="knowledge-doc-meta" title={meta}>
                            {meta}
                          </span>
                        ) : null}
                      </span>
                      <span
                        className={`knowledge-doc-tag ${docStatusClass(doc)}`}
                      >
                        {docStatusLabel(doc)}
                      </span>
                    </li>
                  );
                })}
              </ul>
              {hiddenCount > 0 ? (
                <button
                  type="button"
                  className="knowledge-sources-more"
                  onClick={() => setExpandedRefs((v) => !v)}
                >
                  {expandedRefs ? lfT("收起", "Collapse") : lfT(`展开其余 ${hiddenCount} 篇`, `Show ${hiddenCount} more`)}
                </button>
              ) : null}
            </div>
          ) : null}

          <details className="knowledge-reads knowledge-reads-trace">
            <summary>{lfT("检索调用明细", "Search call details")} · {knowledgeReads.length}</summary>
            {knowledgeReads.map((read) => {
              const citedEvs = (read.evidences || []).filter((ev) => ev.cited);
              const evText = citedEvs.length
                ? lfT(`引用 ${citedEvs.length} 条`, `${citedEvs.length} cited`)
                : read.evidences?.length
                  ? lfT(`命中 ${read.evidences.length} 条`, `${read.evidences.length} matched`)
                  : read.targets?.length
                    ? lfT(`命中：${read.targets.join("、")}`, `Matched: ${read.targets.join(", ")}`)
                    : "";
              return (
                <p key={read.id}>
                  {[
                    read.serverId,
                    read.query ? `${read.tool} ("${read.query}")` : read.tool,
                    evText,
                    read.status,
                    read.cited ? lfT("回答已引用", "Cited in the answer") : "",
                    read.warning,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              );
            })}
          </details>
        </div>
      ) : null}
    </section>
  );
}
