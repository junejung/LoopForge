import React, { useEffect, useRef, useState } from "react";
import { api, sessionPath } from "./api.js";
import HarnessIcon from "./HarnessIcon";
import { CredentialAction } from "./ui";
import { CLIInstallAction } from "./cli-install.jsx";
import "./generation-diagnostics.css";
import { lfLocale, lfT } from "./i18n.js";

const phases = {
  setup: lfT("启动与配置", "Startup and configuration"),
  execution: lfT("CLI 执行", "CLI execution"),
  protocol: lfT("结果解析", "Result parsing"),
  provider: lfT("模型服务", "Model service"),
  connection: lfT("连接模型服务", "Model service connection"),
  server: lfT("平台服务", "Platform service"),
  orchestration: lfT("对话处理", "Conversation handling"),
};
const statuses = {
  running: lfT("执行中", "Running"),
  completed: lfT("已完成", "Completed"),
  failed: lfT("失败", "Failed"),
  cancelled: lfT("已停止", "Stopped"),
  interrupted: lfT("已中断", "Interrupted"),
  unfinished: lfT("未完成", "Unfinished"),
};
const processStates = {
  not_started: lfT("未启动", "Not started"),
  running: lfT("运行中", "Running"),
  start_failed: lfT("启动失败", "Failed to start"),
  exited: lfT("已退出", "Exited"),
  unknown_after_interruption: lfT("中断后未知", "Unknown after interruption"),
};
const toolSources = {
  gateway: lfT("平台网关", "Platform gateway"),
  cli: lfT("CLI 协议", "CLI protocol"),
};
const time = (value) =>
  value ? new Date(value).toLocaleString(lfLocale(), { hour12: false }) : "—";

async function copyText(text) {
  if (navigator.clipboard?.writeText)
    return navigator.clipboard.writeText(text);
  const input = document.createElement("textarea");
  input.value = text;
  input.style.position = "fixed";
  input.style.opacity = "0";
  document.body.append(input);
  try {
    input.select();
    if (!document.execCommand("copy"))
      throw new Error(lfT("请手动选择诊断内容复制", "Select the diagnostics manually and copy them"));
  } finally {
    input.remove();
  }
}

function DiagnosticEvent({ event, label }) {
  return (
    <div className="diagnostic-event">
      <div>
        {label ? <strong>{label}</strong> : null}
        <code>{event.kind}</code>
        {event.statusCode ? (
          <span>HTTP {event.statusCode}</span>
        ) : null}
        {event.code ? <code>{event.code}</code> : null}
        {event.retryable != null ? (
          <span>{event.retryable ? lfT("可重试", "Retryable") : lfT("不可重试", "Not retryable")}</span>
        ) : null}
      </div>
      {event.message ? <pre>{event.message}</pre> : null}
      {event.requestId ? (
        <p>
          Request ID <code>{event.requestId}</code>
        </p>
      ) : null}
      {event.traceId ? (
        <p>
          Trace ID <code>{event.traceId}</code>
        </p>
      ) : null}
    </div>
  );
}

