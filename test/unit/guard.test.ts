import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
// @ts-expect-error Plain Electron module.
import { createGuard, validApp } from "../../desktop/guard.cjs";
// @ts-expect-error Plain Electron module.
import { script } from "../../desktop/guard-windows.cjs";

const exe = "C:\\Program Files\\Editor\\Editor.exe";
const bounds = { left: 20, top: 10, right: 820, bottom: 610 };
const foreground = { exe, hwnd: 17, pid: 9, focus: 24, created: "123456789", outer: bounds, visible: bounds, hit: 0 };
const call = (args: unknown = {}, name = "computer") =>
  ({ jsonrpc: "2.0", method: "tools/call", id: 7, params: { name, arguments: args } });
const step = (view: number, action: unknown) => call({ view, actions: [action] });
const click = { click: { point: [44, 55] } };
const image = {
  type: "image", mimeType: "image/png",
  // The guard reads IHDR from a PNG already decoded and rebuilt by privacy.redact.
  data: Buffer.from("89504e470d0a1a0a0000000d494844520000032000000258", "hex").toString("base64"),
};
const response = { jsonrpc: "2.0", id: 7, result: { content: [image], structuredContent: { view: 0 } } };

function fixture() {
  const inspect = vi.fn(async (point?: object) => ({ ...foreground, hit: point ? 34 : 0 }));
  const dialog = { showMessageBox: vi.fn(async () => ({ response: 1 })) };
  const guard = createGuard(inspect);
  const session = {}, apps = [exe];
  const authorize = (msg: ReturnType<typeof call>, connection = session) =>
    guard.authorize(msg, { dialog, apps, session: connection });
  async function capture() {
    const msg = call();
    expect(await authorize(msg)).toBe(true);
    const result = guard.record(response, msg, session).result;
    const view = result.structuredContent.view;
    expect(view).toBeGreaterThan(0);
    expect(result._meta["ai.cua/live"].view).toBe(view);
    expect(result.content).toEqual([image, { type: "text", text: JSON.stringify({ view }) }]);
    return { view, msg };
  }
  return { capture, authorize, inspect, dialog, apps, guard, session };
}

it("compares the full local executable path and denies missing, malformed or unknown identities", async () => {
  expect(validApp(exe)).toBe(true);
  for (const invalid of ["Editor.exe", "C:Editor.exe", "\\\\host\\Editor.exe", "C:\\..\\Editor.exe",
    "C:\\Demo\\.\\Editor.exe", "C:/Editor.exe", "C:\\doc:file.exe", "C:\\x.exe.lnk", "C:\\x\u202e.exe", null]) {
    expect(validApp(invalid)).toBe(false);
  }
  const f = fixture();
  for (const patch of [{ exe: "C:\\Other\\Editor.exe" }, { hwnd: 0 }, { pid: 0 }, { focus: 0 }, { created: "" }]) {
    f.inspect.mockResolvedValueOnce({ ...foreground, ...patch });
    expect(await f.authorize(call())).toBe(false);
  }
  f.apps.length = 0;
  expect(await f.authorize(call())).toBe(false);
  expect(f.dialog.showMessageBox).not.toHaveBeenCalled();
});

it("requires explicit local capture consent, binds the backend to a native window and serializes in-flight calls", async () => {
  const f = fixture(), msg = call();
  expect(await f.authorize(msg)).toBe(true);
  expect(f.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
    cancelId: 0, defaultId: 0, detail: expect.stringContaining("outros apps"),
  }));
  expect(msg.params).toEqual({ name: "get_window_state", arguments: {
    pid: 9, window_id: 17, session: expect.any(String), include_screenshot: true, include_accessibility_tree: false,
  } });
  expect(await f.authorize(call())).toBe(false);
  expect(f.guard.record(response, msg, {})).toBeNull();
  expect(f.guard.record(response, call(), f.session)).toBeNull();
  expect(f.guard.record({ ...response, id: 12 }, msg, f.session)).toBeNull();
  expect(f.guard.record(response, msg, f.session)).toBeTruthy();
  expect(f.guard.record(response, msg, f.session)).toBeNull();
});

it.each([
  [click, "click", { x: 44, y: 55 }, "44, 55"],
  [{ click: [44, 55] }, "click", { x: 44, y: 55 }, "44, 55"],
  [{ type: { point: [0, 0], value: "Olá!" } }, "type_text", { x: 0, y: 0, text: "Olá!" }, "Olá!"],
  [{ scroll: { x: 799, y: 599, direction: "down", amount: 3 } }, "scroll",
    { x: 799, y: 599, direction: "down", amount: 3 }, "3 para baixo"],
  [{ key: "enter" }, "press_key", { key: "enter" }, "enter"],
] as const)("confirms and pins each native action %j, drops unsolicited images and consumes its view", async (action, name, args, detail) => {
  const f = fixture(), { view, msg } = await f.capture();
  const input = step(view, action);
  expect(await f.authorize(input, {})).toBe(false);
  expect(await f.authorize(input)).toBe(true);
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(2);
  expect(f.dialog.showMessageBox).toHaveBeenLastCalledWith(expect.objectContaining({
    defaultId: 0, cancelId: 0, detail: expect.stringContaining(detail),
  }));
  expect(input.params).toEqual({ name, arguments: { target: { kind: "window", pid: 9, window_id: 17 },
    delivery_mode: "background", ...args, session: (msg.params.arguments as { session: string }).session } });
  expect(JSON.stringify(f.guard.record(response, input, f.session))).not.toContain(image.data);
  expect(await f.authorize(step(view, action))).toBe(false);
});

