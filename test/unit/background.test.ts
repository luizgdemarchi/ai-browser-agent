import { afterEach, expect, it, vi } from "vitest";

const ctx = { sessionId: "test", profileId: "profile", selectionId: "selection" };
const url = "https://example.org/";
async function setup() {
  vi.resetModules();
  const store = {};
  const settings = { enabled: true, blocklist: ["blocked.org"] };
  const event = () => ({ addListener: vi.fn(), removeListener: vi.fn() });
  let next = 1;
  const tabs = {
    get: vi.fn(async (id: number) => ({ id, url, active: false, status: "complete" })),
    create: vi.fn(async () => ({ id: ++next, active: false, url })),
    update: vi.fn(), remove: vi.fn(), getZoom: async () => 1,
    onActivated: event(), onCreated: event(), onRemoved: event(), onReplaced: event(), onUpdated: event(),
  };
  const sendCommand = vi.fn(async (_source: object, _method: string) => ({}));
  const executeScript = vi.fn(async ({ args }: { args?: string[] }) => [{
    documentId: "doc", result: args ? { ok: true, value: args[0] === "collect"
      ? { url, elements: [{ index: 1 }, { index: 2 }] } : { kind: "text", x: 1, y: 1 } } : true,
  }]);
  const onEvent = event();
  vi.stubGlobal("chrome", {
    tabs, windows: { getAll: async () => [{ type: "normal", id: 7, incognito: false }] },
    debugger: { onDetach: event(), onEvent, sendCommand, attach: vi.fn(),
      getTargets: async () => [{ tabId: 2, attached: true }] },
    scripting: { executeScript },
    storage: {
      local: { get: async () => ({ ...settings }) },
      session: { get: async () => structuredClone(store),
        set: async (data: object) => { Object.assign(store, structuredClone(data)); } },
    },
  });
  const { observeOwnership } = await import("../../src/extension/ownership.js");
  observeOwnership();
  const { runTool } = await import("../../src/extension/actions.js");
  const pause = () => tabs.onActivated.addListener.mock.calls[0][0]({ tabId: 2 });
  return { settings, runTool, tabs, sendCommand, executeScript, pause, onEvent };
}
afterEach(() => vi.unstubAllGlobals());

