import React from "react";
import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
import userEvent from "@testing-library/user-event";
import SandboxPicker, { conversationSandboxOptions } from "../src/SandboxPicker";

const project = { id: "p" };
const sandboxes = [
  { id: "business", name: "PHP business environment", projectId: "p", driver: "docker" },
  { id: "shared", name: "Shared environment", shared: true, driver: "docker" },
  { id: "private", name: "Other business private environment", projectId: "other", driver: "docker" },
];

describe("conversation environment selection", () => {
  test("uses the project menu and opens sandbox creation without changing the choice", async () => {
    const create = vi.fn(), select = vi.fn();
    render(<SandboxPicker chat={{ projectId: "p", projects: [project], sandboxes,
      sandboxProfileId: "", selectSandbox: select }} onCreate={create} />);
    const trigger = screen.getByRole("button", { name: /^Environment/ });
    trigger.getBoundingClientRect = () => ({top:500,bottom:528,left:200,right:450,width:250,height:28});
    const user = userEvent.setup();
    await user.click(trigger);
    const menu = screen.getByRole("listbox", { name: "Sandbox" });
    expect(menu.closest(".select-menu")).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Add sandbox" }));
    expect(create).toHaveBeenCalledOnce();
    expect(select).not.toHaveBeenCalled();
  });

  test("defaults to the agent's choice and lists only accessible sandboxes", () => {
    const options = conversationSandboxOptions(sandboxes, project);
    expect(options.map((o) => o.value)).toEqual(["", "business", "shared"]);
    expect(options[0].label).toBe("Chosen by the agent");
    const missing = conversationSandboxOptions(sandboxes, project, "deleted").at(-1);
    expect(missing).toMatchObject({ value: "deleted", disabled: true });
  });

  test("lists native sandboxes after the Docker ones", () => {
    const rows = [{ id: "light", name: "Lightweight sandbox", projectId: "p", driver: "native" }, ...sandboxes];
    const options = conversationSandboxOptions(rows, project, "");
    expect(options.map((o) => o.value)).toEqual(["", "business", "shared", "light"]);
    expect(options.find((o) => o.value === "light")).toMatchObject({ kind: "native" });
  });

  test("a task conversation shows the task environment", () => {
    render(<SandboxPicker chat={{
      projectId: "p", projects: [project],
      sandboxes, sandboxLocked: true, workspaceSandbox: sandboxes[0], selectSandbox: vi.fn(),
    }} />);
    expect(screen.getByText("PHP business environment")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Environment/ })).not.toBeInTheDocument();
  });

  test("selection is unavailable while saving or generating", () => {
    render(<SandboxPicker chat={{ projectId: "p", projects: [project], sandboxes,
      sandboxProfileId: "", sandboxBusy: true, selectSandbox: vi.fn(),
    }} />);
    expect(screen.getByRole("button", { name: /^Environment/ })).toBeDisabled();
  });

  test("a project participant can change another creator's conversation environment", async () => {
    const select = vi.fn();
    render(<SandboxPicker chat={{ projectId: "p", projects: [project], sandboxes,
      user: { id: 2 }, session: { userId: 1 }, sandboxProfileId: "", selectSandbox: select,
    }} />);
    const trigger = screen.getByRole("button", { name: /^Environment/ });
    expect(trigger).toBeEnabled();
    trigger.getBoundingClientRect = () => ({top:500,bottom:528,left:200,right:450,width:250,height:28});
    const user = userEvent.setup();
    await user.click(trigger);
    await user.click(screen.getByRole("option", { name: /^PHP business environment/ }));
    expect(select).toHaveBeenCalledWith("business");
  });
});
