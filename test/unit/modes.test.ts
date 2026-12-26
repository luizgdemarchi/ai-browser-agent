import { generateKeyPairSync, sign } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Duplex, PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error Plain Electron module.
import { isObservation, permitted, channelAllowed, modeOf } from "../../desktop/modes.cjs";
// @ts-expect-error Plain Electron module.
import { createControls } from "../../desktop/tray-controls.cjs";
// @ts-expect-error Plain Electron module.
import { readPreferences, savePreferences } from "../../desktop/tray-preferences.cjs";
// @ts-expect-error Plain Electron module.
import { tools } from "../../desktop/tools.cjs";
// @ts-expect-error Plain Electron module.
import { broker } from "../../desktop/broker.cjs";

const names: string[] = tools.map((tool: { name: string }) => tool.name);
const call = (id: number | string, name: string, args: unknown = {}) =>
  ({ jsonrpc: "2.0", method: "tools/call", id, params: { name, arguments: args } });
const frame = (msg: unknown) => JSON.stringify(msg) + "\n";
const capture = call(1, "screenshot");
const action = call(2, "click", { view: 1, x: 4, y: 5 });
const hidden = call(3, "type_text", { view: 1, text: "secret argument" });

it("limits each mode to its own tools and channels", () => {
  expect(names.filter(isObservation)).toEqual(["list_windows", "list_displays", "screenshot"]);
  expect(names.filter(name => permitted("free", name))).toEqual(names);
  expect(names.filter(name => permitted("assistant", name))).toEqual(["list_windows", "list_displays", "screenshot"]);
  expect(names.filter(name => permitted("protected", name))).toEqual(["screenshot", "click", "type_text", "press_keys", "scroll"]);
  for (const mode of [null, undefined, "typo", "constructor", "__proto__"]) {
    expect(names.some(name => permitted(mode, name))).toBe(false);
    expect(channelAllowed(mode, "local/desktop")).toBe(false);
  }
  for (const mode of ["assistant", "protected"]) {
    expect(channelAllowed(mode, "local/desktop")).toBe(true);
    expect(channelAllowed(mode, "remote/desktop")).toBe(false);
  }
  expect(modeOf({})).toBe("free");
  expect(modeOf({ mode: () => "typo" })).toBeNull();
  expect(modeOf({ mode: () => { throw Error(); } })).toBeNull();
});

// Replace only the OS endpoints and the native process. Pairing, framing,
// JSON-RPC routing and the actual broker run unchanged.
const listeners = new Map<string, (socket: Duplex) => void>();
const createServer = (accept: (socket: Duplex) => void) => ({
  once() { return this; },
  listen(path: string, done: () => void) { listeners.set(path, accept); done(); },
  close() {},
});
const cleanups: Array<() => void> = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); listeners.clear(); });

type Context = { before: (action: object) => void, window?: object };
async function fixture(hooks?: object, root = mkdtempSync(join(tmpdir(), "pata-guard-"))) {
  const pair = generateKeyPairSync("ed25519");
  const pub = pair.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  for (const source of ["local", "remote"]) writeFileSync(join(root, "trusted-" + source + ".pub"), pub);
  let time = 1000;
  // The input is recorded only after the last permission check, like the real module.
  const sent: string[] = [];
  const run = vi.fn(async (name: string, _args: object, { before }: Context): Promise<object> => {
    if (!isObservation(name)) before({ name, background: true });
    sent.push(name);
    return { notes: ["ok " + name], details: "private" };
  });
  const close = vi.fn();
  const control = broker({ root, connect: () => ({ run, close }), hooks, now: () => time }, { createServer });
  cleanups.push(() => { control.close(); rmSync(root, { recursive: true, force: true }); });
  const { local, remote } = await control.start();
  const lines: string[] = [];
  const socket = Object.assign(new Duplex({
    read() {},
    write(chunk, _encoding, done) { lines.push(String(chunk)); done(); },
  }), { setTimeout() {} });
  listeners.get(local.desktop)!(socket);
  const challenge = lines.shift()!.trim();
  socket.push(pub + " " + sign(null, Buffer.from(challenge), pair.privateKey).toString("base64") + "\n");
  await vi.waitFor(() => expect(lines.shift()).toBe("OK\n"));
  control.allow("local/desktop");
  const send = (...msgs: unknown[]) => socket.push(msgs.map(frame).join(""));
  const received = () => lines.map(line => JSON.parse(line));
  const wait = (count: number) => vi.waitFor(() => { expect(lines.length).toBeGreaterThanOrEqual(count); return received(); });
  return { control, send, sent, run, close, socket, received, wait, remote, expire: () => { time += 600001; } };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

it("answers MCP itself and never exposes a tool outside its own list", async () => {
  const { send, wait, run } = await fixture();
  send({ jsonrpc: "2.0", id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } },
    { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: "a", method: "tools/list" },
    { jsonrpc: "2.0", id: 5, method: "resources/list" }, call(6, "get_window_state", { pid: 1 }), call(7, "computer"),
    call(8, "click", { view: 1, x: 1, y: 1, pid: 3 }), { jsonrpc: "2.0", id: 9, method: "ping" });
  const replies = await wait(7);
  expect(replies[0]).toMatchObject({ id: 0, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} },
    serverInfo: { name: "pata-desktop" }, instructions: expect.stringContaining("FOREGROUND_REQUIRED") } });
  expect(replies[1].result.tools.map((tool: { name: string }) => tool.name)).toEqual(names);
  expect(replies[2]).toMatchObject({ id: 5, error: { code: -32601 } });
  expect(replies.slice(3, 6).map(reply => reply.error.code)).toEqual([-32602, -32602, -32602]);
  expect(replies[6]).toEqual({ jsonrpc: "2.0", id: 9, result: {} });
  expect(run).not.toHaveBeenCalled();
});

