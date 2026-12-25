import { expect, it, vi } from "vitest";
// @ts-expect-error Plain Electron module.
import { createComputer } from "../../desktop/computer.cjs";
// @ts-expect-error Plain Electron module.
import { validate } from "../../desktop/tools.cjs";

type Args = Record<string, unknown>;
type Win = { window_id: number, pid: number, app_name: string, title: string, z_index: number,
  bounds: { x: number, y: number, width: number, height: number }, is_on_screen: boolean, minimized: boolean };
const win = (window_id: number, z_index: number, patch: Partial<Win> = {}): Win => ({ window_id, pid: window_id * 10, z_index,
  app_name: "app" + window_id + ".exe", title: "Janela " + window_id, bounds: { x: 0, y: 0, width: 800, height: 600 },
  is_on_screen: true, minimized: false, ...patch });
const OWN = 999;

function fixture({ platform = "win32" } = {}) {
  const state = {
    windows: [win(1, 5), win(2, 4), win(3, 1, { minimized: true, is_on_screen: false })],
    snapshot: 0, results: {} as Record<string, unknown>, state: {} as Args,
  };
  const driver = { close: vi.fn(), call: vi.fn(async (name: string, args: Args): Promise<unknown> => {
    if (name === "list_windows") return { structuredContent: { windows: state.windows } };
    if (name === "get_window_state") {
      const found = state.windows.find(item => item.window_id === args.window_id && item.pid === args.pid);
      if (!found || found.minimized) return { isError: true, content: [{ type: "text", text: "sem imagem" }] };
      return { content: [{ type: "image", mimeType: "image/png", data: "YQ==" }], structuredContent: {
        snapshot_id: "s0000000" + ++state.snapshot, screenshot_width: 800, screenshot_height: 600, element_count: 2,
        window_title: found.title, tree_markdown: "- [0] Edit \"Nome\"\n- [1] Button \"Salvar\"", ...state.state } };
    }
    const result = state.results[name];
    return typeof result === "function" ? result(args) : result ?? { content: [], structuredContent: { effect: "confirmed" } };
  }) };
  const displays = {
    list: () => [{ number: 1, id: 11, width: 1920, height: 1080, x: 0, y: 0, primary: true }],
    containing: () => 1,
    capture: vi.fn(async (number: number) => ({ image: { mimeType: "image/png", data: "ZA==" }, width: 960, height: 540, display: { id: 11, number } })),
    point: vi.fn((_view, x: number, y: number) => ({ dip: { x, y }, native: { x: x * 2, y: y * 2 } })),
  };
  const computer = createComputer({ driver, displays, ownPid: OWN, platform, settle: 0, ownTitle: "indicador" });
  const before = vi.fn();
  const run = (name: string, args: Args = {}, context: Args = {}) => {
    expect(validate(name, args)).toBeUndefined();
    return computer.run(name, args, { before, ...context });
  };
  const inputs = () => driver.call.mock.calls.filter(([name]) => !["list_windows", "list_apps", "get_window_state"].includes(name));
  return { state, driver, displays, run, before, inputs, computer };
}

it("lists windows front to back and hides its own, hidden and nameless ones", async () => {
  const { state, run } = fixture();
  state.windows.push(win(4, 9, { pid: OWN, title: "pata-desktop" }), win(5, 8, { is_on_screen: false }),
    win(6, 7, { title: "", bounds: { x: 0, y: 1040, width: 1920, height: 40 } }), win(7, 6, { title: "" }));
  const reply = await run("list_windows");
  expect(reply.details.split("\n")).toEqual([
    '[7] app7.exe · "" · monitor 1', '[1] app1.exe · "Janela 1" · monitor 1 · na frente',
    '[2] app2.exe · "Janela 2" · monitor 1', '[3] app3.exe · "Janela 3" · minimizada']);
  expect(reply.discreet).toContain("[1] app1.exe");
  expect(reply.discreet).not.toContain("Janela");
  expect((await run("list_windows", { app: "JANELA 2" })).details).toBe('[2] app2.exe · "Janela 2" · monitor 1');
});

it("captures the front window by default and returns numbered controls with a view", async () => {
  const { run, driver } = fixture();
  const reply = await run("screenshot");
  expect(driver.call).toHaveBeenLastCalledWith("get_window_state",
    { pid: 10, window_id: 1, max_image_dimension: 1568, include_accessibility_tree: true });
  expect(reply).toMatchObject({ view: 1, image: { data: "YQ==" }, notes: ["view 1 · janela 1 · imagem de 800×600 px"] });
  expect(reply.details).toContain('[1] Button "Salvar"');
  await run("screenshot", { window: 2, query: "Salvar" });
  expect(driver.call).toHaveBeenLastCalledWith("get_window_state", expect.objectContaining({ window_id: 2, query: "Salvar" }));
});

