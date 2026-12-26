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
  expect(options.enabled("remote/desktop")).toBe(false);
  await item("Assistente").click();
  expect(hooks.mode()).toBeNull();
  await item("Direita").click();
  expect(hooks.mode()).toBe("assistant");
  expect(control.stop).toHaveBeenCalledTimes(5);
  await item("Remover").click();
  expect(readPreferences(root).apps).toEqual([]);
});

const shot = (data: string, patch: object = {}) => ({ notes: ["view 1"], view: 1, details: "privado",
  image: { mimeType: "image/png", data: Buffer.concat([pngHeader, Buffer.alloc(16, data)]).toString("base64") }, ...patch });
const request = { name: "click", args: {} };

it("updates the incremental reference on every image and preserves it on text replies", async () => {
  const { hooks, item, options } = tray({ feedback: undefined });
  await item("Capturas incrementais").click();
  const session = {};
  const send = (reply: object) => hooks.filter(reply, request, "local/desktop", session);
  const first = shot("a"), second = shot("b"), text = { notes: ["ok"] };
  expect(send(first)).toBe(first);
  expect(send(second)).toBe(second);
  expect(send(text)).toBe(text);
  const same = send(shot("b"));
  expect(same.image).toBeUndefined();
  expect(same.details).toBe("privado");
  expect(same.notes.at(-1)).toContain("Sem alterações");
  options.close();
});

it("never sends unfiltered images or texts to incremental feedback and resets it on pause", async () => {
  const { hooks, item, feedback, control } = tray();
  const session = {}, reply = shot("a");
  expect(hooks.filter(reply, request, "local/desktop", session)).toBe(reply);
  expect(feedback.delta).not.toHaveBeenCalled();
  await item("Capturas incrementais").click();
  await item("Topo").click();
  const clean = hooks.filter(reply, request, "local/desktop", session);
  expect(clean.details).toBeUndefined();
  expect([...Buffer.from(clean.image.data, "base64").subarray(24, 28)]).toEqual([0, 0, 0, 255]);
  expect(feedback.delta).toHaveBeenCalledWith(clean, session);
  feedback.reset.mockClear();
  control.stop();
  expect(feedback.reset).toHaveBeenCalledOnce();
});

it("arms human activity and indicator only for foreground input after opt-in", async () => {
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
  const action = { name: "click", background: false, point: { x: 1, y: 2 } };
  hooks.activity(action, "local/desktop");
  expect(watcher.noteAction).toHaveBeenCalledOnce();
  expect(feedback.show).toHaveBeenCalledExactlyOnceWith(action);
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
  hooks.activity({ name: "open_app", background: true });
  hooks.activity({ name: "click", background: true });
  expect(watcher.noteAction).not.toHaveBeenCalled();
  hooks.activity({ name: "focus_window", background: false });
  expect(watcher.noteAction).toHaveBeenCalledOnce();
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
  const control = broker({ root, autoLocal: true, now: () => now, connect: vi.fn(),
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

it("shows successive live answers without dialogs and discards commands after closing", async () => {
  const panel = { update: vi.fn(), close: vi.fn() };
  const openPanel = vi.fn(async () => panel);
  const streamVoice = vi.fn(async ({ onReady, onCommand, signal }) => {
    onReady();
    await onCommand("Estado do acesso");
    onReady();
    expect(panel.update).toHaveBeenLastCalledWith(expect.stringContaining("Ouvindo"), "Estado do acesso", expect.stringContaining("pausado"));
    await onCommand(null);
    onReady();
    expect(panel.update).toHaveBeenLastCalledWith(expect.any(String), "Não entendi", expect.any(String));
    await onCommand("Encerrar voz");
    expect(signal.aborted).toBe(true);
    await onCommand("Parar tudo");
  });
  const { item, dialog, control, options } = tray({ openPanel, streamVoice });
  expect(streamVoice).not.toHaveBeenCalled();
  await item("Voz ao vivo").click();
  expect(panel.close).toHaveBeenCalledOnce();
  expect(streamVoice).toHaveBeenCalledOnce();
  expect(control.stop).not.toHaveBeenCalled();
  expect(dialog.showMessageBox).not.toHaveBeenCalled();
  expect(dialog.showErrorBox).not.toHaveBeenCalled();
  expect(options.listening()).toBe(false);
});

it("waits for the agent before opening the mic and displays the reply before listening again", async () => {
  const panel = { update: vi.fn(), close: vi.fn() };
  const streamVoice = vi.fn(async ({ onReady, onCommand }) => {
    onReady();
    await onCommand("Quanto é seis vezes sete?");
    onReady();
    await onCommand("Encerrar voz.");
  });
  const { item, hooks, control, dialog } = tray({ openPanel: async () => panel, streamVoice });
  control.allowed = () => true;
  const session = item("Conversa com IA").click();
  await Promise.resolve();
  expect(streamVoice).not.toHaveBeenCalled();
  const code = panel.update.mock.calls[0][2].match(/\d{6}/)[0];
  const owner = {};
  const request = new AbortController();
  const turn = await hooks.voiceTurn({ code }, owner, request.signal);
  expect(JSON.parse(turn.notes[0])).toEqual({ turn: 1, transcript: "Quanto é seis vezes sete?" });
  const next = hooks.voiceTurn({ code, turn: 1, reply: "42" }, owner, request.signal);
  await session;
  expect((await next).error).toBe("VOICE_OFF");
  expect(panel.update).toHaveBeenCalledWith("Resposta", "Quanto é seis vezes sete?", "42", true);
  expect(control.stop).toHaveBeenCalledWith("local/desktop");
  expect(panel.close).toHaveBeenCalledOnce();
  expect(dialog.showErrorBox).not.toHaveBeenCalled();
});
