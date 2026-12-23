import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// @ts-expect-error CommonJS in the Electron bundle.
import { readPreferences, savePreferences } from "../../desktop/tray-preferences.cjs";
// @ts-expect-error CommonJS in the Electron bundle.
import { createControls } from "../../desktop/tray-controls.cjs";
// @ts-expect-error CommonJS in the Electron bundle.
import { broker } from "../../desktop/broker.cjs";

let root: string, path: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pata-prefs-"));
  path = join(root, "preferences.json");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const app = "C:\\Apps\\Editor.exe";
it("starts free with every opt-in off and atomically replaces only validated preferences", () => {
  const first = readPreferences(root);
  expect(first).toEqual({ mode: "free", apps: [], masks: [], allowUnmasked: false, indicator: false, incremental: false, activity: false });
  savePreferences(root, first);
  const next = { ...first, mode: "protected", apps: [app], masks: ["top", "left"], activity: true };
  savePreferences(root, next);
  expect(readPreferences(root)).toEqual(next);
  for (const patch of [{ apps: ["relative.exe"] }, { masks: ["constructor"] }, { masks: ["top", "top"] },
    { mode: "other" }, { allowUnmasked: true }, { activity: 1 }, { voice: true }, { indicator: undefined }])
    expect(() => savePreferences(root, { ...next, ...patch })).toThrow();
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(next);
  expect(readdirSync(root)).toEqual(["preferences.json"]);
});
it("blocks on malformed or unreadable preferences and cleans up when replacement fails", () => {
  for (const value of ["", "{", "null", '{"mode":"free"}', '{"mode":"protected"}']) {
    writeFileSync(path, value);
    expect(readPreferences(root).mode).toBeNull();
  }
  rmSync(path);
  const prefs = readPreferences(root);
  mkdirSync(path);
  expect(() => savePreferences(root, prefs)).toThrow();
  expect(readPreferences(root).mode).toBeNull();
  expect(readdirSync(root)).toEqual(["preferences.json"]);
});

type Item = { label?: string, enabled?: boolean, checked?: boolean, submenu?: Item[], click: () => unknown };
const pngHeader = Buffer.from("89504e470d0a1a0a0000000d494844520000000200000002", "hex");
function tray(runtime: object = {}) {
  const dialog = {
    showMessageBox: vi.fn().mockResolvedValue({ response: 1 }), showErrorBox: vi.fn(),
    showOpenDialog: vi.fn().mockResolvedValue({ canceled: false, filePaths: [app] }),
  };
  const feedback = { show: vi.fn(), reset: vi.fn(), close: vi.fn(), delta: vi.fn((reply: unknown) => reply) };
  const nativeImage = {
    createFromBuffer: (buf: Buffer) => ({ isEmpty: () => false, getSize: () => ({ width: 2, height: 2 }),
      toBitmap: () => buf.length === 40 ? buf.subarray(pngHeader.length) : Buffer.alloc(16, buf[0]) }),
    createFromBitmap: (buf: Buffer) => ({ isEmpty: () => false, toPNG: () => Buffer.concat([pngHeader, buf]) }),
  };
  const options = createControls({ root, resources: root, electron: { dialog, nativeImage }, changed: vi.fn(), autoLocal: true },
    { platform: "win32", feedback, ...runtime });
  const control = { stop: vi.fn(() => options.hooks.stopped()), paired: () => true, allowed: () => false };
  options.init(control, true);
  function item(label: string) {
    const items: Item[] = options.items();
    const found = items.flatMap(i => [i, ...i.submenu ?? []]).find(i => i.label?.startsWith(label));
    if (!found) throw Error(label);
    return found;
  }
  return { options, hooks: options.hooks, item, control, dialog, feedback };
}

it("requires recovery confirmation after a read failure and stays blocked after a write failure", async () => {
  writeFileSync(path, "{");
  const { options, hooks, item, dialog } = tray();
  expect(hooks.mode()).toBeNull();
  expect(item("Bloqueado").checked).toBe(true);
  expect(options.enabled("local/desktop")).toBe(false);
  dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
  await item("Livre").click();
  expect(hooks.mode()).toBeNull();
  await item("Assistente").click();
  await item("Topo").click();
  expect(hooks.mode()).toBe("assistant");
  rmSync(path);
  mkdirSync(path);
  await item("Livre").click();
  expect(hooks.mode()).toBeNull();
  expect(dialog.showErrorBox).toHaveBeenCalled();
});