it("acts in the background on the window of the view and returns a new view to verify", async () => {
  const { run, before, inputs } = fixture();
  await run("screenshot", { window: 2 });
  const reply = await run("click", { view: 1, element: 1 });
  expect(inputs()).toEqual([["click", { pid: 20, window_id: 2, element_token: "s00000001:1",
    delivery_mode: "background", button: "left", count: 1 }]]);
  expect(before).toHaveBeenCalledExactlyOnceWith({ name: "click", background: true, point: undefined });
  expect(reply).toMatchObject({ view: 2, notes: ["Ação concluída.", "view 2 · janela 2 · imagem de 800×600 px"] });
  await expect(run("click", { view: 1, element: 1 })).rejects.toMatchObject({ code: "STALE_VIEW" });
  expect(inputs()).toHaveLength(1);
});

it.each([
  ["type_text", { text: "olá", x: 4, y: 5 }, "type_text", { text: "olá", x: 4, y: 5, literal: true, delivery_mode: "background" }],
  ["type_text", { text: "a", foreground: true }, "type_text", { text: "a", literal: true, delivery_mode: "foreground" }],
  ["set_value", { element: 0, value: "" }, "set_value", { element_token: "s00000001:0", value: "" }],
  ["press_keys", { keys: ["enter"], element: 0 }, "press_key", { key: "enter", element_token: "s00000001:0", delivery_mode: "background" }],
  ["press_keys", { keys: ["ctrl", "s"] }, "hotkey", { keys: ["ctrl", "s"], delivery_mode: "background" }],
  ["scroll", { direction: "down" }, "scroll", { direction: "down", amount: 3, delivery_mode: "background" }],
  ["drag", { from_x: 1, from_y: 2, to_x: 3, to_y: 4 }, "drag", { from_x: 1, from_y: 2, to_x: 3, to_y: 4, delivery_mode: "background" }],
  ["menu", { path: ["Arquivo", "Sair"], foreground: true }, "invoke_menu", { path: ["Arquivo", "Sair"], delivery_mode: "foreground" }],
  ["click", { x: 1, y: 2, button: "right", count: 2, modifiers: ["ctrl"] }, "click",
    { x: 1, y: 2, button: "right", count: 2, modifier: ["ctrl"], delivery_mode: "background" }],
])("maps %s %j to the native request", async (name, args, native, expected) => {
  const { run, inputs } = fixture();
  await run("screenshot", { window: 1 });
  await run(name, { view: 1, ...args });
  expect(inputs()).toEqual([[native, { pid: 10, window_id: 1, ...expected }]]);
});

it("explains when the application needs the foreground and keeps the view for another attempt", async () => {
  const { run, state, inputs } = fixture();
  await run("screenshot", { window: 1 });
  for (const code of ["background_unavailable", "background_occluded"]) {
    state.results.press_key = { isError: true, structuredContent: { code }, content: [{ type: "text", text: "driver detail" }] };
    await expect(run("press_keys", { view: 1, keys: ["enter"] })).rejects.toMatchObject({ code: "FOREGROUND_REQUIRED", details: "driver detail" });
  }
  state.results.press_key = { structuredContent: { refusal: { code: "background_uipi_blocked" }, effect: "refused" } };
  await expect(run("press_keys", { view: 1, keys: ["enter"] })).rejects.toMatchObject({ code: "ELEVATED_WINDOW" });
  await expect(run("press_keys", { view: 1, keys: ["enter"], foreground: true })).rejects.toMatchObject({ code: "ELEVATED_WINDOW" });
  state.results.press_key = undefined;
  await expect(run("press_keys", { view: 1, keys: ["enter"], foreground: true })).resolves.toMatchObject({ view: 2 });
  expect(inputs().at(-1)?.[1]).toMatchObject({ delivery_mode: "foreground" });
});

it("asks first for what would raise a window or be ignored on Windows", async () => {
  const { run, state, inputs } = fixture();
  state.windows[1].app_name = "WindowsTerminal.exe";
  await run("screenshot", { window: 1 });
  await run("screenshot", { window: 2 });
  await expect(run("menu", { view: 1, path: ["Arquivo", "Sair"] })).rejects.toMatchObject({ code: "FOREGROUND_REQUIRED" });
  await expect(run("press_keys", { view: 2, keys: ["enter"] })).rejects.toMatchObject({ code: "FOREGROUND_REQUIRED" });
  expect(inputs()).toEqual([]);
  await run("press_keys", { view: 2, keys: ["enter"], foreground: true });
  expect(inputs()).toHaveLength(1);

  const mac = fixture({ platform: "darwin" });
  await mac.run("screenshot", { window: 1 });
  await mac.run("menu", { view: 1, path: ["Arquivo", "Sair"] });
  expect(mac.inputs()).toEqual([["invoke_menu", { pid: 10, window_id: 1, path: ["Arquivo", "Sair"], delivery_mode: "background" }]]);
});

