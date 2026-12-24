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
const call = (args: Record<string, unknown> = {}, name = "screenshot") => ({ name, args });
const click = (view: number) => call({ view, x: 44, y: 55 }, "click");
const image = {
  mimeType: "image/png",
  // The guard reads IHDR from a PNG already decoded and rebuilt by privacy.redact.
  data: Buffer.from("89504e470d0a1a0a0000000d494844520000032000000258", "hex").toString("base64"),
};
const reply = { notes: ["view 5"], image, view: 5 };
const target = { id: 17, pid: 9 };

function fixture() {
  const inspect = vi.fn(async (point?: object) => ({ ...foreground, hit: point ? 34 : 0 }));
  const dialog = { showMessageBox: vi.fn(async () => ({ response: 1 })) };
  const guard = createGuard(inspect);
  const session = {}, apps = [exe];
  const authorize = (request: ReturnType<typeof call>, connection = session) =>
    guard.authorize(request, { dialog, apps, session: connection });
  async function capture() {
    const request = call();
    expect(await authorize(request)).toEqual(target);
    expect(guard.record(reply, request, session)).toBe(reply);
    return reply.view;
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

it("requires explicit local capture consent, names one window and serializes in-flight calls", async () => {
  const f = fixture(), request = call();
  expect(await f.authorize(request)).toEqual(target);
  expect(f.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
    cancelId: 0, defaultId: 0, detail: expect.stringContaining("outros apps"),
  }));
  expect(await f.authorize(call())).toBe(false);
  expect(f.guard.record(reply, request, {})).toBeNull();
  expect(f.guard.record(reply, call(), f.session)).toBeNull();
  expect(f.guard.record(reply, request, f.session)).toBe(reply);
  expect(f.guard.record(reply, request, f.session)).toBeNull();
  expect(await f.authorize(call({ window: 18 }))).toBe(false);
  expect(await f.authorize(call({ window: 17 }))).toEqual(target);
});

it.each([
  ["click", { x: 44, y: 55 }, "44, 55"],
  ["type_text", { x: 0, y: 0, text: "Olá!" }, "Olá!"],
  ["scroll", { x: 799, y: 599, direction: "down", amount: 3 }, "3 para baixo"],
  ["press_keys", { keys: ["enter"] }, "enter"],
])("confirms %s %j once and consumes its view", async (name, args, detail) => {
  const f = fixture(), view = await f.capture();
  const request = call({ view, ...args }, name);
  expect(await f.authorize(request, {})).toBe(false);
  expect(await f.authorize(request)).toEqual(target);
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(2);
  expect(f.dialog.showMessageBox).toHaveBeenLastCalledWith(expect.objectContaining({
    defaultId: 0, cancelId: 0, detail: expect.stringContaining(detail),
  }));
  const sent = { notes: ["Ação enviada"] };
  expect(f.guard.record(sent, request, f.session)).toBe(sent);
  expect(await f.authorize(call({ view, ...args }, name))).toBe(false);
});

it("blocks other tools, control numbers, shortcuts, foreground, extra buttons, invalid pixels and reused views", async () => {
  const f = fixture(), view = await f.capture();
  const at = { view, x: 1, y: 1 };
  for (const [name, args] of [
    ["press_keys", { view, keys: ["alt", "tab"] }], ["press_keys", { view, keys: ["win"] }], ["press_keys", { view, keys: ["f12"] }],
    ["press_keys", { view, keys: ["enter"], foreground: false }], ["click", { view, element: 3 }], ["click", { ...at, button: "right" }],
    ["click", { ...at, foreground: true }], ["click", { ...at, y: 600 }], ["click", { ...at, x: 800 }], ["click", { ...at, x: -1 }],
    ["click", { ...at, x: 1.1 }], ["click", { ...at, view: view + 1 }], ["drag", { view, from_x: 1, from_y: 1, to_x: 2, to_y: 2 }],
    ["type_text", { ...at, text: "a\nB" }], ["type_text", { ...at, text: "a".repeat(257) }], ["type_text", { view, text: "a" }],
    ["scroll", { view, direction: "down", amount: 3 }], ["menu", { view, path: ["a"] }], ["focus_window", { window: 17 }],
    ["open_app", { name: "a" }], ["list_windows", {}], ["screenshot", { display: 1 }], ["screenshot", { query: "a" }],
  ] as const) expect(await f.authorize(call(args, name)), name + JSON.stringify(args)).toBe(false);
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(1);
});

it("blocks a changed window, process, geometry, focused control or hit-test before or after consent", async () => {
  for (const patch of [{ pid: 7 }, { exe: "C:\\Other.exe" }, { hwnd: 19 }, { focus: 25 },
    { created: "111" }, { outer: { ...bounds, left: 1 } }, { hit: 0 }, { hit: 35 }]) {
    const f = fixture(), view = await f.capture();
    f.apps.push("C:\\Other.exe");
    f.inspect.mockResolvedValueOnce({ ...foreground, hit: 34 }).mockResolvedValueOnce({ ...foreground, hit: 34, ...patch });
    expect(await f.authorize(click(view))).toBe(false);
    expect(await f.authorize(click(view))).toBe(false);
  }
  const f = fixture(), view = await f.capture();
  f.inspect.mockResolvedValueOnce({ ...foreground, hwnd: 93, hit: 34 });
  expect(await f.authorize(click(view))).toBe(false);
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(1);
});

it("rejects cancellations, revocation, exceptions, bad images, overlapping dialogs and unsupported systems", async () => {
  const f = fixture();
  f.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 }).mockRejectedValueOnce(Error());
  expect(await f.authorize(call())).toBe(false);
  expect(await f.authorize(call())).toBe(false);
  f.inspect.mockRejectedValueOnce(Error());
  expect(await f.authorize(call())).toBe(false);
  for (const patch of [{ image: undefined }, { view: undefined }, { image: { ...image, data: "bogus" } }, { image: { ...image, mimeType: "image/jpeg" } }]) {
    const request = call();
    expect(await f.authorize(request)).toEqual(target);
    expect(f.guard.record({ ...reply, ...patch }, request, f.session)).toBeNull();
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
  const view = await f.capture();
  expect(await f.authorize(click(view))).toBe(false);
  expect(f.inspect).toHaveBeenCalledTimes(2);
});

it("does not accept a view after a privacy error or a rejected action", async () => {
  const f = fixture(), request = call();
  const blocked = { error: "CAPTURE_BLOCKED", notes: ["Bloqueado"], view: 5 };
  expect(await f.authorize(request)).toEqual(target);
  expect(f.guard.record(blocked, request, f.session)).toBe(blocked);
  expect(await f.authorize(click(5))).toBe(false);
  const view = await f.capture();
  f.dialog.showMessageBox.mockResolvedValueOnce({ response: 0 });
  expect(await f.authorize(click(view))).toBe(false);
  expect(await f.authorize(click(view))).toBe(false);
  expect(f.dialog.showMessageBox).toHaveBeenCalledTimes(3);
});