it("stops on policy changes, gates restricted modes and invalidates prior unmasked consent", async () => {
  const { options, hooks, item, control, dialog } = tray();
  expect(options.continuous()).toBe(true);
  await item("Protegido").click();
  expect(options.continuous()).toBe(false);
  expect(hooks.mode()).toBeNull();
  dialog.showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: ["relative.exe"] });
  await item("Adicionar").click();
  expect(dialog.showErrorBox).toHaveBeenCalled();
  await item("Adicionar").click();
  expect(readPreferences(root).apps).toEqual([app]);
  expect(hooks.mode()).toBeNull();
  await item("Permitir capturas").click();
  expect(hooks.mode()).toBe("protected");
  expect(options.enabled("local/chrome")).toBe(false);
  await item("Assistente").click();
  expect(hooks.mode()).toBeNull();
  await item("Direita").click();
  expect(hooks.mode()).toBe("assistant");
  expect(control.stop).toHaveBeenCalledTimes(5);
  await item("Remover").click();
  expect(readPreferences(root).apps).toEqual([]);
});

it("updates the incremental reference on click images and preserves it on text acknowledgements", async () => {
  const { hooks, item, options } = tray({ feedback: undefined });
  await item("Capturas incrementais").click();
  const session = {};
  const send = (name: string, block: object) => hooks.filter({ jsonrpc: "2.0", id: 1, result: { content: [block] } },
    { method: "tools/call", params: { name } }, "local/desktop", session).result.content[0];
  const a = { type: "image", mimeType: "image/jpeg", data: "YQ==" };
  const first = send("screenshot", a);
  expect(first.mimeType).toBe("image/png");
  expect(Buffer.from(send("click", { ...a, data: "Yg==" }).data, "base64").subarray(24)).toEqual(Buffer.alloc(16, 98));
  expect(send("screenshot", a)).toEqual(first);
  expect(send("click", { type: "text", text: "ok" }).text).toBe("ok");
  expect(send("screenshot", a).text).toContain("Sem alterações");
  options.close();
});

it("never sends unfiltered images to incremental feedback and resets it on pause", async () => {
  const { hooks, item, feedback, control } = tray();
  const request = { method: "tools/call", params: { name: "click" } };
  const reply = { jsonrpc: "2.0", id: 1, result: { content: [{ type: "image", mimeType: "image/jpeg", data: "YWJj" }], secret: true } };
  const session = {};
  expect(hooks.filter(reply, request, "local/desktop", session)).toBe(reply);
  expect(feedback.delta).not.toHaveBeenCalled();
  await item("Capturas incrementais").click();
  await item("Topo").click();
  const clean = hooks.filter(reply, request, "local/desktop", session);
  expect(clean.result.secret).toBeUndefined();
  expect(clean.result.content[0].mimeType).toBe("image/png");
  expect([...Buffer.from(clean.result.content[0].data, "base64").subarray(24, 28)]).toEqual([0, 0, 0, 255]);
  expect(feedback.delta).toHaveBeenCalledWith(clean, session);
  feedback.reset.mockClear();
  control.stop();
  expect(feedback.reset).toHaveBeenCalledOnce();
});

it("arms human activity and indicator only for allowed desktop inputs after opt-in", async () => {
  const watcher = { close: vi.fn(), noteAction: vi.fn() };
  const startActivity = vi.fn().mockReturnValue(watcher);
  const { item, hooks, feedback, control } = tray({ startActivity });
  expect(startActivity).not.toHaveBeenCalled();
  await item("Pausa automática").click();
  const { status, pause } = startActivity.mock.calls[0][0];
  status("Pausa automática e Esc duplo · iniciando");
  expect(hooks.mode()).toBeNull();
  status("Pausa automática e Esc duplo · ativos");
  await item("Indicador").click();
  for (const name of ["computer", "get_window_state", "click"])
    hooks.activity({ method: "tools/call", params: { name } }, "local/desktop");
  hooks.activity({ method: "tools/call", params: { name: "click" } }, "remote/chrome");
  expect(watcher.noteAction).toHaveBeenCalledOnce();
  expect(feedback.show).toHaveBeenCalledOnce();
  control.stop.mockClear();
  pause("Esc duplo");
  expect(control.stop).toHaveBeenCalledOnce();
  status("Pausa automática e Esc duplo · indisponíveis no Windows");
  expect(hooks.mode()).toBeNull();
  await item("Pausa automática").click();
  expect(watcher.close).toHaveBeenCalledOnce();
});

