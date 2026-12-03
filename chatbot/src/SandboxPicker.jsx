import React, { useEffect, useRef, useState } from "react";
import { SelectMenu } from "./ui";
import HarnessIcon from "./HarnessIcon";
import "./sandbox-picker.css";
import { lfT } from "./i18n.js";

const SANDBOX_KINDS = ["docker", "native"];
const SANDBOX_KIND_LABELS = {
  docker: "Docker",
  native: lfT("系统轻量隔离", "Lightweight OS isolation"),
};

export function sandboxDriverPresentation(driver) {
  if (driver === "" || driver === "docker") return { label: SANDBOX_KIND_LABELS.docker, icon: "sandbox-container" };
  if (["native", "seatbelt", "bwrap"].includes(driver)) return { label: SANDBOX_KIND_LABELS.native, icon: "sandbox-shield" };
  return { label: driver || lfT("未知类型", "Unknown type"), icon: "terminal" };
}

function sandboxKind(sandbox) {
  return !sandbox.driver || sandbox.driver === "docker" ? "docker" : "native";
}

export function conversationSandboxOptions(sandboxes, project, selected = "") {
  const available = (sandboxes || [])
    .filter((s) => s.projectId === project?.id || s.shared)
    .sort((a, b) => SANDBOX_KINDS.indexOf(sandboxKind(a)) - SANDBOX_KINDS.indexOf(sandboxKind(b)));
  const options = [
    { value: "", label: lfT("由 Agent 选择", "Chosen by the agent") },
    ...available.map((s) => ({ value: s.id, label: s.name || s.id, kind: sandboxKind(s) })),
  ];
  if (selected && !available.some((s) => s.id === selected)) {
    options.push({
      value: selected,
      label: lfT(`环境已不可用 · ${selected}`, `Environment unavailable · ${selected}`),
      disabled: true,
    });
  }
  return options;
}

export default function SandboxPicker({ chat, onCreate }) {
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const disabled = !!(
    chat.busy ||
    chat.sandboxBusy ||
    chat.readOnly
  );
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  if (!chat.projectId) return null;
  if (chat.sandboxLocked) {
    return (
      <span
        className="sandbox-context sandbox-fixed"
        title={lfT("任务会话使用任务的运行环境。", "A task conversation uses the task's environment.")}
      >
        <HarnessIcon name="lock" size={12} interactive={false} />
        <span>{chat.workspaceSandbox?.name || lfT("任务运行环境", "Task environment")}</span>
      </span>
    );
  }
  const project = chat.projects.find((p) => p.id === chat.projectId);
  const options = conversationSandboxOptions(
    chat.sandboxes,
    project,
    chat.sandboxProfileId,
  );
  const label =
    options.find((o) => o.value === chat.sandboxProfileId)?.label ||
    options[0].label;
  const menuOptions = options
    .filter((o) => !o.disabled)
    .map((o) => ({
      id: o.value,
      label: o.label,
      description: o.value ? SANDBOX_KIND_LABELS[o.kind] : lfT("按 AI 助手设置里倾向的沙箱和任务需要自动选择", "Picks automatically from the sandbox preferred in AI assistant settings and what the task needs"),
      icon: o.value ? "terminal" : "folder",
    }));
  return (
    <span className="menu-anchor sandbox-context" title={label}>
      <button
        ref={trigger}
        type="button"
        className="context-pill sandbox-picker"
        aria-label={lfT(`运行环境：${label}`, `Environment: ${label}`)}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <HarnessIcon name="terminal" size={13} interactive={false} />
        <span>{label}</span>
        <HarnessIcon name="chevron-down" size={12} interactive={false} />
      </button>
      <SelectMenu
        open={open}
        label={lfT("沙箱", "Sandbox")}
        value={chat.sandboxProfileId || ""}
        options={menuOptions}
        onSelect={(id) => void chat.selectSandbox(id)}
        onClose={() => setOpen(false)}
        anchorRef={trigger}
        searchable
        actions={
          onCreate
            ? [
                {
                  id: "new-sandbox",
                  label: lfT("新增沙箱", "Add sandbox"),
                  icon: "plus",
                  onSelect: onCreate,
                },
              ]
            : []
        }
      />
    </span>
  );
}
