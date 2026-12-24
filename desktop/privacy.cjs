// Runs on every reply before it leaves the computer. Rectangles are fixed
// percentages of each returned image, measured from its top-left corner. They
// don't track moving windows or detect passwords.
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
  return { mimeType: "image/png", data: png.toString("base64") };
}

const HIDDEN = "Textos e controles ocultos pela proteção de capturas. Use x,y da imagem.";
const blocked = () => ({ error: "CAPTURE_BLOCKED",
  notes: ["Resposta bloqueada pela proteção de capturas. Confira a tela antes de repetir a ação."] });

// A reply is { notes, details, discreet, image, view, error }. Application text
// repeats what the mask covers, so any mask or restricted mode drops `details`
// and keeps only `discreet`, which has no titles or contents.
function redact(reply, { nativeImage, regions = [], strict = false, allowUnmasked = false } = {}) {
  try {
    if (!Array.isArray(regions) || !regions.every(validRegion)) return blocked();
    if (!strict && !regions.length) return reply;
    const { notes, discreet, image, view, error, details } = reply;
    if (!Array.isArray(notes)) return blocked();
    const output = { notes: [...notes] };
    if (error !== undefined) output.error = error;
    if (view !== undefined) output.view = view;
    if (discreet !== undefined) output.discreet = discreet;
    else if (details) output.notes.push(HIDDEN);
    if (image) {
      if (!regions.length && allowUnmasked !== true) return blocked();
      output.image = maskImage(image, nativeImage, regions);
    }
    return output;
  } catch { return blocked(); }
}

// The only place that writes an MCP result.
function compose({ notes = [], details, discreet, image, error }) {
  const text = [error ? "[" + error + "] " + notes.join("\n") : notes.join("\n"), details ?? discreet].filter(Boolean).join("\n");
  const content = [];
  if (text) content.push({ type: "text", text });
  if (image) content.push({ type: "image", mimeType: image.mimeType, data: image.data });
  return { content, ...(error ? { isError: true } : {}) };
}
module.exports = { redact, compose };