it("runs one action at a time, answers pings meanwhile and honours cancellation", async () => {
  const { send, wait, run, received } = await fixture();
  let finish!: () => void;
  run.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ notes: ["first"] }); }));
  send(capture, action, hidden, { jsonrpc: "2.0", id: 9, method: "ping" },
    { jsonrpc: "2.0", method: "notifications/cancelled", params: { requestId: 2 } });
  expect((await wait(1))[0].id).toBe(9);
  await tick();
  expect(run).toHaveBeenCalledOnce();
  finish();
  await wait(3);
  expect(received().map(reply => reply.id)).toEqual([9, 1, 3]);
  expect(received()[1].result).toEqual({ content: [{ type: "text", text: "first" }] });
  expect(run).toHaveBeenCalledTimes(2);
});

it("turns known failures into visible codes and hides the details of unknown ones", async () => {
  const { send, wait, run } = await fixture();
  run.mockRejectedValueOnce(Object.assign(Error("Capture de novo."), { code: "STALE_VIEW", details: "app" }))
    .mockRejectedValueOnce(Object.assign(Error("/home/pessoa/segredo"), { code: "ENOENT", syscall: "open" }))
    .mockRejectedValueOnce(TypeError("segredo"));
  send(capture, action, hidden);
  const [stale, system, bug] = await wait(3);
  expect(stale.result).toEqual({ isError: true, content: [{ type: "text", text: "[STALE_VIEW] Capture de novo.\napp" }] });
  for (const reply of [system, bug]) {
    expect(reply.result.content[0].text).toMatch(/^\[ACTION_FAILED\]/);
    expect(JSON.stringify(reply)).not.toContain("segredo");
  }
});

it("enforces the tray's Assistant mode, masks replies and revokes the session on local stop", async () => {
  const root = mkdtempSync(join(tmpdir(), "pata-assistant-"));
  savePreferences(root, { ...readPreferences(root), mode: "assistant", masks: ["top"] });
  const nativeImage = {
    createFromBuffer: () => ({ isEmpty: () => false, getSize: () => ({ width: 1, height: 2 }), toBitmap: () => Buffer.alloc(8, 123) }),
    createFromBitmap: (pixels: Buffer) => ({ isEmpty: () => false, toPNG: () => pixels }),
  };
  const dialog = { showMessageBox: vi.fn() };
  const tray = createControls({ root, resources: root, electron: { nativeImage, dialog }, changed: vi.fn() });
  const { control, send, sent, run, wait, close } = await fixture(tray.hooks, root);
  tray.init(control, true);
  cleanups.push(() => tray.close());
  run.mockResolvedValueOnce({ notes: ["view 1"], view: 1, details: "private", image: { mimeType: "image/jpeg", data: "YQ==" } });
  send(action, capture);
  const [denied, allowed] = await wait(2);
  expect(denied).toMatchObject({ id: 2, error: { code: -32001, message: expect.stringContaining("Assistente") } });
  expect([...Buffer.from(allowed.result.content[1].data, "base64")]).toEqual([0, 0, 0, 255, 123, 123, 123, 123]);
  expect(JSON.stringify(allowed)).not.toContain("private");
  expect(sent).toEqual([]);
  const menu = tray.items().find((item: { label: string }) => item.label === "Comandos locais");
  await menu.submenu.find((item: { label: string }) => item.label === "Parar tudo").click();
  expect(control.allowed("local/desktop")).toBe(false);
  expect(close).toHaveBeenCalledOnce();
});

