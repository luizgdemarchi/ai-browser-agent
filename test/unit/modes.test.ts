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

const call = (id: number | string, name: string, args: unknown = {}) =>
  ({ jsonrpc: "2.0", method: "tools/call", id, params: { name, arguments: args } });
const frame = (msg: unknown) => JSON.stringify(msg) + "\n";
const response = (id: number | string, text = "private") => ({jsonrpc:"2.0", id, result:{text}});
const capture = call(1, "computer", { action: "screenshot" });
const action = call(2, "computer", { view: 42, actions: [{ click:"Increment" }] });
const hidden = call(3, "type_text", {text:"secret argument"});

it("allows only exact passive shapes in assistant mode", () => {
  for (const msg of [capture, call(1, "computer"), call(1, "screenshot"), call(1, "get_cursor_position")]) {
    expect(isObservation(msg)).toBe(true);
    expect(permitted("assistant", msg, true)).toBe(true);
  }
  for (const msg of [
    action, hidden, call(1, "computer", null), call(1, "computer", []),
    call(1, "computer", { action:"screenshot", actions:[{click:"OK"}] }),
    call(1, "computer", { action:"screenshot", text:"hidden" }),
    call(1, "computer", { stop:true }), call(1, "screenshot", { path:"/file" }),
    call(1, "get_cursor_position", { x:42 }), call(1, "apps", {launch:"X"}),
    call(1, "browser"), call(1, "recording"), call(1, "get_window_state"), call(1, "list_windows"),
  ]) expect(permitted("assistant", msg, true)).toBe(false);
  expect(permitted("protected", action, true)).toBe(true);
  expect(permitted("protected", call(1, "computer", {view:1, actions:[{key:"A"},{key:"B"}]}), true)).toBe(false);
  expect(permitted("protected", call(1, "computer", {view:1, actions:[{key:"A", type:"B"}]}), true)).toBe(false);
  for (const mode of ["assistant","protected"]) {
    expect(permitted(mode, capture, false)).toBe(false);
    for (const key of ["local/chrome", "remote/desktop", "remote/chrome"]) expect(channelAllowed(mode, key)).toBe(false);
  }
  expect(modeOf({})).toBe("free");
  expect(modeOf({mode:()=> "typo"})).toBeNull();
  expect(modeOf({mode:()=> {throw Error();}})).toBeNull();
});

// Replace only the OS endpoints. Pairing, async streams, JSON-RPC routing and the
// actual broker run unchanged, also on CI hosts where listening is unavailable.
// @ts-expect-error Plain Electron module.
import { broker } from "../../desktop/broker.cjs";
const listeners = new Map<string, (socket: Duplex) => void>();
const createServer = (accept: (socket: Duplex) => void) => ({
  once() { return this; },
  listen(path: string, done: () => void) { listeners.set(path, accept); done(); },
  close() {},
});
let driver: {stdin: PassThrough, stdout: PassThrough, kill: ReturnType<typeof vi.fn>};
const spawn = () => {
  driver = Object.assign(new PassThrough(), {
    stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn(),
  });
  return driver;
};
const cleanups: Array<() => void> = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); listeners.clear(); });

