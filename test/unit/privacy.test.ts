import { expect, it, vi } from "vitest";
// @ts-expect-error Electron loads this CommonJS module directly.
import { redact } from "../../desktop/privacy.cjs";

const region = { x: 25, y: 25, width: 50, height: 50 };
const source = Buffer.from("private").toString("base64");
const item = { type: "image", mimeType: "image/jpeg", data: source };
const reply = { jsonrpc: "2.0", id: 0, result: { content: [item] } };
const blocked = { jsonrpc: "2.0", id: 0, error: { code: -32003, message: expect.any(String) } };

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

it("masks selected pixels with opaque black and strips duplicate data at every level", () => {
  const nativeImage = codec();
  const response = { ...reply, extra: source, result: {
    content: [{ ...item, _meta: { source } }, { type: "text", text: source }],
    _meta: { "ai.cua/live": { view: 37, source }, source }, structuredContent: { source }, source,
  } };
  const output = redact(response, { nativeImage, regions: [region] });
  const image = output.result.content[0];
  expect(image).toEqual({ type: "image", mimeType: "image/png", data: expect.any(String) });
  expect(nativeImage.createFromBuffer).toHaveBeenCalledWith(Buffer.from("private"), { scaleFactor: 1 });
  expect(nativeImage.createFromBitmap).toHaveBeenCalledWith(expect.any(Buffer), { width: 4, height: 4, scaleFactor: 1 });
  const pixels = Buffer.from(image.data, "base64");
  for (let i = 0; i < 16; i++) {
    expect([...pixels.subarray(i * 4, i * 4 + 4)]).toEqual([5, 6, 9, 10].includes(i)
      ? [0, 0, 0, 255] : [23, 42, 79, 101]);
  }
  expect(JSON.stringify(output)).not.toContain(source);
  expect(output.result.structuredContent).toEqual({ view: 37 });
  expect(output.result._meta).toEqual({ "ai.cua/live": { view: 37 } });
  expect(output.result.content[1]).toEqual({ type: "text", text: '{"view":37}' });
});

it("rounds regions outwards, protects every image, and also handles action replies", () => {
  const regions = [{ x: 33, y: 33, width: 1, height: 1 }, { x: 99, y: 99, width: 1, height: 1 }];
  const response = { ...reply, result: { content: [item, { ...item, mimeType: "image/png" }] } };
  const output = redact(response, { nativeImage: codec(3, 3), regions, capture: false });
  expect(output.result.content).toHaveLength(2);
  for (const image of output.result.content) {
    const pixels = Buffer.from(image.data, "base64");
    expect(Array.from({ length: 9 }, (_, i) => pixels[i * 4])).toEqual([0, 0, 23, 0, 0, 23, 23, 23, 0]);
  }
});

it("only passes through unprotected replies and requires explicit unmasked access in strict mode", () => {
  expect(redact(reply, { regions: [] })).toBe(reply);
  const options = { strict: true, nativeImage: codec(), regions: [] };
  expect(redact(reply, options)).toEqual(blocked);
  const output = redact(reply, { ...options, allowUnmasked: true });
  expect(Buffer.from(output.result.content[0].data, "base64")).toEqual(Buffer.alloc(64, Buffer.from([23, 42, 79, 101])));
});

it("replaces text-only action replies and blocks text-only screenshots", () => {
  const response = { ...reply, result: { content: [{ type: "text", text: source }], structuredContent: { source } } };
  expect(redact(response, { strict: true })).toEqual(blocked);
  const output = redact(response, { strict: true, capture: false });
  expect(output.result.content).toEqual([{ type: "text", text: expect.any(String) }]);
  expect(JSON.stringify(output)).not.toContain(source);
});

it("only recovers safe numeric view tokens from alternate fields", () => {
  function withView(view: unknown, text: string) {
    const result = { structuredContent: { view, source }, content: [item, { type: "text", text }] };
    return redact({ ...reply, result }, { nativeImage: codec(), regions: [region] }).result;
  }
  expect(withView(0, source).structuredContent).toEqual({ view: 0 });
  expect(withView(null, '{"view":72}').structuredContent).toEqual({ view: 72 });
  expect(withView(null, "view: 5").structuredContent).toEqual({ view: 5 });
  for (const view of [-1, 0.1, Number.MAX_SAFE_INTEGER + 1, source]) {
    const result = withView(view, "view: 5 " + source);
    expect(result.structuredContent).toBeUndefined();
    expect(result.content).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain(source);
  }
});

it("blocks the entire result on malformed replies, errors, unknown blocks, or invalid regions", () => {
  const options = { nativeImage: codec(), regions: [region] };
  for (const response of [
    { ...reply, error: { message: source } }, { ...reply, result: { ...reply.result, isError: true } },
    { ...reply, jsonrpc: "1.0" }, { ...reply, result: { content: [] } }, { ...reply, result: {} },
    ...[null, { type: "resource", blob: source }, { ...item, data: source + "!" }, { ...item, mimeType: "image/svg+xml" }]
      .map(invalid => ({ ...reply, result: { content: [item, invalid] } })),
  ]) expect(redact(response, options)).toEqual(blocked);
  for (const regions of [null, {}, [null], [region, { ...region, x: -1 }], [{ ...region, y: NaN }],
    [{ ...region, width: 0 }], [{ ...region, height: 76 }]]) {
    expect(redact(reply, { ...options, regions, allowUnmasked: true })).toEqual(blocked);
  }
});

it("never falls back to the original if decoding, bitmap validation, or encoding fails", () => {
  const image = codec().createFromBuffer();
  for (const nativeImage of [
    undefined, codec(0, 2), codec(99999, 99999),
    { ...codec(), createFromBuffer: () => ({ ...image, isEmpty: () => true }) },
    { ...codec(), createFromBuffer: () => ({ ...image, toBitmap: () => Buffer.alloc(3) }) },
    { ...codec(), createFromBitmap: () => { throw Error(source); } },
    { ...codec(), createFromBitmap: () => ({ isEmpty: () => false, toPNG: () => Buffer.alloc(0) }) },
  ]) expect(redact(reply, { nativeImage, regions: [region] })).toEqual(blocked);
});
