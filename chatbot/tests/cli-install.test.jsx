import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { CLIInstallAction, cliInstallHint, cliInstallNotice, isCLIInstallNotice } from "../src/cli-install.jsx";
import { setLang } from "../src/i18n.js";

afterEach(() => {
  setLang("en");
  sessionStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// i18n:zh-fixture the server still writes the missing-CLI sentence in Chinese (assistant_engine_cli.go)
const missing = (label, engine) => `${label}（${engine}）没有安装在当前服务器上。安装后即可在对话里使用。`;

function jsonResponse(body, status = 200) {
  return { ok: status < 400, status, json: async () => body };
}

test("offers install only for a missing CLI failure", () => {
  expect(cliInstallHint("Configure your personal CodeBuddy API Key first")).toBeNull();
  expect(
    cliInstallHint(missing("Claude Code", "claude-code")),
  ).toEqual({ label: "Claude Code", engine: "claude-code" });
});

test("acknowledges the click, follows the install and asks to send again", async () => {
  let acknowledge;
  const submission = new Promise((resolve) => { acknowledge = resolve; });
  let started = false;
  const fetchMock = vi.fn(async (_url, options) => {
    if (options?.method === "POST") {
      started = true;
      return submission;
    }
    return jsonResponse({ engine: "opencode", status: started ? "installed" : "missing" });
  });
  vi.stubGlobal("fetch", fetchMock);
  const done = vi.fn();
  render(
    <CLIInstallAction
      text={missing("OpenCode", "opencode")}
      onResult={done}
    />,
  );
  const install = await screen.findByRole("button", { name: "Install OpenCode" });
  await userEvent.click(install);
  expect(screen.getByText("Submitting install...")).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(
    "/api/assistant/cli-install",
    expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      headers: expect.objectContaining({ Prefer: "respond-async" }),
    }),
  );
  expect(JSON.parse(fetchMock.mock.calls.find((call) => call[1]?.method === "POST")[1].body)).toEqual({
    engine: "opencode",
  });
  acknowledge(jsonResponse({
    engine: "opencode", status: "installing", phase: "installing",
    startedAt: new Date(Date.now() - 8000).toISOString(),
  }, 202));
  expect(await screen.findByText("Downloading and installing OpenCode...")).toBeInTheDocument();
  expect(screen.getByText(/Elapsed/)).toBeInTheDocument();
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  expect(screen.queryByRole("button", { name: "Install OpenCode" })).toBeNull();
  expect(screen.getByText("The install continues on the server; closing this page won't interrupt it.")).toBeInTheDocument();
  await waitFor(() => expect(done).toHaveBeenCalledWith("OpenCode installed. Send your message again.", "opencode"),
    { timeout: 2500 });
  expect(fetchMock.mock.calls.filter(([, options]) => options?.method === "POST")).toHaveLength(1);
});

test("restores a measured download from the server and follows the change to verification", async () => {
  let checks = 0;
  const fetchMock = vi.fn(async () => jsonResponse(++checks === 1
    ? { engine: "cursor", status: "installing", phase: "downloading", downloadedBytes: 512, totalBytes: 1024 }
    : { engine: "cursor", status: "installing", phase: "verifying" }));
  vi.stubGlobal("fetch", fetchMock);
  render(<CLIInstallAction executor={{ engine: "cursor", label: "Cursor CLI" }} />);

  const bar = await screen.findByRole("progressbar", { name: "Install script download progress" });
  expect(bar).toHaveAttribute("aria-valuenow", "512");
  expect(bar).toHaveAttribute("aria-valuemax", "1024");
  expect(screen.getByText("512 B / 1 KB")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
  await screen.findByText("Verifying Cursor CLI...", {}, { timeout: 2500 });
  expect(screen.getByRole("progressbar")).not.toHaveAttribute("aria-valuenow");
  expect(fetchMock.mock.calls.every(([, options]) => !options?.method)).toBe(true);
});

test("shows that the server is being checked before offering an install", () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Promise(() => {})),
  );
  render(
    <CLIInstallAction text={missing("Pi", "pi")} />,
  );
  expect(screen.getByText("Checking install status...")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});

