import React, { useEffect, useRef, useState } from "react";
import HarnessIcon from "./HarnessIcon";
import { SelectMenu } from "./ui";
import { executionLocked } from "./execution-target";
import { sandboxDriverPresentation } from "./SandboxPicker";
import "./execution-machine-picker.css";
import { lfT } from "./i18n.js";

export default function ExecutionMachinePicker({ chat, onManage }) {
  const trigger = useRef(null);
  const [open, setOpen] = useState(false);
  const locked = executionLocked(chat.session);
  const disabled = !!(
    chat.busy ||
    chat.machineSaving ||
    chat.readOnly ||
    chat.local ||
    !chat.user ||
    chat.user.isGuest
  );
  useEffect(() => {
    if (disabled || locked) setOpen(false);
  }, [disabled, locked]);

  const execution = chat.session?.executionTarget;
  const runnerId = locked
    ? execution?.pool === "cloud"
      ? ""
      : execution?.runnerId || ""
    : chat.defaultRunnerId || "";
  const machine = chat.machines?.find((row) => row.id === runnerId);
  const known = locked ? !!execution : chat.machinesReady;
  const loadError = locked ? "" : chat.machineError;
  const label = !known
    ? loadError
      ? lfT("执行机器加载失败", "Failed to load runners")
      : lfT("加载执行机器…", "Loading runners...")
    : runnerId
      ? machine?.name || runnerId
      : lfT("LoopForge 云端", "LoopForge cloud");
  const online =
    known &&
    (runnerId
      ? machine?.status === "online"
      : chat.cloudPool?.configured
        ? chat.cloudPool.online > 0
        : true);
  const location = !known ? "" : runnerId ? lfT("由 Runner 在所选机器上执行", "Runs on the selected machine through its runner") : lfT("由平台托管的执行环境运行", "Runs in an environment hosted by the platform");
  const title = locked
    ? loadError || lfT(`${location}。会话已绑定到 ${label}。`, `${location}. This conversation is bound to ${label}.`)
    : chat.machineError || (location ? lfT(`${location}。`, `${location}. `) : "") + lfT("发送首条消息后固定执行位置。", "The location is fixed once you send the first message.");
  const sandbox = chat.workspaceSandbox;
  const sandboxType = sandboxDriverPresentation(sandbox?.driver);
  const sandboxLabel = sandbox?.id ? `${sandboxType.label}-${sandbox.id}` : "";

  if (locked)
    return (
      <span className={`machine-context machine-fixed${sandboxLabel ? " has-sandbox" : ""}`}>
        <span className="machine-name" title={title}>
          <HarnessIcon name="server" size={13} interactive={false} />
          <span>{label}</span>
          <HarnessIcon name="lock" size={11} interactive={false} />
        </span>
        {sandboxLabel ? (
          <span
            className="machine-sandbox"
            title={sandboxLabel}
          >
            <HarnessIcon name={sandboxType.icon} size={13} interactive={false} />
            <span>{sandbox.id}</span>
          </span>
        ) : null}
      </span>
    );

  const options = chat.machinesReady
    ? [
        {
          id: "",
          label: lfT("LoopForge 云端", "LoopForge cloud"),
          icon: "server",
          description:
            chat.cloudPool?.configured && !chat.cloudPool.online
              ? lfT("暂无在线机器", "No machines online")
              : lfT("由平台分配和托管", "Assigned and hosted by the platform"),
        },
        ...(chat.availableMachines || []).map((row) => ({
          id: row.id,
          label: row.name || row.id,
          icon: "monitor",
          description: [
            row.ownerUserId && row.ownerUserId !== chat.user?.id ? lfT("项目共享", "Shared with project") : "",
            row.status === "online" ? lfT("在线", "Online") : lfT("离线，执行前需启动", "Offline; start it before running"),
          ].filter(Boolean).join(" · "),
        })),
      ]
    : [];

  return (
    <span className="menu-anchor machine-context">
      <button
        ref={trigger}
        type="button"
        className="context-pill machine-picker"
        title={title}
        aria-label={lfT(`执行机器：${label}`, `Runner: ${label}`)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-busy={chat.machineSaving || undefined}
        disabled={disabled}
        onClick={() => {
          if (!open) void chat.refreshMachines?.();
          setOpen(!open);
        }}
      >
        <HarnessIcon name="server" size={13} interactive={false} />
        <span>{label}</span>
        <i
          className={`connection-dot${online ? " online" : ""}`}
          aria-hidden="true"
        />
        <HarnessIcon name="chevron-down" size={12} interactive={false} />
      </button>
      <SelectMenu
        open={open}
        label={lfT("会话执行机器", "Conversation runner")}
        value={chat.defaultRunnerId || ""}
        options={options}
        onSelect={(id) => void chat.selectMachine(id)}
        onClose={() => setOpen(false)}
        anchorRef={trigger}
        searchable
        emptyText={
          chat.machinesReady
            ? lfT("没有匹配的执行机器", "No matching runners")
            : chat.machineError
              ? lfT("执行机器加载失败，请重试", "Failed to load runners. Try again")
              : lfT("正在加载执行机器", "Loading runners")
        }
        actions={[
          {
            id: "refresh-machines",
            label: chat.machineError ? lfT("重新加载", "Reload") : lfT("刷新机器列表", "Refresh machine list"),
            icon: "refresh",
            onSelect: chat.refreshMachines,
          },
          ...(onManage
            ? [
                {
                  id: "manage-machines",
                  label: lfT("管理执行机器", "Manage runners"),
                  icon: "settings",
                  onSelect: onManage,
                },
              ]
            : []),
        ]}
      />
    </span>
  );
}