it("blocks unknown tools, targeting, escape shortcuts, text controls, batches, invalid pixels and reused identifiers", async () => {
  const f = fixture(), { view } = await f.capture();
  for (const action of [
    { key: "alt+tab" }, { key: "win" }, { key: "ctrl+esc" }, { key: "F12" }, { key: ["enter"] },
    { key: "enter", click: [1, 1] }, { menu: ["File", "Exit"] }, { click: "Save" },
    { click: { point: [1, 1], pid: 4 } }, { click: [0, 600] }, { click: [800, 0] },
    { click: [-1, 0] }, { click: [1.1, 0] }, { click: [2, 3, 4] }, { drag: [1, 2, 3, 4] },
    { type: { point: [1, 2], value: "a\nB" } }, { type: { point: [4, 5], value: "a".repeat(257) } },
    { scroll: { x: 5, y: 6, direction: "down", amount: 51 } },
  ]) expect(await f.authorize(step(view, action))).toBe(false);
  for (const msg of [call({ select: 9 }, "apps"), call({ pid: 9 }, "screenshot"), call({ key: "enter" }, "press_key"),
    call({ view, actions: [click, click] }), call({ view, actions: [click], target: {} }), step(view + 1, click)]) {
    expect(await f.authorize(msg)).toBe(false);
  }
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(1);
});

it("blocks a changed window, process, geometry, focused control or hit-test before or after consent", async () => {
  for (const patch of [{ pid: 7 }, { exe: "C:\\Other.exe" }, { hwnd: 19 }, { focus: 25 },
    { created: "111" }, { outer: { ...bounds, left: 1 } }, { hit: 0 }, { hit: 35 }]) {
    const f = fixture(), { view } = await f.capture();
    f.apps.push("C:\\Other.exe");
    f.inspect.mockResolvedValueOnce({ ...foreground, hit: 34 }).mockResolvedValueOnce({ ...foreground, hit: 34, ...patch });
    const input = step(view, click);
    expect(await f.authorize(input)).toBe(false);
    expect(input).toEqual(step(view, click));
    expect(await f.authorize(step(view, click))).toBe(false);
  }
  const f = fixture(), { view } = await f.capture();
  f.inspect.mockResolvedValueOnce({ ...foreground, hwnd: 93, hit: 34 });
  expect(await f.authorize(step(view, click))).toBe(false);
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(1);
});

it("rejects cancellations, revocation, exceptions, bad images, overlapping dialogs and unsupported systems", async () => {
  const f = fixture();
  f.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 }).mockRejectedValueOnce(Error());
  expect(await f.authorize(call())).toBe(false);
  expect(await f.authorize(call())).toBe(false);
  f.inspect.mockRejectedValueOnce(Error());
  expect(await f.authorize(call())).toBe(false);
  for (const content of [[], [image, image], [{ ...image, data: "bogus" }]]) {
    const msg = call();
    expect(await f.authorize(msg)).toBe(true);
    expect(f.guard.record({ ...response, result: { content } }, msg, f.session)).toBeNull();
  }
  f.dialog.showMessageBox.mockImplementationOnce(async () => {
    expect(await f.authorize(call(), {})).toBe(false);
    f.apps.length = 0;
    return { response: 1 };
  });
  expect(await f.authorize(call())).toBe(false);
  if (process.platform !== "win32") {
    expect(await createGuard().authorize(call(), { apps: [exe], session: {}, dialog: f.dialog })).toBe(false);
  }
});

it.runIf(process.platform === "win32")("compiles the Win32 helper without inspecting a desktop", () => {
  const program = join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const compile = script.split("[GuardWindow]::Inspect")[0];
  const result = execFileSync(program, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", compile + "[GuardWindow].Name"],
    { windowsHide: true, timeout: 15000, encoding: "utf8" });
  expect(result.trim()).toBe("GuardWindow");
}, 20000);

it("refuses scaled or ambiguous pointer frames even when the coordinates are inside the image", async () => {
  const f = fixture();
  const outer = { ...bounds, right: 1620 }, visible = { ...bounds, right: 1600 };
  f.inspect.mockResolvedValue({ ...foreground, outer, visible });
  const { view } = await f.capture();
  expect(await f.authorize(step(view, click))).toBe(false);
  expect(f.inspect).toHaveBeenCalledTimes(2);
});

it("does not mint a new view after a privacy error or a rejected action", async () => {
  const f = fixture(), msg = call();
  const blocked = { id: msg.id, jsonrpc: "2.0", error: { code: -32003, message: "Bloqueado" } };
  expect(await f.authorize(msg)).toBe(true);
  expect(f.guard.record(blocked, msg, f.session)).toBe(blocked);
  const { view } = await f.capture();
  f.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
  expect(await f.authorize(step(view, click))).toBe(false);
  expect(await f.authorize(step(view, click))).toBe(false);
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(3);
});
