import { elapsedSeconds, formatElapsed } from "./api.js";
import { replyEngineLabel } from "./engines.js";
import { lfT } from "./i18n.js";

export const NOT_REPORTED = lfT("未上报", "Not reported");

const pad = (n) => String(n).padStart(2, "0");

function validDate(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) && date.getFullYear() > 1970
    ? date
    : null;
}

export function fullTime(value) {
  const date = validDate(value);
  return date
    ? `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
    : NOT_REPORTED;
}

/**
 * When a message was sent. Questions saved before the server stamped them
 * fall back to the moment their reply started, which is when they were sent.
 */
export function messageSentAt(messages, index) {
  const message = messages?.[index];
  if (!message) return null;
  const own = validDate(message.createdAt);
  if (own) return own;
  if (message.role !== "user") return null;
  const reply = messages[index + 1];
  return reply?.role === "assistant" ? validDate(reply.startedAt) : null;
}

/** Short label: 14:05 today, 10-31 14:05 this year, 2025-12-01 14:05 before. */
export function messageTimeLabel(date, now = new Date()) {
  if (!date) return "";
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  )
    return time;
  const day = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return date.getFullYear() === now.getFullYear()
    ? `${day} ${time}`
    : `${date.getFullYear()}-${day} ${time}`;
}

export const formatTokens = (n) =>
  Math.max(0, Number(n) || 0).toLocaleString("en-US");

const tokenParts = [
  ["input", lfT("输入", "Input"), "inputTokens"],
  ["output", lfT("输出", "Output"), "outputTokens"],
  ["cacheRead", lfT("缓存读", "Cache read"), "cacheReadTokens"],
  ["cacheWrite", lfT("缓存写", "Cache write"), "cacheWriteTokens"],
];

/** Card fields for one saved assistant reply; missing data reads "Not reported". */
export function messageInfo(message = {}, sessionExecutor = "") {
  const seconds = elapsedSeconds(message.startedAt, message.createdAt);
  const model = String(message.model || "").trim();
  const tool = replyEngineLabel(model, sessionExecutor, message.speakerAgentId);
  const rows = [
    {
      key: "time",
      label: lfT("时间", "Time"),
      value: fullTime(message.startedAt || message.createdAt),
    },
    {
      key: "agent",
      label: "Agent",
      value: String(message.speakerName || "").trim() || lfT("主 Bot", "Main bot"),
    },
    { key: "tool", label: lfT("编码工具", "Coding tool"), value: tool || NOT_REPORTED },
    { key: "model", label: lfT("模型", "Model"), value: model || NOT_REPORTED },
    {
      key: "elapsed",
      label: lfT("用时", "Duration"),
      value: seconds === null ? NOT_REPORTED : formatElapsed(seconds),
    },
  ].map((row) => ({ ...row, missing: row.value === NOT_REPORTED }));
  const usage =
    message.usage && typeof message.usage === "object" ? message.usage : null;
  const tokens = usage
    ? tokenParts.map(([key, label, field]) => {
        const value = Math.max(0, Number(usage[field]) || 0);
        return {
          key,
          label,
          value,
          text: formatTokens(value),
          zero: value === 0,
        };
      })
    : [];
  const total = usage
    ? tokens.reduce((sum, part) => sum + part.value, 0)
    : null;
  return {
    rows,
    tokens,
    total,
    totalText: total === null ? NOT_REPORTED : formatTokens(total),
  };
}