async function fixture(hooks?: object, root = mkdtempSync(join(tmpdir(), "pata-guard-"))) {
  const pair = generateKeyPairSync("ed25519");
  const pub = pair.publicKey.export({type:"spki",format:"der"}).toString("base64");
  for (const source of ["local","remote"]) writeFileSync(join(root, "trusted-" + source + ".pub"), pub);
  let time = 1000;
  const control = broker({ root, commands:{desktop:["driver"], chrome:["chrome"]}, hooks, now:()=>time }, {spawn,createServer});
  cleanups.push(() => { control.close(); rmSync(root, {recursive:true,force:true}); });
  const { local, remote } = await control.start();
  const received: string[] = [];
  const socket = Object.assign(new Duplex({
    read() {},
    write(chunk, _encoding, done) { received.push(String(chunk)); done(); },
  }), { setTimeout() {} });
  listeners.get(local.desktop)!(socket);
  const challenge = received.shift()!.trim();
  socket.push(pub+" "+sign(null, Buffer.from(challenge), pair.privateKey).toString("base64")+"\n");
  await vi.waitFor(() => expect(received.shift()).toBe("OK\n"));
  control.allow("local/desktop");
  const sent: string[] = [];
  driver.stdin.on("data", chunk => sent.push(String(chunk)));
  const send = (...msgs: unknown[]) => socket.push(msgs.map(frame).join(""));
  return { control, send, sent, received, local, remote, expire:()=>{time+=600001;} };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
it("enforces the tray's Assistant mode, masks driver replies and revokes the session on local stop", async () => {
  const root = mkdtempSync(join(tmpdir(), "pata-assistant-"));
  savePreferences(root, { ...readPreferences(root), mode: "assistant", masks: ["top"] });
  const nativeImage = {
    createFromBuffer: () => ({ isEmpty: () => false, getSize: () => ({ width: 1, height: 2 }),
      toBitmap: () => Buffer.alloc(8, 123) }),
    createFromBitmap: (pixels: Buffer) => ({ isEmpty: () => false, toPNG: () => pixels }),
  };
  const dialog = { showMessageBox: vi.fn() };
  const tray = createControls({ root, resources: root, electron: { nativeImage, dialog }, changed: vi.fn() });
  const { control, send, sent, received } = await fixture(tray.hooks, root);
  tray.init(control, true);
  cleanups.push(() => tray.close());
  send(action, capture);
  await vi.waitFor(() => expect(sent).toEqual([frame(capture)]));
  driver.stdout.write(frame({ jsonrpc: "2.0", id: 1, result: {
    content: [{ type: "image", mimeType: "image/jpeg", data: "YQ==" }, { type: "text", text: "private" }],
    structuredContent: { view: 42, secret: "private" },
  } }));
  await vi.waitFor(() => expect(received).toHaveLength(2));
  expect(JSON.parse(received[0])).toMatchObject({ id: 2, error: { code: -32001 } });
  const result = JSON.parse(received[1]).result;
  expect([...Buffer.from(result.content[0].data, "base64")]).toEqual([0, 0, 0, 255, 123, 123, 123, 123]);
  expect(result.structuredContent).toEqual({ view: 42 });
  expect(received.join("")).not.toContain("private");
  const menu = tray.items().find((item: { label: string }) => item.label === "Comandos locais");
  await menu.submenu.find((item: { label: string }) => item.label === "Parar tudo").click();
  expect(control.allowed("local/desktop")).toBe(false);
  expect(driver.kill).toHaveBeenCalledOnce();
});

it("blocks alternative channels, correlates typed IDs and never mixes a denial into a split response", async () => {
  const activity = vi.fn();
  const filter = vi.fn(async (_res, msg, key) => response(msg.id, key + "/" + msg.params.name));
  const {control, send, sent, received, local, remote} = await fixture({mode:()=>"assistant", activity, filter});
  for (const [key, path] of [["local/chrome",local.chrome], ["remote/desktop",remote.desktop], ["remote/chrome",remote.chrome]]) {
    control.allow(key);
    expect(control.allowed(key)).toBe(false);
    const blocked = new PassThrough();
    listeners.get(path)!(blocked);
    expect(blocked.destroyed).toBe(true);
  }
  const second = call("1", "get_cursor_position");
  send(capture, second);
  await vi.waitFor(() => expect(sent).toEqual([frame(capture),frame(second)]));
  driver.stdout.write(frame(response("1")).slice(0,18));
  send(hidden);
  await vi.waitFor(() => expect(received).toHaveLength(1));
  driver.stdout.write(frame(response("1")).slice(18) + frame(response(1)));
  await vi.waitFor(() => expect(received).toHaveLength(3));
  expect(received.map(line=>JSON.parse(line))).toEqual([
    expect.objectContaining({id:3, error:expect.anything()}),
    response("1","local/desktop/get_cursor_position"), response(1,"local/desktop/computer"),
  ]);
  expect(filter).toHaveBeenCalledTimes(2);
  expect(activity).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(control.history())).not.toContain("secret argument");
});
it("requires explicit authorization for every protected call, including captures, and fails closed on filter errors", async () => {
  const activity = vi.fn();
  const authorize = vi.fn().mockResolvedValueOnce(false).mockRejectedValueOnce(Error()).mockResolvedValueOnce(true);
  const {send, sent, received} = await fixture({mode:()=>"protected", authorize, activity, filter:()=>{throw Error();}});
  send(capture, hidden, action);
  await vi.waitFor(() => expect(sent).toEqual([frame(action)]));
  driver.stdout.write(frame(response(2)));
  await vi.waitFor(() => expect(received).toHaveLength(3));
  expect(received.every(line=>JSON.parse(line).error.code === -32001)).toBe(true);
  expect(authorize).toHaveBeenCalledTimes(3);
  expect(activity).toHaveBeenCalledExactlyOnceWith(action,"local/desktop");
});
it.each(["pause", "forget", "expire", "mode"])("does not send an approved action after %s while waiting", async reason => {
  let mode = "protected", approve!: (ok: boolean) => void;
  const authorize = vi.fn(()=>new Promise<boolean>(resolve=>{approve=resolve;}));
  const activity = vi.fn();
  const {control, send, sent, expire} = await fixture({mode:()=>mode, authorize, activity, filter: (r: unknown)=>r});
  send(action);
  await vi.waitFor(() => expect(authorize).toHaveBeenCalled());
  if (reason === "pause") { control.stop(); control.allow("local/desktop"); }
  if (reason === "forget") control.forget("local");
  if (reason === "expire") expire();
  if (reason === "mode") mode = "free";
  approve(true);
  await tick();
  expect(sent).toEqual([]);
  expect(activity).not.toHaveBeenCalled();
});
it("drops a response if paused during filtering, even after a new grant", async () => {
  let finish!: (r: unknown) => void;
  const filter = vi.fn(()=>new Promise(resolve=>{finish=resolve;}));
  const {control, send, sent, received} = await fixture({mode:()=>"assistant", filter});
  send(capture);
  await vi.waitFor(() => expect(sent).toHaveLength(1));
  driver.stdout.write(frame(response(1)));
  await vi.waitFor(() => expect(filter).toHaveBeenCalled());
  control.stop();
  control.allow("local/desktop");
  finish(response(1));
  await tick();
  expect(received).toEqual([]);
});


it("preserves discovery and arbitrary tools with no hooks", async () => {
  const {send, sent, received} = await fixture();
  const list = {jsonrpc:"2.0",id:0,method:"tools/list"};
  const tool = call(1,"some_new_tool");
  send(list, tool);
  await vi.waitFor(() => expect(sent).toEqual([frame(list),frame(tool)]));
  driver.stdout.write(frame(response(0))+frame(response(1)));
  await vi.waitFor(() => expect(received).toEqual([frame(response(0)),frame(response(1))]));
});
it("denies protected requests when the required hook is missing", async () => {
  const {send, sent, received} = await fixture({mode:()=>"protected"});
  send(capture, hidden);
  await vi.waitFor(() => expect(received).toHaveLength(2));
  expect(sent).toEqual([]);
  expect(received.every(line=>JSON.parse(line).error.code === -32001)).toBe(true);
});
it("closes on concurrent request ID reuse before a tool can impersonate discovery", async () => {
  const {send, sent} = await fixture({mode:()=>"assistant",filter:(r: unknown)=>r});
  send(capture, {jsonrpc:"2.0",id:1,method:"ping"});
  await vi.waitFor(() => expect(driver.kill).toHaveBeenCalled());
  expect(sent).toEqual([frame(capture)]);
});