export default function GenerationDiagnostics({
  sessionId,
  generationId,
  failure,
  onCLIInstall,
  compact = false,
  readOnly = false,
}) {
  const [open, setOpen] = useState(false);
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const identity = `${sessionId}/${generationId}`;
  const current = useRef(identity);
  current.current = identity;
  useEffect(() => {
    setOpen(false);
    setReport(null);
    setNotice("");
    setError("");
    setLoading(false);
  }, [identity]);
  // Read-only viewers (shared conversation links) cannot read the report, so
  // they only see the fixed failure summary without detail actions.
  if (!sessionId || !generationId || (readOnly && compact)) return null;
  const path = `${sessionPath(sessionId)}/generations/${encodeURIComponent(generationId)}/diagnostics`;

  async function load() {
    setLoading(true);
    setError("");
    setNotice("");
    try {
      const data = await api(path);
      if (current.current !== identity) return null;
      setReport(data);
      return data;
    } catch (e) {
      if (current.current === identity)
        setError(e.message || lfT("读取诊断信息失败，请重试", "Could not load the diagnostics. Try again"));
      return null;
    } finally {
      if (current.current === identity) setLoading(false);
    }
  }
  async function toggle() {
    setOpen(!open);
    if (!open) await load();
  }
  async function copy() {
    const data = await load();
    if (!data) return;
    try {
      await copyText(JSON.stringify(data, null, 2));
      if (current.current === identity) setNotice(lfT("已复制诊断信息", "Diagnostics copied"));
    } catch {
      if (current.current === identity)
        setError(lfT("复制失败，请下载诊断文件或手动复制详情", "Copy failed. Download the diagnostics file or copy the details manually"));
    }
  }
  const shown = failure || report?.failure;
  const lastAttempt = report?.status === "failed" ? report.attempts?.at(-1) : null;
  const providerEvent = lastAttempt?.status === "failed" && lastAttempt.events?.findLast(
    (event) =>
      event.statusCode >= 400 && event.statusCode <= 599 &&
      /error|fail/.test(event.kind) && event.message &&
      (!shown?.statusCode || event.statusCode === shown.statusCode),
  );
  return (
    <section
      className={`generation-diagnostics${compact ? " compact" : " failure"}`}
      aria-label={failure ? lfT("本轮失败诊断", "Diagnostics for this failed turn") : lfT("本轮诊断信息", "Diagnostics for this turn")}
    >
      {!compact && shown ? (
        <>
          <div className="diagnostic-heading">
            <HarnessIcon name="warning" size={17} aria-hidden="true" />
            <strong>{shown.message}</strong>
            <code>{shown.code}</code>
          </div>
          {shown.suggestion ? (
            <p className="diagnostic-suggestion">{shown.suggestion}</p>
          ) : null}
          <CredentialAction text={shown.message} />
          <CLIInstallAction text={shown.message} onResult={onCLIInstall} />
        </>
      ) : null}
      {readOnly ? null : (
        <div className="diagnostic-actions">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            disabled={loading}
          >
            <HarnessIcon
              name={open ? "chevron-down" : "chevron-right"}
              size={14}
              aria-hidden="true"
            />
            {compact ? lfT("诊断信息", "Diagnostics") : lfT("查看详情", "View details")}
          </button>
          {!compact || open ? (
            <>
              <button type="button" onClick={copy} disabled={loading}>
                <HarnessIcon name="copy" size={14} aria-hidden="true" />
                {lfT("复制诊断", "Copy diagnostics")}
              </button>
              <a href={`${path}?download=1`} download>
                <HarnessIcon name="download" size={14} aria-hidden="true" />
                {lfT("下载诊断", "Download diagnostics")}
              </a>
            </>
          ) : null}
          {loading ? (
            <span role="status">{lfT("读取中…", "Loading...")}</span>
          ) : notice ? (
            <span role="status">{notice}</span>
          ) : null}
        </div>
      )}
      {error ? (
        <p className="diagnostic-fetch-error" role="alert">
          {error}
        </p>
      ) : null}
      {!readOnly && open && report ? (
        <div className="diagnostic-details">
          {providerEvent ? <DiagnosticEvent event={providerEvent} label={lfT("最近一次模型服务错误", "Latest model service error")} /> : null}
          {report.assessment ? (
            <div className="diagnostic-assessment">
              <strong>{report.assessment.summary}</strong>
              {report.assessment.evidence?.length ? (
                <ul className="diagnostic-list">
                  {report.assessment.evidence.map((item, i) => (
                    <li key={i}>{item}</li>
                  ))}
                </ul>
              ) : null}
              {report.assessment.unknowns?.length ? (
                <p className="diagnostic-subnote">
                  {lfT("边界说明：", "Limits: ")}{report.assessment.unknowns.join(" ")}
                </p>
              ) : null}
              {report.assessment.nextSteps?.length ? (
                <p className="diagnostic-subnote">
                  {lfT("排查建议：", "Suggested checks: ")}{report.assessment.nextSteps.join(" ")}
                </p>
              ) : null}
            </div>
          ) : null}
          <dl className="diagnostic-meta">
            <dt>{lfT("诊断编号", "Diagnostic ID")}</dt>
            <dd>
              <code>{report.generationId}</code>
            </dd>
            <dt>{lfT("状态", "Status")}</dt>
            <dd>{statuses[report.status] || report.status}</dd>
            <dt>{lfT("开始时间", "Started")}</dt>
            <dd>{time(report.startedAt)}</dd>
            {report.termination ? (
              <>
                <dt>{lfT("结束原因", "Ended because")}</dt>
                <dd>
                  <code>{report.termination.code}</code> ·{" "}
                  {report.termination.message}
                </dd>
              </>
            ) : null}
            {shown?.phase ? (
              <>
                <dt>{lfT("失败阶段", "Failed at")}</dt>
                <dd>{phases[shown.phase] || shown.phase}</dd>
              </>
            ) : null}
            {report.environment ? (
              <>
                <dt>{lfT("运行实例", "Instance")}</dt>
                <dd>
                  <code>{report.environment.instanceId}</code> ·{" "}
                  {report.environment.platformVersion}
                  {report.environment.revision
                    ? ` (${report.environment.revision.slice(0, 8)})`
                    : ""}{" "}
                  · {report.environment.os}/{report.environment.arch}
                </dd>
              </>
            ) : null}
          </dl>
          {(report.attempts || []).map((attempt, index) => {
            const proc = attempt.process;
            const lastOut = proc?.lastStdoutAt || proc?.lastStderrAt;
            return (
              <div className="diagnostic-attempt" key={attempt.id}>
                <div className="diagnostic-attempt-heading">
                  <strong>
                    {lfT("调用", "Call")} {attempt.id?.split("/").at(-1) || index + 1} ·{" "}
                    {attempt.engine}
                    {attempt.cliVersion ? ` v${attempt.cliVersion.replace(/^v/i, "")}` : ""}
                  </strong>
                  <span>{attempt.model}</span>
                  <span>{statuses[attempt.status] || attempt.status}</span>
                  {attempt.exitCode != null ? (
                    <code>{lfT("退出码", "Exit code")} {attempt.exitCode}</code>
                  ) : null}
                </div>
                <p className="diagnostic-attempt-meta">
                  {attempt.resume ? lfT("恢复会话", "Resumed session") : lfT("新会话", "New session")} ·{" "}
                  {phases[attempt.phase] || attempt.phase} ·{" "}
                  {time(attempt.startedAt)}
                  {attempt.endpoint ? ` · ${attempt.endpoint}` : ""}
                  {attempt.protocol ? ` (${attempt.protocol})` : ""}
                </p>
                {proc ? (
                  <p className="diagnostic-attempt-meta">
                    {attempt.status === "completed" && proc.state === "not_started"
                      ? lfT("未记录进程启动信息", "No process start information recorded")
                      : lfT(`进程：${processStates[proc.state] || proc.state}`, `Process: ${processStates[proc.state] || proc.state}`)}
                    {proc.pid ? ` · PID ${proc.pid}` : ""}
                    {proc.signal ? lfT(` · 信号 ${proc.signal}`, ` · Signal ${proc.signal}`) : ""}
                    {proc.state !== "not_started" ? lfT(` · 输出 ${proc.stdoutLines || 0}/${proc.stderrLines || 0} 行`, ` · Output ${proc.stdoutLines || 0}/${proc.stderrLines || 0} lines`) : ""}
                    {lastOut ? lfT(` · 最近输出 ${time(lastOut)}`, ` · Last output ${time(lastOut)}`) : ""}
                  </p>
                ) : null}
                {attempt.firstError && report.dropped?.protocolEvents > 0 ? (
                  <div className="diagnostic-event">
                    <div>
                      <strong>{lfT("首次异常", "First error")}</strong>
                      <code>{attempt.firstError.kind}</code>
                      {attempt.firstError.statusCode ? (
                        <span>HTTP {attempt.firstError.statusCode}</span>
                      ) : null}
                    </div>
                    {attempt.firstError.message ? (
                      <pre>{attempt.firstError.message}</pre>
                    ) : null}
                  </div>
                ) : null}
                {attempt.error ? (
                  <pre className="diagnostic-excerpt">{attempt.error}</pre>
                ) : null}
                {(attempt.events || []).map((event, i) =>
                  event === providerEvent ? null : <DiagnosticEvent key={i} event={event} />,
                )}
                {attempt.firstStderr?.length &&
                report.dropped?.stderrLines > 0 ? (
                  <details className="diagnostic-stderr">
                    <summary>
                      {lfT(`CLI 起始输出 · 前 ${attempt.firstStderr.length} 行`, `CLI startup output · first ${attempt.firstStderr.length} lines`)}
                    </summary>
                    <pre>{attempt.firstStderr.join("\n")}</pre>
                  </details>
                ) : null}
                {attempt.stderr?.length ? (
                  <details className="diagnostic-stderr">
                    <summary>
                      {lfT(`CLI 错误输出 · 最近 ${attempt.stderr.length} 行`, `CLI error output · last ${attempt.stderr.length} lines`)}
                    </summary>
                    <pre>{attempt.stderr.join("\n")}</pre>
                  </details>
                ) : null}
              </div>
            );
          })}
          {report.tools?.length ? (
            <details
              className="diagnostic-stderr"
              open={report.tools.some((t) => t.status !== "completed")}
            >
              <summary>{lfT(`工具与网关调用 · ${report.tools.length} 次`, `Tool and gateway calls · ${report.tools.length}`)}</summary>
              <div className="diagnostic-tools">
                {report.tools.map((tool, i) => (
                  <div className="diagnostic-event" key={`${tool.id}-${i}`}>
                    <div>
                      <code>{tool.name}</code>
                      <span>{toolSources[tool.source] || tool.source}</span>
                      <span>{statuses[tool.status] || tool.status}</span>
                      {tool.exitCode != null ? (
                        <code>{lfT("退出码", "Exit code")} {tool.exitCode}</code>
                      ) : null}
                    </div>
                    {tool.error ? <pre>{tool.error}</pre> : null}
                    {tool.requestId ? (
                      <p>
                        Request ID <code>{tool.requestId}</code>
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            </details>
          ) : null}
          {report.timeline?.length ? (
            <details className="diagnostic-stderr">
              <summary>{lfT(`执行时间线 · ${report.timeline.length} 条记录`, `Execution timeline · ${report.timeline.length} ${report.timeline.length === 1 ? "entry" : "entries"}`)}</summary>
              <pre>
                {report.timeline
                  .map(
                    (e) =>
                      `[${time(e.at)}] (${e.source || "cli"}) ${e.kind}${e.tool ? ` ${e.tool}` : ""}${e.code ? ` [${e.code}]` : ""}${e.message ? ` — ${e.message}` : ""}`,
                  )
                  .join("\n")}
              </pre>
            </details>
          ) : null}
          {report.error &&
          !report.attempts?.some((attempt) => attempt.error) ? (
            <pre className="diagnostic-excerpt">{report.error}</pre>
          ) : null}
          {!report.attempts?.length && !report.error ? (
            <p className="diagnostic-note">{lfT("尚未记录 CLI 调用详情。", "No CLI call details recorded yet.")}</p>
          ) : null}
          <p className="diagnostic-note">
            {lfT("已脱敏，包含有限的执行现场与错误片段。Request / Trace ID 仅在 CLI 或上游实际返回时显示。", "Redacted; includes a limited amount of execution context and error excerpts. Request and trace IDs appear only when the CLI or upstream actually returned them.")}
            {report.truncated ? lfT("部分记录已按大小限制截断。", " Some records were truncated to fit the size limit.") : ""}
          </p>
          {report.status === "running" ? (
            <button
              type="button"
              className="diagnostic-refresh"
              onClick={load}
              disabled={loading}
            >
              {lfT("刷新诊断", "Refresh diagnostics")}
            </button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