it("drops the view after an uncertain failure and never retries by itself", async () => {
  const { run, state, inputs } = fixture();
  await run("screenshot", { window: 1 });
  state.results.click = { isError: true, content: [{ type: "text", text: "?" }] };
  await expect(run("click", { view: 1, element: 1 })).rejects.toMatchObject({ code: "ACTION_FAILED" });
  await expect(run("click", { view: 1, element: 1 })).rejects.toMatchObject({ code: "STALE_VIEW" });
  expect(inputs()).toHaveLength(1);
});

it("reports suspected no-ops, new windows and a window that closed after the action", async () => {
  const { run, state } = fixture();
  await run("screenshot", { window: 1 });
  state.results.click = () => {
    state.windows.push(win(8, 9, { title: "Confirmar" }));
    return { structuredContent: { effect: "suspected_noop" } };
  };
  const first = await run("click", { view: 1, element: 1 });
  expect(first.notes[0]).toContain("não mostrou mudança");
  expect(first.details).toMatch(/^Janelas novas:\n\[8\] app8.exe · "Confirmar"/);
  expect(first.discreet).not.toContain("Confirmar");
  state.results.click = () => { state.windows = state.windows.filter(item => item.window_id !== 1); return { structuredContent: {} }; };
  const second = await run("click", { view: 2, element: 1 });
  expect(second.image).toBeUndefined();
  expect(second.notes.join()).toContain("não está mais disponível");
  expect(second.details).toContain("[8]");
});

it("asks for the foreground before using a whole monitor and maps the point", async () => {
  const { run, inputs, before, state } = fixture();
  expect(await run("screenshot", { display: 1 })).toMatchObject({ view: 1, image: { data: "ZA==" } });
  await expect(run("click", { view: 1, x: 10, y: 20 })).rejects.toMatchObject({ code: "FOREGROUND_REQUIRED" });
  expect(inputs()).toEqual([]);
  expect(await run("click", { view: 1, x: 10, y: 20, foreground: true })).toMatchObject({ view: 2 });
  expect(inputs()).toEqual([["click", { scope: "desktop", x: 20, y: 40, delivery_mode: "foreground", button: "left", count: 1 }]]);
  expect(before).toHaveBeenCalledExactlyOnceWith({ name: "click", background: false, point: { x: 10, y: 20 } });
  await run("hover", { view: 2, x: 1, y: 1, foreground: true });
  expect(inputs().at(-1)).toEqual(["move_cursor", { scope: "desktop", x: 2, y: 2 }]);
  await run("press_keys", { view: 3, keys: ["alt", "tab"], foreground: true });
  expect(inputs().at(-1)).toEqual(["hotkey", { scope: "desktop", keys: ["alt", "tab"] }]);
  // A background action on a window also changes what the monitor shows.
  await run("screenshot", { window: 1 });
  await run("click", { view: 5, element: 1 });
  await expect(run("click", { view: 4, x: 1, y: 1, foreground: true })).rejects.toMatchObject({ code: "STALE_VIEW" });
  expect(state.snapshot).toBe(2);
});

it("refuses points outside the image and controls that the view cannot have", async () => {
  const { run, inputs, state } = fixture();
  await run("screenshot", { window: 1 });
  await expect(run("click", { view: 1, x: 800, y: 0 })).rejects.toMatchObject({ code: "OUT_OF_IMAGE" });
  await expect(run("drag", { view: 1, from_x: 0, from_y: 0, to_x: 0, to_y: 600 })).rejects.toMatchObject({ code: "OUT_OF_IMAGE" });
  await expect(run("hover", { view: 1, x: 0, y: 0, foreground: true })).rejects.toMatchObject({ code: "DISPLAY_VIEW_REQUIRED" });
  await run("screenshot", { display: 1 });
  for (const [name, args] of [["click", { element: 1 }], ["menu", { path: ["a"] }], ["set_value", { element: 1, value: "" }], ["type_text", { text: "a", x: 1, y: 1 }]] as const)
    await expect(run(name, { view: 2, ...args })).rejects.toMatchObject({ code: "WINDOW_VIEW_REQUIRED" });
  state.state = { snapshot_id: undefined };
  await run("screenshot", { window: 1 });
  await expect(run("click", { view: 3, element: 1 })).rejects.toMatchObject({ code: "ELEMENT_NOT_FOUND" });
  expect(inputs()).toEqual([]);
});

