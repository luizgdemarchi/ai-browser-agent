// Input is the OUTPUT of privacy.redact, never a driver reply. The cache holds
// one filtered bitmap across all connections. Switching connections, even back
// to a previous one, always sends a full image. No identity goes over the wire.
const MAX_PIXELS = 4096 * 2160;
const PNG = Buffer.from("89504e470d0a1a0a", "hex");

function decode(item, nativeImage) {
  if (item.mimeType !== "image/png" || typeof item.data !== "string" ||
      item.data.length > 48 * 1024 * 1024) return;
  const bytes = Buffer.from(item.data, "base64");
  if (bytes.length < 24 || !bytes.subarray(0, 8).equals(PNG) ||
      bytes.toString("ascii", 12, 16) !== "IHDR") return;
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  if (!width || !height || Math.max(width, height) > 16384 || width * height > MAX_PIXELS) return;
  const image = nativeImage.createFromBuffer(bytes, { scaleFactor: 1 });
  const size = image.getSize(1);
  if (image.isEmpty() || size.width !== width || size.height !== height) return;
  const pixels = image.toBitmap({ scaleFactor: 1 });
  if (Buffer.isBuffer(pixels) && pixels.length === width * height * 4) return { pixels, width, height };
}

function changes({ pixels, width, height }, previous) {
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y++) {
    const start = y * width * 4, end = start + width * 4;
    if (pixels.subarray(start, end).equals(previous.subarray(start, end))) continue;
    top = Math.min(top, y);
    bottom = y;
    for (let x = 0; x < left; x++) {
      const p = start + x * 4;
      if (pixels.readUInt32LE(p) !== previous.readUInt32LE(p)) { left = x; break; }
    }
    for (let x = width - 1; x > right; x--) {
      const p = start + x * 4;
      if (pixels.readUInt32LE(p) !== previous.readUInt32LE(p)) { right = x; break; }
    }
  }
  if (bottom >= 0) return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

function crop(frame, { x, y, width, height }, nativeImage) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let row = 0; row < height; row++) {
    const start = ((y + row) * frame.width + x) * 4;
    frame.pixels.copy(pixels, row * width * 4, start, start + width * 4);
  }
  const image = nativeImage.createFromBitmap(pixels, { width, height, scaleFactor: 1 });
  if (image.isEmpty()) throw Error();
  const png = image.toPNG();
  if (!Buffer.isBuffer(png) || !png.length) throw Error();
  return { type: "image", mimeType: "image/png", data: png.toString("base64") };
}

function createDelta(nativeImage) {
  let last, expiry;
  function reset() {
    clearTimeout(expiry);
    last = undefined;
  }
  function delta(response, session) {
    const previous = last;
    try {
      const result = response?.result;
      if (!session || typeof session !== "object" || response.error || result?.isError ||
          !Array.isArray(result?.content)) {
        reset();
        return response;
      }
      const images = result.content.filter(item => item.type === "image");
      // Text-only action acknowledgements don't replace the last screenshot
      // and must not extend the lifetime of its bitmap.
      if (!images.length && previous?.session === session) return response;
      reset();
      if (images.length !== 1) return response;
      const frame = decode(images[0], nativeImage);
      if (!frame) return response;
      const { width, height } = frame;
      last = { ...frame, session, count: 1 };
      expiry = setTimeout(reset, 30000);
      expiry.unref?.();
      if (!previous || previous.session !== session || previous.count >= 10 ||
          previous.width !== width || previous.height !== height) return response;
      const rect = changes(frame, previous.pixels);
      if (rect && rect.width * rect.height >= width * height * 0.75) return response;
      const content = [];
      const size = width + "×" + height + " px";
      let text = "Sem alterações desde a captura anterior (" + size + ").";
      if (rect) {
        const image = crop(frame, rect, nativeImage);
        if (image.data.length >= images[0].data.length) return response;
        content.push(image);
        text = "Recorte atualizado de " + rect.width + "×" + rect.height + " px em x=" + rect.x +
          ", y=" + rect.y + " na captura completa de " + size +
          ". Origem (0,0) no canto superior esquerdo. Some esses deslocamentos às coordenadas do recorte.";
      }
      last.count = previous.count + 1;
      content.push({ type: "text", text });
      // Preserve only the numeric view already recovered by privacy.redact.
      const output = { content };
      const view = result.structuredContent?.view;
      if (Number.isSafeInteger(view) && view >= 0) {
        output.structuredContent = { view };
        output._meta = { "ai.cua/live": { view } };
        content.push({ type: "text", text: JSON.stringify({ view }) });
      }
      return { jsonrpc: "2.0", id: response.id, result: output };
    } catch {
      reset();
      return response; // Already filtered, including any privacy denial.
    }
  }
  return { delta, reset };
}

module.exports = { createDelta };
