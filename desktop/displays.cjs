// Long edge of a delivered image. Matches the driver's window captures, so the
// agent reads both at a similar scale.
const LONG_EDGE = 1568;

function failed(message) {
  return Object.assign(Error(message), { code: "CAPTURE_FAILED" });
}

// Every monitor, not only the primary one. Electron reports positions in its
// own scaled units. Only this module converts them to the driver's pixels.
function createDisplays({ screen, desktopCapturer }, platform = process.platform) {
  function all() {
    const primary = screen.getPrimaryDisplay().id;
    return screen.getAllDisplays()
      .sort((a, b) => (b.id === primary) - (a.id === primary) || a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y)
      .map((display, i) => ({ number: i + 1, id: display.id, primary: display.id === primary,
        scale: display.scaleFactor, bounds: display.bounds }));
  }
  function list() {
    return all().map(({ number, primary, scale, bounds }) => ({ number, primary,
      width: Math.round(bounds.width * scale), height: Math.round(bounds.height * scale), x: bounds.x, y: bounds.y }));
  }
  // macOS reports window bounds in the units of `screen` already.
  function containing({ x, y, width, height }) {
    const center = { x: Math.round(x + width / 2), y: Math.round(y + height / 2) };
    const dip = platform === "darwin" ? center : screen.screenToDipPoint?.(center) ?? center;
    const nearest = screen.getDisplayNearestPoint(dip).id;
    return all().find(display => display.id === nearest)?.number;
  }
  async function capture(number) {
    const display = all().find(item => item.number === number);
    if (!display) throw Object.assign(Error("Monitor não encontrado."), { code: "DISPLAY_NOT_FOUND" });
    const native = { width: display.bounds.width * display.scale, height: display.bounds.height * display.scale };
    const ratio = Math.min(1, LONG_EDGE / Math.max(native.width, native.height));
    const sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize:
      { width: Math.round(native.width * ratio), height: Math.round(native.height * ratio) } });
    // Some Linux sessions omit display_id. Never guess between two monitors.
    const source = sources.find(item => item.display_id === String(display.id)) ??
      (sources.length === 1 && all().length === 1 ? sources[0] : undefined);
    if (!source || source.thumbnail.isEmpty()) throw failed("O sistema não entregou a imagem deste monitor.");
    const { width, height } = source.thumbnail.getSize(1);
    return { width, height, display,
      image: { mimeType: "image/png", data: source.thumbnail.toPNG({ scaleFactor: 1 }).toString("base64") } };
  }
  // Center of the image pixel, in the units the operating system uses for the
  // pointer. Fails when the monitor moved, changed scale or was unplugged.
  function point({ display, width, height }, x, y) {
    const now = all().find(item => item.id === display.id);
    if (!now || now.scale !== display.scale || ["x", "y", "width", "height"].some(key => now.bounds[key] !== display.bounds[key]))
      return undefined;
    const { bounds, scale } = display;
    const dx = (x + 0.5) / width * bounds.width, dy = (y + 0.5) / height * bounds.height;
    const dip = { x: Math.floor(bounds.x + dx), y: Math.floor(bounds.y + dy) };
    if (platform === "darwin") {
      // The driver divides desktop coordinates by the primary scale.
      const { scaleFactor } = screen.getPrimaryDisplay();
      return { dip, native: { x: dip.x * scaleFactor, y: dip.y * scaleFactor } };
    }
    // Convert only the corner. Rounding a scaled point twice would miss small targets.
    const corner = { x: bounds.x, y: bounds.y };
    const origin = screen.dipToScreenPoint?.(corner) ?? corner;
    return { dip, native: { x: origin.x + Math.floor(dx * scale), y: origin.y + Math.floor(dy * scale) } };
  }
  return { list, containing, capture, point };
}
module.exports = { createDisplays, LONG_EDGE };
