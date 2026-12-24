import { expect, it, vi } from "vitest";
// @ts-expect-error Electron loads this CommonJS module directly.
import { compose, redact } from "../../desktop/privacy.cjs";

const region = { x: 25, y: 25, width: 50, height: 50 };
const source = Buffer.from("private").toString("base64");
const image = { mimeType: "image/jpeg", data: source };
const reply = { notes: ["view 4"], view: 4, image };
const blocked = { error: "CAPTURE_BLOCKED", notes: [expect.any(String)] };

// Isolate Electron's codec. Pass actual four-byte pixels through the filter
// and expose what the fresh encoder received, without opening a display.
function codec(width = 4, height = 4) {
  return {
    createFromBuffer: vi.fn(() => ({
      isEmpty: () => false, getSize: () => ({ width, height }),
      toBitmap: () => Buffer.alloc(width * height * 4, Buffer.from([23, 42, 79, 101])),
    })),
    createFromBitmap: vi.fn((pixels: Buffer) => ({ isEmpty: () => false, toPNG: () => pixels })),
  };
}

it("masks selected pixels with opaque black and drops every text that comes from the application", () => {
  const nativeImage = codec();
  const output = redact({ ...reply, details: source, extra: source, image: { ...image, extra: source } }, { nativeImage, regions: [region] });
  expect(output).toEqual({ view: 4, notes: ["view 4", expect.stringContaining("ocultos")], image: { mimeType: "image/png", data: expect.any(String) } });
  expect(nativeImage.createFromBuffer).toHaveBeenCalledWith(Buffer.from("private"), { scaleFactor: 1 });
  expect(nativeImage.createFromBitmap).toHaveBeenCalledWith(expect.any(Buffer), { width: 4, height: 4, scaleFactor: 1 });
  const pixels = Buffer.from(output.image.data, "base64");
  for (let i = 0; i < 16; i++) {
    expect([...pixels.subarray(i * 4, i * 4 + 4)]).toEqual([5, 6, 9, 10].includes(i)
      ? [0, 0, 0, 255] : [23, 42, 79, 101]);
  }
  expect(JSON.stringify(output)).not.toContain(source);
});

it("rounds regions outwards", () => {
  const regions = [{ x: 33, y: 33, width: 1, height: 1 }, { x: 99, y: 99, width: 1, height: 1 }];
  const pixels = Buffer.from(redact(reply, { nativeImage: codec(3, 3), regions }).image.data, "base64");
  expect(Array.from({ length: 9 }, (_, i) => pixels[i * 4])).toEqual([0, 0, 23, 0, 0, 23, 23, 23, 0]);
});

it("only passes through unprotected replies and requires explicit unmasked access in strict mode", () => {
  expect(redact(reply, { regions: [] })).toBe(reply);
  const options = { strict: true, nativeImage: codec(), regions: [] };
  expect(redact(reply, options)).toEqual(blocked);
  const output = redact(reply, { ...options, allowUnmasked: true });
  expect(Buffer.from(output.image.data, "base64")).toEqual(Buffer.alloc(64, Buffer.from([23, 42, 79, 101])));
});

it("keeps the window list usable without titles, and errors without the driver's text", () => {
  const options = { nativeImage: codec(), regions: [region] };
  expect(redact({ notes: ["2 janelas"], details: "[1] banco · Extrato", discreet: "[1] banco" }, options))
    .toEqual({ notes: ["2 janelas"], discreet: "[1] banco" });
  expect(redact({ error: "ACTION_FAILED", notes: ["Falhou"], details: source }, { strict: true }))
    .toEqual({ error: "ACTION_FAILED", notes: ["Falhou", expect.stringContaining("ocultos")] });
});

it("blocks malformed replies and invalid regions", () => {
  const options = { nativeImage: codec(), regions: [region] };
  for (const value of [null, undefined, {}, { ...reply, notes: "a" }, { ...reply, image: { ...image, data: source + "!" } },
    { ...reply, image: { ...image, mimeType: "image/svg+xml" } }, { ...reply, image: {} }]) expect(redact(value, options)).toEqual(blocked);
  for (const regions of [null, {}, [null], [region, { ...region, x: -1 }], [{ ...region, y: NaN }],
    [{ ...region, width: 0 }], [{ ...region, height: 76 }]]) {
    expect(redact(reply, { ...options, regions, allowUnmasked: true })).toEqual(blocked);
  }
});

it("never falls back to the original if decoding, bitmap validation, or encoding fails", () => {
  const decoded = codec().createFromBuffer();
  for (const nativeImage of [
    undefined, codec(0, 2), codec(99999, 99999),
    { ...codec(), createFromBuffer: () => ({ ...decoded, isEmpty: () => true }) },
    { ...codec(), createFromBuffer: () => ({ ...decoded, toBitmap: () => Buffer.alloc(3) }) },
    { ...codec(), createFromBitmap: () => { throw Error(source); } },
    { ...codec(), createFromBitmap: () => ({ isEmpty: () => false, toPNG: () => Buffer.alloc(0) }) },
  ]) expect(redact(reply, { nativeImage, regions: [region] })).toEqual(blocked);
});

it("composes one MCP text block, the image and a visible error code", () => {
  expect(compose({ notes: ["a", "b"], details: "c", discreet: "d", image: { mimeType: "image/png", data: "YQ==", extra: 1 }, view: 1 }))
    .toEqual({ content: [{ type: "text", text: "a\nb\nc" }, { type: "image", mimeType: "image/png", data: "YQ==" }] });
  expect(compose({ notes: ["a"], discreet: "d" })).toEqual({ content: [{ type: "text", text: "a\nd" }] });
  expect(compose({ error: "STALE_VIEW", notes: ["a"] })).toEqual({ isError: true, content: [{ type: "text", text: "[STALE_VIEW] a" }] });
});