it("never answers the tray's own dialogs, menus or windows", async () => {
  const { run, state, inputs } = fixture();
  await run("screenshot", { display: 1 });
  state.windows.push(win(4, 9, { pid: OWN, title: "pata-desktop", bounds: { x: 100, y: 100, width: 50, height: 50 } }));
  for (const [name, args] of [["click", { x: 55, y: 55 }], ["hover", { x: 55, y: 55 }], ["press_keys", { keys: ["enter"] }],
    ["type_text", { text: "a" }], ["drag", { from_x: 0, from_y: 0, to_x: 55, to_y: 55 }]] as const)
    await expect(run(name, { view: 1, ...args, foreground: true })).rejects.toMatchObject({ code: "PROTECTED_WINDOW" });
  await expect(run("focus_window", { window: 4 })).rejects.toMatchObject({ code: "WINDOW_NOT_FOUND" });
  await expect(run("focus_window", { window: 1 })).rejects.toMatchObject({ code: "PROTECTED_WINDOW" });
  await expect(run("screenshot", { window: 4 })).rejects.toMatchObject({ code: "WINDOW_NOT_FOUND" });
  expect(inputs()).toEqual([]);
  // The action marker is click-through and may still cover the last target.
  state.windows.splice(-1, 1, win(4, 9, { pid: OWN, title: "indicador", bounds: { x: 100, y: 100, width: 64, height: 64 } }));
  await expect(run("click", { view: 1, x: 55, y: 55, foreground: true })).resolves.toHaveProperty("view");
});

it("sends nothing when access ends right before the input", async () => {
  const { run, before, inputs } = fixture();
  await run("screenshot", { window: 1 });
  before.mockImplementation(() => { throw Object.assign(Error(), { code: "ACCESS_DENIED" }); });
  for (const [name, args] of [["click", { view: 1, element: 1 }], ["open_app", { name: "Calculadora" }], ["focus_window", { window: 1 }]] as const)
    await expect(run(name, args)).rejects.toMatchObject({ code: "ACCESS_DENIED" });
  expect(inputs()).toEqual([]);
});

it("opens applications and addresses without choosing an unrelated window", async () => {
  const { run, state, inputs } = fixture();
  state.results.launch_app = () => { state.windows.push(win(8, 9)); return { structuredContent: { windows: [{ window_id: 8 }] } }; };
  expect(await run("open_app", { name: "Calculadora" })).toMatchObject({ view: 1, notes: ["Aberto em segundo plano.", expect.stringContaining("janela 8")] });
  state.results.launch_app = { structuredContent: { windows: [] } };
  const reply = await run("open_app", { url: "https://example.com" });
  expect(inputs().at(-1)).toEqual(["launch_app", { urls: ["https://example.com"] }]);
  expect(reply.view).toBeUndefined();
  expect(reply.notes[0]).toContain("navegador já existente");
  expect(reply.details).toContain("[8]");
  state.results.launch_app = { structuredContent: { windows: [{ window_id: 2 }] } };
  expect(await run("open_app", { name: "Editor" })).toMatchObject({ view: 2, notes: ["Aberto em segundo plano.", expect.stringContaining("janela 2")] });
  state.results.launch_app = { isError: true, content: [] };
  await expect(run("open_app", { name: "Nada" })).rejects.toMatchObject({ code: "APP_NOT_FOUND" });
});

it("gives the keyboard back when an application takes it while opening", async () => {
  const { state, run, inputs } = fixture();
  let active = 20; // The person types in window 2, below window 1.
  state.results.list_apps = () => ({ structuredContent: { apps: [{ pid: 0, active: false }, { pid: active, active: true }] } });
  state.results.launch_app = () => { state.windows.push(win(8, 9)); active = 80; return { structuredContent: {} }; };
  const taken = await run("open_app", { name: "Calculadora" });
  expect(inputs()).toEqual([["launch_app", { name: "Calculadora" }], ["bring_to_front", { pid: 20, window_id: 2 }]]);
  expect(taken.notes[0]).toContain("voltou para a frente");

  // The person moved to another window meanwhile. Leave it alone.
  active = 20;
  state.results.launch_app = () => { state.windows.push(win(9, 10)); active = 10; return { structuredContent: {} }; };
  const moved = await run("open_app", { name: "Notas" });
  expect(moved.notes[0]).toBe("Aberto em segundo plano.");

  active = 20;
  state.results.launch_app = () => { state.windows.push(win(12, 11)); active = 120; return { structuredContent: {} }; };
  state.results.bring_to_front = { isError: true, content: [] };
  expect((await run("open_app", { name: "Paint" })).notes[0]).toContain("Avise-a");
});