it("lets the person keep working during background actions without disarming the emergency stop", async () => {
  const watcher = { close: vi.fn(), noteAction: vi.fn() };
  const startActivity = vi.fn().mockReturnValue(watcher);
  const { item, hooks, control } = tray({ startActivity });
  await item("Pausa automática").click();
  const { status, pause } = startActivity.mock.calls[0][0];
  status("Pausa automática e Esc duplo · ativos");
  const act = (name: string, args: object) =>
    hooks.activity({ method: "tools/call", params: { name, arguments: args } }, "local/desktop");
  act("apps", { select: 9 });
  act("computer", { view: 2, actions: [{ click: { row: 1 } }] });
  expect(watcher.noteAction).not.toHaveBeenCalled();
  act("computer", { action: "left_click", coordinate: [20, 30] });
  act("click", { pid: 9, delivery_mode: "foreground", x: 20, y: 30 });
  act("bring_to_front", { pid: 9 });
  expect(watcher.noteAction).toHaveBeenCalledTimes(3);
  control.stop.mockClear();
  pause("Esc duplo");
  expect(control.stop).toHaveBeenCalledOnce();
});

it("starts voice only on demand, ignores stale commands after stop and supports manual commands", async () => {
  let finish!: (label: string) => void;
  const listen = vi.fn().mockImplementation(() => new Promise<string>(resolve => { finish = resolve; }));
  const { item, control, dialog } = tray({ listen });
  expect(listen).not.toHaveBeenCalled();
  const pending = item("Ouvir um").click();
  expect(item("Ouvindo").label).toContain("Cancelar");
  control.stop();
  expect(listen.mock.calls[0][0].signal.aborted).toBe(true);
  finish("Parar tudo");
  await pending;
  expect(control.stop).toHaveBeenCalledOnce();
  expect(dialog.showMessageBox).not.toHaveBeenCalled();
  listen.mockResolvedValueOnce("Estado do acesso");
  await item("Ouvir um").click();
  expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ message: "Estado do acesso" }));
  await item("Diagnóstico local").click();
  expect(dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.stringContaining("Atalho de parada") }));
});
it("identifies platform-specific features without starting helpers", () => {
  const startActivity = vi.fn();
  const { item } = tray({ platform: "linux", startActivity });
  for (const label of ["Voz local", "Pausa automática", "Protegido", "Aplicativos do Protegido"])
    expect(item(label).enabled).toBe(false);
  expect(startActivity).not.toHaveBeenCalled();
});

it("lets a user disable a previously enabled Windows watcher on an unsupported platform", async () => {
  savePreferences(root, { ...readPreferences(root), activity: true });
  const { hooks, item } = tray({ platform: "linux" });
  expect(hooks.mode()).toBeNull();
  expect(item("Pausa automática").enabled).toBe(true);
  await item("Pausa automática").click();
  expect(hooks.mode()).toBe("free");
});

it("discards pending permission changes on emergency stop", async () => {
  const { item, hooks, control } = tray();
  const confirmation = item("Protegido").click();
  control.stop();
  await confirmation;
  expect(hooks.mode()).toBe("free");
  const picker = item("Adicionar").click();
  control.stop();
  await picker;
  expect(readPreferences(root).apps).toEqual([]);
});

it.each(["free", "protected", "assistant", "stop during startup"])("limits automatic paired grants in %s", async name => {
  writeFileSync(join(root, "trusted-local.pub"), "paired");
  const mode = name === "stop during startup" ? "free" : name;
  const stopped = vi.fn();
  const createServer = () => ({
    once() { return this; }, listen(_path: string, ready: () => void) { ready(); }, close() {},
  });
  let now = 1;
  const control = broker({ root, autoLocal: true, now: () => now, commands: { desktop: ["driver"] },
    hooks: { mode: () => mode, stopped } }, { createServer });
  try {
    const startup = control.start();
    if (name === "stop during startup") control.stop();
    await startup;
    expect(control.allowed("local/desktop")).toBe(name === "free");
    control.allow("local/desktop");
    expect(control.allowed("local/desktop")).toBe(true);
    now += 600001;
    expect(control.allowed("local/desktop")).toBe(mode === "free");
    control.stop("local/desktop");
    expect(stopped).toHaveBeenCalledWith("local/desktop");
    expect(control.allowed("local/desktop")).toBe(false);
  } finally { control.close(); }
});