it("creates an inactive target, never falls back to personal tabs and switches logically", async () => {
  const { runTool, tabs } = await setup();
  await expect(runTool("read_page", {}, ctx)).rejects.toMatchObject({ code: "TAB_NOT_FOUND" });
  await expect(runTool("navigate", { url: "https://blocked.org" }, ctx)).rejects.toMatchObject({ code: "DOMAIN_BLOCKED" });
  expect(tabs.create).not.toHaveBeenCalled();
  const { data } = await runTool("navigate", { url }, ctx);
  const tabId = (data as { id: string }).id;
  expect(tabId).toEqual(expect.any(String));
  expect(tabs.create).toHaveBeenCalledWith({ active: false, windowId: 7, url });
  await runTool("new_tab", {}, ctx);
  await runTool("switch_tab", { tabId }, ctx);
  expect(tabs.update).not.toHaveBeenCalled();
  expect((await runTool("read_page", {}, ctx)).data).toMatchObject({ tabId });
  const other = { ...ctx, sessionId: "other" };
  expect((await runTool("list_tabs", {}, other)).data).toEqual([]);
  for (const tool of ["close_tab", "navigate", "read_page", "screenshot"] as const) {
    for (const id of [tabId, 1, "1"]) {
      await expect(runTool(tool, { tabId: id, url }, other)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
    }
  }
  await runTool("close_tab", { tabId }, ctx);
  expect(tabs.remove).toHaveBeenCalledExactlyOnceWith(2);
});

it("requires a new read after a selection change", async () => {
  const { runTool, sendCommand } = await setup();
  await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  const changed = { ...ctx, selectionId: "next" };
  await runTool("new_tab", { url }, changed);
  await expect(runTool("click", { index: 1 }, changed)).rejects.toMatchObject({ code: "ELEMENT_NOT_FOUND" });
  expect(sendCommand).not.toHaveBeenCalled();
});

it("stops between fields, blocks closing and ignores dialogs on pause", async () => {
  const { runTool, pause, sendCommand, onEvent, tabs } = await setup();
  const { data } = await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  sendCommand.mockImplementation(async (_, method) => {
    if (method === "Input.insertText") pause();
    return {};
  });
  const fields = [{ index: 1, value: "first" }, { index: 2, value: "second" }];
  await expect(runTool("fill_form", { fields }, ctx)).rejects.toThrow(/may have occurred/);
  onEvent.addListener.mock.calls[0][0]({ tabId: 2 }, "Page.javascriptDialogOpening", { type: "alert" });
  await expect(runTool("close_tab", { tabId: (data as { id: string }).id }, ctx)).rejects.toMatchObject({ code: "TAB_PAUSED" });
  expect(tabs.remove).not.toHaveBeenCalled();
  expect(sendCommand.mock.calls.map(c => c[1])).toEqual(["Page.enable", "Emulation.setFocusEmulationEnabled", "Input.dispatchKeyEvent", "Input.dispatchKeyEvent", "Input.insertText"]);
});

it.each(["activation", "popup"])("stops a click after %s", async cause => {
  const { runTool, pause, tabs, sendCommand } = await setup();
  await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  sendCommand.mockImplementation(async (_, method) => {
    if (method === "Input.dispatchMouseEvent") {
      if (cause === "activation") pause();
      else tabs.onCreated.addListener.mock.calls[0][0]({ id: 3, openerTabId: 2 });
    }
    return {};
  });
  await expect(runTool("click", { index: 1 }, ctx)).rejects.toThrow(cause === "popup" ? /popup/i : /TAB_PAUSED/);
  expect(sendCommand.mock.calls.map(c => c[1])).toEqual(["Page.enable", "Emulation.setFocusEmulationEnabled", "Input.dispatchMouseEvent"]);
});

it("stops before keyUp and insertText if the user activates during keyDown", async () => {
  const { runTool, pause, sendCommand } = await setup();
  await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  sendCommand.mockImplementation(async (_, method) => {
    if (method === "Input.dispatchKeyEvent") pause();
    return {};
  });
  await expect(runTool("type", { index: 1, text: "value" }, ctx)).rejects.toMatchObject({ code: "TAB_PAUSED" });
  expect(sendCommand.mock.calls.map(c => c[1])).toEqual(["Page.enable", "Emulation.setFocusEmulationEnabled", "Input.dispatchKeyEvent"]);
});

it("navigates only the owned tab and clears a blocked redirect without activating it", async () => {
  const { runTool, tabs } = await setup();
  await runTool("new_tab", { url }, ctx);
  tabs.update.mockResolvedValue(undefined).mockImplementationOnce(async (id: number) => {
    const blocked = { id, url: "https://blocked.org/", status: "complete", active: false };
    tabs.get.mockResolvedValue(blocked);
    tabs.onUpdated.addListener.mock.calls.at(-1)![0](id, { status: "complete" }, blocked);
  });
  await expect(runTool("navigate", { url }, ctx)).rejects.toMatchObject({ code: "DOMAIN_BLOCKED" });
  expect(tabs.update.mock.calls).toEqual([[2, { url }], [2, { url: "about:blank" }]]);
});

it("reports a site window opened via CDP even without an openerTabId", async () => {
  const { runTool, onEvent, sendCommand } = await setup();
  await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  sendCommand.mockImplementation(async (_, method) => {
    if (method === "Input.dispatchMouseEvent") onEvent.addListener.mock.calls[0][0]({ tabId: 2 }, "Page.windowOpen");
    return {};
  });
  await expect(runTool("click", { index: 1 }, ctx)).rejects.toThrow(/popup/i);
  await expect(runTool("read_page", {}, ctx)).rejects.toThrow(/popup/i);
});

it.each(["list_tabs", "resume_tab", "switch_tab"] as const)("protects blocked metadata for %s", async tool => {
  const { runTool, pause, tabs } = await setup();
  const { data } = await runTool("new_tab", { url }, ctx);
  if (tool === "resume_tab") pause();
  for (const change of [{ url: "https://blocked.org/?secret" }, { pendingUrl: "https://blocked.org/?secret" }]) {
    const page = { id: 2, url, title: "private", active: false, status: "complete", ...change };
    tabs.get.mockResolvedValue(page);
    const result = await runTool(tool, { tabId: (data as { id: string }).id }, ctx);
    expect(Array.isArray(result.data) ? result.data[0] : result.data)
      .toMatchObject({ url: "https://blocked.org", title: "[bloqueado]" });
  }
});

it.each(["url", "pendingUrl"])("checks the last %s before inserting text", async key => {
  const { runTool, tabs, sendCommand } = await setup();
  await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  sendCommand.mockImplementation(async (_, method) => {
    if (method === "Page.enable") {
      const page = { id: 2, url, active: false, status: "complete" };
      tabs.get.mockResolvedValueOnce(page).mockResolvedValue({ ...page, [key]: "https://blocked.org/" });
    }
    return {};
  });
  await expect(runTool("type", { index: 1, text: "private", clear: false }, ctx)).rejects.toMatchObject({ code: "DOMAIN_BLOCKED" });
  expect(sendCommand.mock.calls.map(c => c[1])).toEqual(["Page.enable"]);
});

it("stops a form when the user disables the extension between fields", async () => {
  const { runTool, sendCommand, settings, executeScript } = await setup();
  await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  sendCommand.mockImplementation(async (_, method) => {
    if (method === "Input.insertText") settings.enabled = false;
    return {};
  });
  const fields = [{ index: 1, value: "first" }, { index: 2, value: "second" }];
  await expect(runTool("fill_form", { fields }, ctx)).rejects.toMatchObject({ code: "EXTENSION_OFF" });
  expect(sendCommand.mock.calls.filter(c => c[1] === "Input.insertText")).toHaveLength(1);
  expect(executeScript.mock.calls.filter(c => c[0].args?.[0] === "kindOf")).toHaveLength(1);
});

it("does not return metadata for a tab replaced during list_tabs", async () => {
  const { runTool, tabs } = await setup();
  await runTool("new_tab", { url }, ctx);
  const page = { id: 2, url, active: false, status: "complete" };
  tabs.get.mockResolvedValueOnce(page).mockImplementationOnce(async () => {
    tabs.onReplaced.addListener.mock.calls[0][0](3, 2);
    return page;
  });
  await expect(runTool("list_tabs", {}, ctx)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
});

async function hiddenCapture() {
  const api = await setup();
  const { data } = await api.runTool("new_tab", { url }, ctx);
  const tabId = (data as { tabId: string }).tabId;
  api.sendCommand.mockImplementation(async (_, method) => {
    if (method === "Page.captureScreenshot") throw new Error("hidden");
    return {};
  });
  const failure = await api.runTool("screenshot", { tabId }, ctx).catch(e => e);
  expect(failure).toMatchObject({ code: "FOCUS_REQUIRED" });
  expect(failure.detail).toContain(tabId);
  expect(failure.detail).toContain("example.org");
  const focusToken = /focusToken=([\w-]+)/.exec(failure.detail)?.[1];
  expect(focusToken).toBeTruthy();
  return { ...api, tabId, focusToken };
}

it("captures only the background target without activation", async () => {
  const { runTool, tabs, sendCommand } = await setup();
  const { data } = await runTool("new_tab", { url }, ctx);
  sendCommand.mockResolvedValue({ data: "png" });
  expect((await runTool("screenshot", data as Record<string, unknown>, ctx)).data)
    .toMatchObject({ data: "png", activated: false });
  expect(sendCommand).toHaveBeenCalledWith({ tabId: 2 }, "Page.captureScreenshot", { format: "png" });
  expect(tabs.update).not.toHaveBeenCalled();
});

it("keeps focus on refusal and never treats an ordinary retry as consent", async () => {
  const { runTool, tabs, tabId, focusToken } = await hiddenCapture();
  await expect(runTool("screenshot", { tabId }, ctx)).rejects.toMatchObject({ code: "FOCUS_REQUIRED" });
  await expect(runTool("screenshot", { tabId, focusToken }, ctx)).rejects.toThrow();
  expect(tabs.update).not.toHaveBeenCalled();
});

it("activates once for approved capture and leaves the tab paused", async () => {
  const { runTool, tabs, tabId, focusToken, sendCommand, pause } = await hiddenCapture();
  let active = false;
  tabs.get.mockImplementation(async id => ({ id, url, active, status: "complete" }));
  tabs.update.mockImplementation(async () => { active = true; pause(); });
  sendCommand.mockResolvedValue({ data: "png" });
  const args = { tabId, focusToken };
  expect((await runTool("screenshot", args, ctx)).data).toMatchObject({ activated: true, data: "png" });
  active = false;
  await expect(runTool("read_page", {}, ctx)).rejects.toMatchObject({ code: "TAB_PAUSED" });
  await runTool("resume_tab", { tabId }, ctx);
  await expect(runTool("screenshot", args, ctx)).rejects.toThrow();
  expect(tabs.update).toHaveBeenCalledExactlyOnceWith(2, { active: true });
});

it.each(["document", "generation", "activation", "target", "selectionId", "profileId", "sessionId"])(
  "denies capture after a change to %s", async change => {
    const { runTool, tabs, tabId, focusToken, executeScript, pause } = await hiddenCapture();
    if (change === "document") executeScript.mockResolvedValue([{ documentId: "different", result: true }]);
    if (change === "activation" || change === "generation") pause();
    if (change === "generation") await runTool("resume_tab", { tabId }, ctx);
    const args = { tabId, focusToken };
    if (change === "target") args.tabId = ((await runTool("new_tab", {}, ctx)).data as { tabId: string }).tabId;
    await expect(runTool("screenshot", args, { ...ctx, [change]: "changed" })).rejects.toThrow();
    expect(tabs.update).not.toHaveBeenCalled();
  },
);

it("burns consent even if activation fails", async () => {
  const { runTool, tabs, tabId, focusToken } = await hiddenCapture();
  tabs.update.mockRejectedValue(new Error("activation failed"));
  for (let i = 0; i < 2; ++i) await expect(runTool("screenshot", { tabId, focusToken }, ctx)).rejects.toThrow();
  expect(tabs.update).toHaveBeenCalledTimes(1);
});

it("bounds a hung background capture without activating", async () => {
  const { runTool, tabs, sendCommand } = await setup();
  const { data } = await runTool("new_tab", { url }, ctx);
  sendCommand.mockImplementation(async (_, method) => method === "Page.captureScreenshot" ? new Promise(() => {}) : {});
  vi.useFakeTimers();
  try {
    let code;
    const call = runTool("screenshot", data as Record<string, unknown>, ctx).catch(e => { code = e.code; });
    await vi.advanceTimersByTimeAsync(5000);
    expect(code).toBe("FOCUS_REQUIRED");
    await call;
    expect(tabs.update).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it("invalidates permission across logical target changes", async () => {
  const { runTool, tabs, tabId, focusToken } = await hiddenCapture();
  await runTool("new_tab", {}, ctx);
  await runTool("switch_tab", { tabId }, ctx);
  await expect(runTool("screenshot", { tabId, focusToken }, ctx)).rejects.toThrow();
  expect(tabs.update).not.toHaveBeenCalled();
});

it("stops probing as soon as manual activation interrupts capture", async () => {
  const { runTool, pause, sendCommand, executeScript } = await setup();
  const { data } = await runTool("new_tab", { url }, ctx);
  sendCommand.mockImplementation(async (_, method) => {
    if (method === "Page.captureScreenshot") {
      pause();
      executeScript.mockClear();
    }
    return { data: "png" };
  });
  await expect(runTool("screenshot", data as Record<string, unknown>, ctx)).rejects.toMatchObject({ code: "TAB_PAUSED" });
  expect(executeScript).not.toHaveBeenCalled();
});

it("refuses a same-URL reload during the last ownership check before activation", async () => {
  const { runTool, tabs, tabId, focusToken, executeScript } = await hiddenCapture();
  executeScript.mockClear();
  tabs.get.mockImplementation(async id => {
    if (executeScript.mock.calls.length === 2) executeScript.mockResolvedValue([{ documentId: "reload", result: true }]);
    return { id, url, active: false, status: "complete" };
  });
  await expect(runTool("screenshot", { tabId, focusToken }, ctx)).rejects.toThrow();
  expect(tabs.update).not.toHaveBeenCalled();
});

it.each(["pause", "navigation"])("cancels activation on %s during the final document probe", async change => {
  const { runTool, tabs, tabId, focusToken, executeScript, pause } = await hiddenCapture();
  executeScript.mockClear();
  executeScript.mockImplementation(async () => {
    if (executeScript.mock.calls.length === 3) {
      if (change === "pause") pause();
      else tabs.onUpdated.addListener.mock.calls[0][0](2, { status: "loading" });
    }
    return [{ documentId: "doc", result: true }];
  });
  await expect(runTool("screenshot", { tabId, focusToken }, ctx)).rejects.toThrow();
  expect(tabs.update).not.toHaveBeenCalled();
});

it.each([["click", { index: 1 }], ["type", { index: 1, text: "value", submit: true }]] as const)("makes a hidden tab act as focused before %s", async (tool, args) => {
  const { runTool, sendCommand } = await setup();
  await runTool("new_tab", { url }, ctx);
  await runTool("read_page", {}, ctx);
  await runTool(tool, args, ctx);
  const calls = sendCommand.mock.calls.map(c => c[1]);
  const focus = calls.indexOf("Emulation.setFocusEmulationEnabled");
  expect(focus).toBeGreaterThan(-1);
  expect(focus).toBeLessThan(calls.findIndex(m => m.startsWith("Input.")));
  expect((sendCommand.mock.calls[focus] as unknown[])[2]).toEqual({ enabled: true });
});
