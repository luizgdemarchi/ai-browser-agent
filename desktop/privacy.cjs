// Applies to Cua tools/call replies, after the broker has matched the request id.
// Rectangles are fixed percentages of each returned image, measured from its
// top-left corner. They don't track moving windows or detect passwords.
const BLACK = Buffer.from([0, 0, 0, 255]);
const MAX_PIXELS = 32 * 1024 * 1024; // Covers an 8K desktop.

function validRegion({ x, y, width, height }) {
  return [x, y, width, height].every(Number.isFinite) &&
    x >= 0 && y >= 0 && width > 0 && height > 0 &&
    x + width <= 100 && y + height <= 100;
}

function maskImage({ data, mimeType }, nativeImage, regions) {
  if (!["image/png", "image/jpeg"].includes(mimeType) ||
      typeof data !== "string" || !data.length || data.length > 48 * 1024 * 1024) throw Error();
  const source = Buffer.from(data, "base64");
  // Buffer.from accepts invalid characters and truncation in base64.
  if (source.toString("base64") !== data) throw Error();
  const image = nativeImage.createFromBuffer(source, { scaleFactor: 1 });
  if (image.isEmpty()) throw Error();
  const { width, height } = image.getSize(1);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
      width <= 0 || height <= 0 || width * height > MAX_PIXELS) throw Error();
  const pixels = image.toBitmap({ scaleFactor: 1 });
  if (!Buffer.isBuffer(pixels) || pixels.length !== width * height * 4) throw Error();
  for (const r of regions) {
    // Round outwards so even a partially covered pixel is entirely opaque.
    const left = Math.floor(width * r.x / 100);
    const top = Math.floor(height * r.y / 100);
    const right = Math.ceil(width * (r.x + r.width) / 100);
    const bottom = Math.ceil(height * (r.y + r.height) / 100);
    if (right <= left || bottom <= top) throw Error();
    for (let y = top; y < bottom; y++) {
      pixels.fill(BLACK, (y * width + left) * 4, (y * width + right) * 4);
    }
  }
  // Never re-use the source image's encoded representation or metadata.
  const clean = nativeImage.createFromBitmap(pixels, { width, height, scaleFactor: 1 });
  if (clean.isEmpty()) throw Error();
  const png = clean.toPNG();
  if (!Buffer.isBuffer(png) || !png.length) throw Error();
  return { type: "image", mimeType: "image/png", data: png.toString("base64") };
}

// Packed Cua actions must refer to the previous screenshot's one-use view.
// Keep just the numeric token, never the live metadata or the driver's text.
function viewToken(result) {
  const live = result._meta?.["ai.cua/live"]?.view;
  for (const view of [live, result.structuredContent?.view]) {
    if (Number.isSafeInteger(view) && view >= 0) return view;
  }
  for (const item of result.content) {
    if (item.type !== "text") continue;
    const match = /^\s*(?:view\s*[:=]\s*(\d{1,16})|\{\s*"view"\s*:\s*(\d{1,16})\s*\})\s*$/i.exec(item.text);
    if (match) {
      const view = Number(match[1] ?? match[2]);
      if (Number.isSafeInteger(view)) return view;
    }
  }
}

// strict keeps the output allowlist even when the user explicitly opts into
// unmasked captures. Set capture=false only for non-capture tool requests.
function redact(response, { nativeImage, regions = [], strict = false, capture = true, allowUnmasked = false } = {}) {
  if (!strict && Array.isArray(regions) && !regions.length) return response;
  const id = typeof response?.id === "string" || Number.isSafeInteger(response?.id) ? response.id : null;
  const blocked = { jsonrpc: "2.0", id, error: { code: -32003,
    message: "Resposta bloqueada pela proteção de capturas. Confira a tela antes de repetir a ação." } };
  try {
    const result = response?.result;
    if (id === null || response.jsonrpc !== "2.0" || "error" in response ||
        !Array.isArray(result?.content) || !result.content.length ||
        ("isError" in result && result.isError !== false) ||
        !Array.isArray(regions) || !regions.every(validRegion)) return blocked;
    const content = [];
    for (const item of result.content) {
      if (item?.type === "text" && typeof item.text === "string") continue;
      if (item?.type !== "image" || (!regions.length && allowUnmasked !== true)) return blocked;
      content.push(maskImage(item, nativeImage, regions));
    }
    // The driver can duplicate screenshots in text, structuredContent, _meta
    // or extra fields on any object. Build every level from scratch.
    const output = { content };
    if (!content.length) {
      if (capture) return blocked;
      content.push({ type: "text", text: "Resposta recebida. Conteúdo oculto pela proteção de capturas." });
    } else {
      const view = viewToken(result);
      if (view !== undefined) {
        output.structuredContent = { view };
        output._meta = { "ai.cua/live": { view } };
        content.push({ type: "text", text: JSON.stringify({ view }) });
      }
    }
    return { jsonrpc: "2.0", id, result: output };
  } catch {
    return blocked;
  }
}

module.exports = { redact };