it("keeps remote clients out of restricted modes and typed text out of the history", async () => {
  const activity = vi.fn(), filter = vi.fn((reply: object) => reply);
  const { control, send, sent, wait, remote } = await fixture({ mode: () => "assistant", activity, filter });
  control.allow("remote/desktop");
  expect(control.allowed("remote/desktop")).toBe(false);
  const blocked = new PassThrough();
  listeners.get(remote.desktop)!(blocked);
  expect(blocked.destroyed).toBe(true);
  send(capture, hidden, call("1", "list_windows"));
  const replies = await wait(3);
  expect(replies.map(reply => [reply.id, reply.error?.code])).toEqual(expect.arrayContaining([[3, -32001], [1, undefined], ["1", undefined]]));
  expect(sent).toEqual(["screenshot", "list_windows"]);
  expect(filter).toHaveBeenCalledTimes(2);
  expect(activity).not.toHaveBeenCalled();
  expect(JSON.stringify(control.history())).not.toContain("secret argument");
});

it("requires explicit authorization for every protected call and fails closed on filter errors", async () => {
  const activity = vi.fn(), window = { id: 7, pid: 70 };
  const authorize = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(Error()).mockResolvedValueOnce(window);
  const { send, run, wait } = await fixture({ mode: () => "protected", authorize, activity, filter: () => { throw Error(); } });
  send(capture, hidden, action, call(4, "open_app", { name: "a" }));
  const replies = await wait(4);
  expect(replies.every(reply => reply.error.code === -32001)).toBe(true);
  expect(authorize).toHaveBeenCalledTimes(3);
  expect(run).toHaveBeenCalledExactlyOnceWith("click", action.params.arguments, expect.objectContaining({ window }));
  expect(activity).toHaveBeenCalledExactlyOnceWith({ name: "click", background: true }, "local/desktop");
});

it.each(["pause", "forget", "expire", "mode"])("does not send an approved action after %s while waiting", async reason => {
  let mode = "protected", approve!: (window: object) => void;
  const authorize = vi.fn(() => new Promise<object>(resolve => { approve = resolve; }));
  const activity = vi.fn();
  const { control, send, sent, expire } = await fixture({ mode: () => mode, authorize, activity, filter: (r: unknown) => r });
  send(action);
  await vi.waitFor(() => expect(authorize).toHaveBeenCalled());
  if (reason === "pause") { control.stop(); control.allow("local/desktop"); }
  if (reason === "forget") control.forget("local");
  if (reason === "expire") expire();
  if (reason === "mode") mode = "free";
  approve({ id: 7, pid: 70 });
  await tick();
  expect(sent).toEqual([]);
  expect(activity).not.toHaveBeenCalled();
});

it("cancels an input that was still being prepared when access ended", async () => {
  const { control, send, sent, run, received } = await fixture();
  let ready!: () => void;
  run.mockImplementationOnce(async (name, _args, { before }) => {
    await new Promise<void>(resolve => { ready = resolve; });
    before({ name, background: true });
    sent.push(name);
    return { notes: [] };
  });
  send(action);
  await vi.waitFor(() => expect(run).toHaveBeenCalled());
  control.stop();
  control.allow("local/desktop");
  ready();
  await tick();
  expect(sent).toEqual([]);
  expect(received()).toEqual([]);
});

it("drops a response if paused during filtering, even after a new grant", async () => {
  let finish!: (r: unknown) => void;
  const filter = vi.fn(() => new Promise(resolve => { finish = resolve; }));
  const { control, send, received } = await fixture({ mode: () => "assistant", filter });
  send(capture);
  await vi.waitFor(() => expect(filter).toHaveBeenCalled());
  control.stop();
  control.allow("local/desktop");
  finish({ notes: ["ok"] });
  await tick();
  expect(received()).toEqual([]);
});

it("never returns a reply without its filter in restricted modes", async () => {
  const { send, wait } = await fixture({ mode: () => "assistant" });
  send(capture);
  expect((await wait(1))[0]).toMatchObject({ id: 1, error: { code: -32001 } });
});

it("closes on concurrent request ID reuse and on malformed messages", async () => {
  const first = await fixture();
  first.run.mockImplementation(() => new Promise(() => {}));
  first.send(capture, action, call(2, "list_windows"));
  await vi.waitFor(() => expect(first.close).toHaveBeenCalled());
  const second = await fixture();
  second.send({ id: 1, method: "tools/list" });
  await vi.waitFor(() => expect(second.close).toHaveBeenCalled());
});

it("routes voice through the authenticated local session without writing transcripts to history", async () => {
  const voiceTurn = vi.fn(() => ({ notes: ["transcrição privada"] }));
  const { send, wait, run, control } = await fixture({ voiceTurn });
  send(call(1, "voice_turn", { code: "123456" }), call(2, "voice_turn", { code: "123456", reply: "sem turno" }));
  const replies = await wait(2);
  expect(replies.find(r => r.id === 1).result.content[0].text).toBe("transcrição privada");
  expect(replies.find(r => r.id === 2).error.code).toBe(-32602);
  expect(voiceTurn).toHaveBeenCalledOnce();
  expect(run).not.toHaveBeenCalled();
  expect(JSON.stringify(control.history())).not.toMatch(/123456|privada/);
});