test("recovers the server result when the install request times out", async () => {
  let started = false;
  const done = vi.fn();
  vi.stubGlobal("fetch", vi.fn(async (_url, options) => {
    if (options?.method === "POST") {
      started = true;
      return jsonResponse(null, 504);
    }
    return jsonResponse({ engine: "cursor", status: started ? "installed" : "missing" });
  }));
  render(
    <CLIInstallAction
      text={missing("Cursor CLI", "cursor")}
      onResult={done}
    />,
  );
  const install = await screen.findByRole("button", { name: "Install Cursor CLI" });
  await waitFor(() => expect(install).toBeEnabled());
  await userEvent.click(install);
  await waitFor(() => expect(done).toHaveBeenCalledWith("Cursor CLI installed. Send your message again.", "cursor"));
  expect(screen.queryByText(/504/)).toBeNull();
});

test("a reload confirms a remembered install with the server", () => {
  sessionStorage.setItem("loopforge.cli-install.opencode", "installing");
  vi.stubGlobal("fetch", vi.fn(() => new Promise(() => {})));
  render(
    <CLIInstallAction text={missing("OpenCode", "opencode")} />,
  );
  expect(screen.getByText("Confirming install status...")).toBeInTheDocument();
  expect(screen.queryByRole("button")).toBeNull();
});

test("a finished install replaces the generation failure", async () => {
  const done = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => jsonResponse({ engine: "opencode", status: "installed" })),
  );
  render(
    <CLIInstallAction
      text={missing("OpenCode", "opencode")}
      onResult={done}
    />,
  );
  await waitFor(() => expect(done).toHaveBeenCalledWith("OpenCode installed. Send your message again.", "opencode"));
});

test("shows the failed stage and lets the user retry", async () => {
  let attempts = 0;
  const error = "Install failed: registry unreachable";
  const done = vi.fn();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, options) => {
      if (options?.method === "POST") {
        attempts += 1;
        return attempts === 1
          ? jsonResponse({ engine: "pi", status: "installing", phase: "installing" }, 202)
          : jsonResponse({ engine: "pi", status: "installed" });
      }
      return jsonResponse(attempts
        ? { engine: "pi", status: "failed", phase: "installing", error }
        : { engine: "pi", status: "missing" });
    }),
  );
  render(
    <CLIInstallAction text={missing("Pi", "pi")} onResult={done} />,
  );
  const install = await screen.findByRole("button", { name: "Install Pi" });
  await waitFor(() => expect(install).toBeEnabled());
  await userEvent.click(install);
  expect(await screen.findByText(error, {}, { timeout: 2500 })).toBeInTheDocument();
  expect(screen.getByText("Download and install failed")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Retry install" }));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Pi installed. Send your message again.", "pi"));
  expect(attempts).toBe(2);
});

test("a failed status request offers another check before it offers installation", async () => {
  const fetchMock = vi.fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(jsonResponse({ engine: "pi", status: "missing" }));
  vi.stubGlobal("fetch", fetchMock);
  render(<CLIInstallAction executor={{ engine: "pi", label: "Pi" }} />);
  await userEvent.click(await screen.findByRole("button", { name: "Check again" }));
  expect(await screen.findByRole("button", { name: "Install Pi" })).toBeEnabled();
  expect(fetchMock.mock.calls.every(([, options]) => !options?.method)).toBe(true);
});

// i18n:zh-fixture Chinese mode keeps the original wording; the notice suffix is fixed when the module loads.
test("Chinese mode offers the install in Chinese and both notices are recognised", async () => {
  setLang("zh");
  vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ engine: "pi", status: "missing" })));
  render(<CLIInstallAction executor={{ engine: "pi", label: "Pi" }} />);
  expect(await screen.findByRole("button", { name: "安装 Pi" })).toBeEnabled(); // i18n:zh-fixture
  expect(cliInstallNotice("Pi")).toBe("Pi installed. Send your message again.");
  expect(isCLIInstallNotice("Pi installed. Send your message again.")).toBe(true);
  expect(isCLIInstallNotice("Pi 已安装，请重新发送。")).toBe(true); // i18n:zh-fixture
});
