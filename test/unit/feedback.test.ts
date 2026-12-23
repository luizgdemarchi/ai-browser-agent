import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error Electron loads this CommonJS module directly.
import { createFeedback } from "../../desktop/feedback.cjs";
// @ts-expect-error Exercise the actual privacy boundary before delta encoding.
import { redact } from "../../desktop/privacy.cjs";

afterEach(() => { vi.useRealTimers(); });

const call = (args: unknown) => ({ method: "tools/call", params: { name: "computer", arguments: args } });
function overlay() {
  vi.useFakeTimers();
  let loaded!: () => void;
  const page = new Promise<void>(resolve => { loaded = resolve; });
  const window = {
    isDestroyed: () => false, destroy: vi.fn(), setIgnoreMouseEvents: vi.fn(), setContentProtection: vi.fn(),
    setPosition: vi.fn(), showInactive: vi.fn(), hide: vi.fn(), loadURL: vi.fn(() => page),
  };
  const options = vi.fn();
  class BrowserWindow {
    constructor(params: object) { options(params); Object.assign(this, window); }
  }
  const screen = {
    getCursorScreenPoint: vi.fn(() => ({ x: -100, y: 90 })),
    screenToDipPoint: ({ x, y }: { x: number; y: number }) => ({ x: x / 2, y: y / 2 }),
  };
  return { window, loaded, options, screen, feedback: createFeedback({ BrowserWindow, screen }) };
}

it("shows a static click-through marker without focus, repositions it, and hides it after the last action", async () => {
  const { window, loaded, options, feedback } = overlay();
  feedback.show(call({}));
  feedback.show(call({ action: "screenshot" }));
  expect(options).not.toHaveBeenCalled();
  feedback.show(call({ action: "left_click", coordinate: [160, 200] }));
  expect(options).toHaveBeenCalledWith(expect.objectContaining({
    focusable: false, show: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false },
  }));
  expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
  const scale = process.platform === "darwin" ? 1 : 2;
  expect(window.setPosition).toHaveBeenCalledWith(160 / scale - 32, 200 / scale - 32, false);
  expect(window.showInactive).not.toHaveBeenCalled();
  loaded();
  await Promise.resolve();
  expect(window.showInactive).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(900);
  feedback.show(call({ action: "mouse_move", coordinate: [200, 120] }));
  expect(window.setPosition).toHaveBeenLastCalledWith(200 / scale - 32, 120 / scale - 32, false);
  expect(options).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(999);
  expect(window.hide).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(window.hide).toHaveBeenCalledOnce();
  feedback.close();
});

it("hides stale feedback instead of marking window offsets or the unrelated cursor", async () => {
  const { window, loaded, feedback, screen, options } = overlay();
  const target = { kind: "window", pid: 9, window_id: 17 };
  feedback.show({ method: "tools/call", params: { name: "get_window_state", arguments: {
    pid: 9, window_id: 17, include_screenshot: true,
  } } });
  expect(options).not.toHaveBeenCalled();
  feedback.show(call({ action: "key", text: "enter" }));
  loaded();
  await Promise.resolve();
  expect(window.showInactive).toHaveBeenCalledOnce();
  feedback.show({ method: "tools/call", params: { name: "click", arguments: {
    target, delivery_mode: "background", x: 44, y: 55,
  } } });
  expect(window.hide).toHaveBeenCalledOnce();
  expect(window.setPosition).toHaveBeenCalledOnce();
  expect(screen.getCursorScreenPoint).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  feedback.close();
});

it.each([
  { view: 2, actions: [{ click: { point: [160, 200] } }] },
  { view: 2, actions: [{ scroll: { x: 160, y: 200, direction: "down", amount: 3 } }] },
  { view: 2, actions: [{ type: { name: "Nome", value: "Ada" } }] },
])("never marks the person's screen or pointer for a background action %#", args => {
  const { feedback, options, screen } = overlay();
  feedback.show(call(args));
  expect(options).not.toHaveBeenCalled();
  expect(screen.getCursorScreenPoint).not.toHaveBeenCalled();
  feedback.close();
});