it("finds the browser window that received a new tab", async () => {
  const { state, run } = fixture();
  state.windows.push(win(6, 3, { app_name: "msedge.exe", title: "Início" }));
  state.results.launch_app = () => { state.windows[0].title = "Outra música"; state.windows[3].title = "Página"; return { structuredContent: {} }; };
  expect((await run("open_app", { url: "https://example.com/" })).notes[1]).toContain("janela 6");
});

it("tells a minimized window from a closed one and warns about stale browser images", async () => {
  const { run, state } = fixture();
  await expect(run("screenshot", { window: 3 })).rejects.toMatchObject({ code: "WINDOW_MINIMIZED" });
  await expect(run("screenshot", { window: 77 })).rejects.toMatchObject({ code: "WINDOW_NOT_FOUND" });
  state.state = { degraded_reason: "chromium_occluded_possibly_stale: x" };
  expect((await run("screenshot", { window: 1 })).notes[1]).toContain("navegador coberta");
  state.state = { element_count: 0, tree_markdown: "" };
  expect((await run("screenshot", { window: 1 })).notes[1]).toContain("Use x,y");
  state.state = { tree_markdown: "- linha\n".repeat(4000) };
  const { details } = await run("screenshot", { window: 1 });
  expect(details.length).toBeLessThan(12200);
  expect(details).toContain("Use query");
});

it("in protected mode captures only the approved window, unscaled and without its text", async () => {
  const { run, driver, inputs } = fixture();
  const window = { id: 2, pid: 20 };
  const shot = await run("screenshot", {}, { window });
  expect(driver.call).toHaveBeenLastCalledWith("get_window_state",
    { pid: 20, window_id: 2, max_image_dimension: 0, include_accessibility_tree: false });
  expect(shot.details).not.toContain("Salvar");
  await expect(run("screenshot", {}, { window: { id: 2, pid: 21 } })).rejects.toMatchObject({ code: "WINDOW_NOT_FOUND" });
  await expect(run("click", { view: 1, x: 1, y: 1 }, { window: { id: 1, pid: 10 } })).rejects.toMatchObject({ code: "STALE_VIEW" });
  const reply = await run("click", { view: 1, x: 1, y: 1 }, { window });
  expect(reply).toEqual({ notes: [expect.stringContaining("Peça outra captura")] });
  expect(inputs()).toHaveLength(1);
});

it("does not capture another process that inherited a window handle", async () => {
  const { run, state, driver } = fixture();
  await run("screenshot", { window: 1 });
  await expect(run("click", { view: 1, element: 1 }, { window: { id: 1, pid: 99 } }))
    .rejects.toMatchObject({ code: "STALE_VIEW" });
  state.results.click = () => {
    state.windows[0].pid = 99;
    return { structuredContent: {} };
  };
  const reply = await run("click", { view: 1, element: 1 });
  expect(reply.image).toBeUndefined();
  expect(driver.call.mock.calls.filter(([name]) => name === "get_window_state")).toHaveLength(1);
});

it("bounds accessibility text even for a single long line", async () => {
  const { run, state } = fixture();
  state.state.tree_markdown = "x".repeat(50000);
  const reply = await run("screenshot", { window: 1 });
  expect(reply.details).toContain("Use query");
  expect(reply.details.length).toBeLessThan(12200);
});

it("addresses Linux AT-SPI controls through the snapshot without competing window IDs", async () => {
  const { run, inputs } = fixture({ platform: "linux" });
  await run("screenshot", { window: 2 });
  await run("set_value", { view: 1, element: 0, value: "Linux" });
  await run("click", { view: 2, element: 1 });
  expect(inputs()).toEqual([
    ["set_value", { pid: 20, element_token: "s00000001:0", value: "Linux", delivery_mode: "background" }],
    ["click", { pid: 20, element_token: "s00000002:1", button: "left", count: 1, delivery_mode: "background" }],
  ]);
});

it("does not guess the active window when Linux cannot determine stacking order", async () => {
  const { run, state } = fixture({ platform: "linux" });
  for (const item of state.windows) Object.assign(item, { z_index: null });
  expect((await run("list_windows")).details).not.toContain("na frente");
  await expect(run("screenshot")).rejects.toMatchObject({ code: "WINDOW_NOT_FOUND" });
  expect((await run("screenshot", { window: 2 })).image).toBeDefined();
});
