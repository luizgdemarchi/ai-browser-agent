// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { CLOSE_INCOMPATIBLE, PROTOCOL_VERSION, profileIdentity } from "../../src/shared/protocol.js";

const runTool = vi.hoisted(() => vi.fn(async () => ({ data: [], target: "" })));
vi.mock("../../src/extension/actions.js", () => ({ runTool }));
vi.mock("../../src/extension/cdp.js", () => ({ detachAll: vi.fn() }));

const profile = profileIdentity("aaaa1111-2222-4333-8444-555555555555");
const context = { sessionId: "s1", selectionId: "sel1", profileId: profile.id };
const command = { type: "command", id: "cmd1", tool: "list_tabs", args: {}, ...context };

function storage(values: Record<string, unknown>) {
  return {
    get: async (keys: string | string[]) => Object.fromEntries(
      [keys].flat().filter(key => key in values).map(key => [key, values[key]]),
    ),
    set: vi.fn(async (patch: object) => { Object.assign(values, patch); }),
  };
}

function install(local: Record<string, unknown>, session: Record<string, unknown> = {}) {
  vi.resetModules();
  const event = { addListener: vi.fn() };
  const onMessage = { addListener: vi.fn() };
  const onChanged = { addListener: vi.fn() };
  const noop = async () => {};
  vi.stubGlobal("chrome", {
    runtime: {
      id: "ext", onMessage, onStartup: event, onInstalled: event,
      getManifest: () => ({ version: "0.0.0" }), sendMessage: vi.fn(),
    },
    storage: { local: storage(local), session: storage(session), onChanged },
    offscreen: { hasDocument: async () => true },
    action: {
      setIcon: noop, setBadgeText: noop, setBadgeBackgroundColor: noop,
      setBadgeTextColor: noop, setTitle: noop,
    },
    tabs: { onActivated: event, onRemoved: event, onReplaced: event, onCreated: event },
  });
  return {
    request: (msg: object) => new Promise<unknown>(resolve => {
      onMessage.addListener.mock.calls[0][0](msg, { id: "ext" }, resolve);
    }),
    render: () => onChanged.addListener.mock.calls[0][0](),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("creates a single local profile across concurrent reads and worker restarts", async () => {
  const local: Record<string, unknown> = { token: "secret" };
  async function start(values: Record<string, unknown>) {
    const { request } = install(values);
    await import("../../src/extension/background.js");
    return Promise.all([request({ type: "get-settings" }), request({ type: "get-settings" })]);
  }
  const first = await start(local);
  expect(local.profile).toMatchObject({ id: expect.any(String), code: expect.stringMatching(/^[A-F0-9]{8}$/) });
  expect(chrome.storage.local.set).toHaveBeenCalledTimes(1);
  for (const response of first) expect(response).toMatchObject({ profile: local.profile });
  expect(await start(local)).toEqual(first);
  expect(chrome.storage.local.set).not.toHaveBeenCalled();
  const { getSettings } = await import("../../src/extension/state.js");
  expect(await getSettings()).not.toHaveProperty("profile");
  expect(await start({ token: "secret" })).not.toEqual(first);
});

it("passes only this profile's context to the executor and preserves the off switch", async () => {
  const local = { enabled: true, profile };
  const { request } = install(local);
  await import("../../src/extension/background.js");
  await expect(request(command)).resolves.toMatchObject({ ok: true });
  expect(runTool).toHaveBeenCalledWith(command.tool, {}, context);
  await expect(request({ ...command, profileId: crypto.randomUUID() })).resolves.toMatchObject({
    ok: false, error: { code: "PROFILE_NOT_FOUND" },
  });
  local.enabled = false;
  await expect(request(command)).resolves.toMatchObject({ ok: false, error: { code: "EXTENSION_OFF" } });
  expect(runTool).toHaveBeenCalledTimes(1);
});

async function openSocket() {
  vi.useFakeTimers();
  install({ profile });
  const send = vi.fn(async (msg: { type: string }) => {
    if (msg.type === "get-settings") return { token: "secret", port: 8765, profile };
    return { ok: true, data: [] };
  });
  chrome.runtime.sendMessage = send as unknown as typeof chrome.runtime.sendMessage;
  const ws = {
    readyState: 1, send: vi.fn(), close: vi.fn(),
    onopen: () => {}, onmessage: async (_event: { data: string }) => {}, onclose: (_event: { code: number }) => {},
  };
  vi.stubGlobal("WebSocket", Object.assign(vi.fn(function () { return ws; }), { OPEN: 1 }));
  await import("../../src/extension/offscreen.js");
  ws.onopen();
  return { ws, send, receive: (msg: object) => ws.onmessage({ data: JSON.stringify(msg) }) };
}

it("sends the local identity, reports connection changes and forwards the entire command", async () => {
  const { ws, send, receive } = await openSocket();
  expect(JSON.parse(ws.send.mock.calls[0][0])).toEqual({
    type: "hello", version: PROTOCOL_VERSION, role: "extension", token: "secret", profile,
  });
  await receive({ type: "welcome", version: PROTOCOL_VERSION });
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: "connection", connected: true }));
  await receive(command);
  expect(send).toHaveBeenCalledWith(command);
  ws.onclose({ code: 1006 });
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ connected: false, connectionLost: true }));
});

it.each([{ type: "welcome" }, command])("rejects an invalid handshake before dispatching", async msg => {
  const { ws, send, receive } = await openSocket();
  await receive(msg);
  expect(ws.close).toHaveBeenCalledWith(CLOSE_INCOMPATIBLE, expect.any(String));
  expect(send).not.toHaveBeenCalledWith(command);
});

it("shows the code, four connection states and only nonzero pause counts in the popup", async () => {
  const local = { enabled: false, token: "secret", profile };
  const session = { connected: false, connectionLost: false, pausedCount: 0 };
  const { render } = install(local, session);
  vi.useFakeTimers();
  document.body.innerHTML = readFileSync("src/extension/popup.html", "utf8").split("<body>")[1].split("<script")[0];
  await import("../../src/extension/popup.js");
  const connection = document.getElementById("connection")!;
  const count = document.getElementById("paused-count")!;
  expect(document.getElementById("profile-code")?.textContent).toBe(profile.code);
  expect(document.body.textContent).not.toContain(profile.id);
  expect(connection.textContent).toBe("Desligado");
  expect(count.hidden).toBe(true);
  local.enabled = true;
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(connection.textContent).toBe("Conectando…");
  session.connected = true;
  session.pausedCount = 1;
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(connection.textContent).toBe("Conectado");
  expect(count.hidden).toBe(false);
  expect(count.textContent).toBe("1 aba pausada");
  session.pausedCount = 2;
  session.connected = false;
  session.connectionLost = true;
  render();
  await vi.advanceTimersByTimeAsync(0);
  expect(count.textContent).toBe("2 abas pausadas");
  expect(connection.textContent).toBe("Conexão perdida. Verifique o servidor local.");
});
