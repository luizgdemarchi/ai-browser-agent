import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error Electron loads this CommonJS module directly.
import { createFeedback, TITLE } from "../../desktop/feedback.cjs";
// @ts-expect-error Exercise the actual privacy boundary before delta encoding.
import { redact } from "../../desktop/privacy.cjs";

afterEach(() => { vi.useRealTimers(); });

const click = (x: number, y: number) => ({ name: "click", background: false, point: { x, y } });
const keys = { name: "press_keys", background: false };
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
  const screen = { getCursorScreenPoint: vi.fn(() => ({ x: -100, y: 90 })) };
  return { window, loaded, options, screen, feedback: createFeedback({ BrowserWindow, screen }) };
}

it("shows a static click-through marker without focus, repositions it, and hides it after the last action", async () => {
  const { window, loaded, options, feedback } = overlay();
  feedback.show(click(160, 200));
  expect(options).toHaveBeenCalledWith(expect.objectContaining({
    title: TITLE, focusable: false, show: false, transparent: true, alwaysOnTop: true, skipTaskbar: true,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false },
  }));
  expect(window.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
  expect(window.setPosition).toHaveBeenCalledWith(128, 168, false);
  expect(window.showInactive).not.toHaveBeenCalled();
  loaded();
  await Promise.resolve();
  expect(window.showInactive).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(900);
  feedback.show(click(200, 120));
  expect(window.setPosition).toHaveBeenLastCalledWith(168, 88, false);
  expect(options).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(999);
  expect(window.hide).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(window.hide).toHaveBeenCalledOnce();
  feedback.close();
});

it("hides stale feedback and never marks the screen or the pointer for background work", async () => {
  const { window, loaded, feedback, screen, options } = overlay();
  const background = { name: "click", background: true };
  feedback.show(background);
  expect(options).not.toHaveBeenCalled();
  expect(screen.getCursorScreenPoint).not.toHaveBeenCalled();
  feedback.show(keys);
  loaded();
  await Promise.resolve();
  expect(window.showInactive).toHaveBeenCalledOnce();
  feedback.show(background);
  expect(window.hide).toHaveBeenCalledOnce();
  expect(window.setPosition).toHaveBeenCalledOnce();
  expect(screen.getCursorScreenPoint).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
  feedback.close();
});

it("follows the pointer for keyboard input and stops tracking on reset or close, including during load", async () => {
  const { window, loaded, feedback, screen } = overlay();
  feedback.show(keys);
  expect(window.setPosition).toHaveBeenCalledWith(-132, 58, false);
  screen.getCursorScreenPoint.mockReturnValue({ x: 20, y: 120 });
  vi.advanceTimersByTime(60);
  expect(window.setPosition).toHaveBeenLastCalledWith(-12, 88, false);
  feedback.reset();
  loaded();
  await Promise.resolve();
  expect(window.showInactive).not.toHaveBeenCalled();
  feedback.show(keys);
  expect(window.showInactive).toHaveBeenCalledOnce();
  feedback.close();
  feedback.close();
  feedback.show(keys);
  expect(window.destroy).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(0);
});

it("never displays a window when click-through cannot be enabled", () => {
  const { window, feedback } = overlay();
  window.setIgnoreMouseEvents.mockImplementation(() => { throw Error(); });
  feedback.show(click(60, 80));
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
    const raw = { view, notes: ["view " + view], details: "private", image: { mimeType: "image/png", data } };
    return redact(raw, { nativeImage, strict: true, regions: [{ x: 25, y: 25, width: 25, height: 25 }] });
  }
  return { feedback, capture, nativeImage, session: {} };
}

it("compares masked pixels only and keeps the new view even without an image", () => {
  const { feedback, capture, session } = fixture();
  const first = capture();
  expect(feedback.delta(first, session)).toBe(first);
  const result = feedback.delta(capture([5], 2), session);
  expect(result).toEqual({ view: 2, notes: ["view 2", expect.stringContaining("ocultos"), expect.stringContaining("Sem alterações")] });
});

it("returns the tight rectangle, origin and full dimensions, with the hidden pixel still completely opaque", () => {
  const { feedback, capture, session } = fixture();
  feedback.delta(capture(), session);
  const { view, image, notes } = feedback.delta(capture([4, 5, 10], 3), session);
  expect(view).toBe(3);
  expect(notes.at(-1)).toContain("3×2 px em x=0, y=1");
  expect(notes.at(-1)).toContain("4×4 px");
  expect(notes.at(-1)).toContain("canto superior esquerdo");
  const pixels = Buffer.from(image.data, "base64").subarray(24);
  expect(pixels).toEqual(Buffer.concat([Buffer.alloc(4, 99), Buffer.from([0, 0, 0, 255]),
    Buffer.alloc(12, 25), Buffer.alloc(4, 99)]));
  expect(feedback.delta(capture([4, 5, 10, 15], 4), session).notes.at(-1)).toContain("1×1 px em x=3, y=3");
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
  const ack = { notes: ["Ação enviada."] };
  feedback.delta(image, session);
  expect(feedback.delta(ack, session)).toBe(ack);
  expect(feedback.delta(image, session)).not.toBe(image);
  vi.advanceTimersByTime(20000);
  feedback.delta(ack, session);
  vi.advanceTimersByTime(10000);
  expect(feedback.delta(image, session)).toBe(image);
});

it("safely reverts to the filtered full frame on resize, large updates, failures or codec errors", () => {
  const { feedback, capture, session, nativeImage } = fixture();
  const base = capture(), resized = capture([], 2, 8), large = capture([0, 15]), tiny = capture([1]);
  const denial = redact({ ...base, image: {} }, { strict: true });
  for (const reply of [base, resized, base, large, base, denial, base]) {
    expect(feedback.delta(reply, session)).toBe(reply);
  }
  nativeImage.createFromBitmap.mockImplementationOnce(() => { throw Error("private"); });
  expect(feedback.delta(tiny, session)).toBe(tiny);
  expect(feedback.delta(tiny, session)).toBe(tiny);
  const oversized = encode(99999, 99999, Buffer.alloc(0)).toString("base64");
  const invalid = { ...base, image: { ...base.image, data: oversized } };
  nativeImage.createFromBuffer.mockClear();
  expect(feedback.delta(invalid, session)).toBe(invalid);
  expect(nativeImage.createFromBuffer).not.toHaveBeenCalled();
  expect(feedback.delta(tiny, session)).toBe(tiny);
});