it("keeps typed values out of the renderer and stops tracking on reset or close, including during load", async () => {
  const { window, loaded, feedback, screen } = overlay();
  const type = call({ action: "type", text: "never-display-this" });
  feedback.show(type);
  expect(window.setPosition).toHaveBeenCalledWith(-132, 58, false);
  expect(JSON.stringify(window.loadURL.mock.calls)).not.toContain("never-display-this");
  screen.getCursorScreenPoint.mockReturnValue({ x: 20, y: 120 });
  vi.advanceTimersByTime(60);
  expect(window.setPosition).toHaveBeenLastCalledWith(-12, 88, false);
  feedback.reset();
  loaded();
  await Promise.resolve();
  expect(window.showInactive).not.toHaveBeenCalled();
  feedback.show(type);
  expect(window.showInactive).toHaveBeenCalledOnce();
  feedback.close();
  feedback.close();
  feedback.show(type);
  expect(window.destroy).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("never displays a window when click-through cannot be enabled", () => {
  const { window, feedback } = overlay();
  window.setIgnoreMouseEvents.mockImplementation(() => { throw Error(); });
  feedback.show(call({ action: "left_click", coordinate: [60, 80] }));
  expect(window.destroy).toHaveBeenCalledOnce();
  expect(window.loadURL).not.toHaveBeenCalled();
  expect(window.showInactive).not.toHaveBeenCalled();
});

// Fake only the codec. Keep a PNG header with dimensions followed by the
// four-byte pixels so the tests can inspect the exact output of both stages.
function encode(width: number, height: number, pixels: Buffer) {
  const header = Buffer.alloc(24);
  header.write("89504e470d0a1a0a0000000d49484452", "hex");
  header.writeUInt32BE(width, 16);
  header.writeUInt32BE(height, 20);
  return Buffer.concat([header, pixels]);
}
function fixture() {
  vi.useFakeTimers();
  const nativeImage = {
    createFromBuffer: vi.fn((bytes: Buffer) => ({
      isEmpty: () => false,
      getSize: () => ({ width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) }),
      toBitmap: () => bytes.subarray(24),
    })),
    createFromBitmap: vi.fn((pixels: Buffer, size: { width: number; height: number }) => ({
      isEmpty: () => false, toPNG: () => encode(size.width, size.height, pixels),
    })),
  };
  const feedback = createFeedback({ nativeImage });
  function capture(changed: number[] = [], view = 1, width = 4) {
    const pixels = Buffer.alloc(width * 4 * 4, 25);
    for (const i of changed) pixels.fill(99, i * 4, i * 4 + 4);
    const data = encode(width, 4, pixels).toString("base64");
    const raw = { jsonrpc: "2.0", id: view, result: {
      content: [{ type: "image", mimeType: "image/png", data }, { type: "text", text: "private" }],
      _meta: { "ai.cua/live": { view, data } }, structuredContent: { data },
    } };
    return redact(raw, { nativeImage, strict: true, regions: [{ x: 25, y: 25, width: 25, height: 25 }] });
  }
  return { feedback, capture, nativeImage, session: {} };
}

it("compares masked pixels only, removes alternate data, and transmits the new view even without an image", () => {
  const { feedback, capture, session } = fixture();
  const first = capture();
  expect(feedback.delta(first, session)).toBe(first);
  const result = feedback.delta(capture([5], 2), session).result;
  expect(result.content).toEqual([
    { type: "text", text: expect.stringContaining("Sem alterações") },
    { type: "text", text: '{"view":2}' },
  ]);
  expect(result.structuredContent).toEqual({ view: 2 });
  expect(result._meta).toEqual({ "ai.cua/live": { view: 2 } });
  expect(JSON.stringify(result)).not.toContain("private");
});

it("returns the tight rectangle, origin and full dimensions, with the hidden pixel still completely opaque", () => {
  const { feedback, capture, session } = fixture();
  feedback.delta(capture(), session);
  const { id, result } = feedback.delta(capture([4, 5, 10], 3), session);
  expect(id).toBe(3);
  const [image, description] = result.content;
  expect(description.text).toContain("3×2 px em x=0, y=1");
  expect(description.text).toContain("4×4 px");
  expect(description.text).toContain("canto superior esquerdo");
  const pixels = Buffer.from(image.data, "base64").subarray(24);
  expect(pixels).toEqual(Buffer.concat([Buffer.alloc(4, 99), Buffer.from([0, 0, 0, 255]),
    Buffer.alloc(12, 25), Buffer.alloc(4, 99)]));
  const next = feedback.delta(capture([4, 5, 10, 15], 4), session);
  expect(next.result.content[1].text).toContain("1×1 px em x=3, y=3");
});

it("requires stable object identity, releases inactive frames and refreshes after ten captures or a reset", () => {
  const { feedback, capture, session } = fixture();
  const image = capture();
  for (const token of [session, {}, session, undefined, undefined, "shared", "shared", session]) {
    expect(feedback.delta(image, token)).toBe(image);
  }
  for (let i = 0; i < 9; i++) expect(feedback.delta(image, session)).not.toBe(image);
  expect(feedback.delta(image, session)).toBe(image);
  vi.advanceTimersByTime(30000);
  expect(feedback.delta(image, session)).toBe(image);
  feedback.reset();
  expect(feedback.delta(image, session)).toBe(image);
  feedback.close();
  expect(feedback.delta(image, session)).toBe(image);
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps the same baseline across text-only action replies without extending its lifetime", () => {
  const { feedback, capture, session } = fixture();
  const image = capture();
  const ack = redact({ jsonrpc: "2.0", id: 4, result: { content: [{ type: "text", text: "private" }] } },
    { strict: true, capture: false });
  feedback.delta(image, session);
  expect(feedback.delta(ack, session)).toBe(ack);
  expect(feedback.delta(image, session)).not.toBe(image);
  vi.advanceTimersByTime(20000);
  feedback.delta(ack, session);
  vi.advanceTimersByTime(10000);
  expect(feedback.delta(image, session)).toBe(image);
});

it("safely reverts to the filtered full frame on resize, large updates, multiple images or codec errors", () => {
  const { feedback, capture, session, nativeImage } = fixture();
  const base = capture(), resized = capture([], 2, 8), large = capture([0, 15]), tiny = capture([1]);
  const multiple = { ...base, result: { content: [base.result.content[0], base.result.content[0]] } };
  const denial = redact({ jsonrpc: "2.0", id: 1, result: {} }, { strict: true });
  for (const reply of [base, resized, base, large, multiple, base, denial, base]) {
    expect(feedback.delta(reply, session)).toBe(reply);
  }
  nativeImage.createFromBitmap.mockImplementationOnce(() => { throw Error("private"); });
  expect(feedback.delta(tiny, session)).toBe(tiny);
  expect(feedback.delta(tiny, session)).toBe(tiny);
  const oversized = encode(99999, 99999, Buffer.alloc(0)).toString("base64");
  const invalid = { ...base, result: { content: [{ ...base.result.content[0], data: oversized }] } };
  nativeImage.createFromBuffer.mockClear();
  expect(feedback.delta(invalid, session)).toBe(invalid);
  expect(nativeImage.createFromBuffer).not.toHaveBeenCalled();
  expect(feedback.delta(tiny, session)).toBe(tiny);
});
