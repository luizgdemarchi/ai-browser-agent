const { createDelta } = require("./feedback-delta.cjs");
const { isObservation, isCapture } = require("./modes.cjs");

// The renderer is static. No tool arguments, labels, images or coordinates
// enter the document. Only the main process positions the window.
const marker = `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
body { margin:0; display:grid; place-items:center; height:100vh; overflow:hidden }
div { width:32px; height:32px; border:3px solid #ffbd34; border-radius:50%;
      box-shadow:0 0 0 2px #18212b,inset 0 0 0 2px #18212b }
b { position:absolute; top:1px; right:1px; padding:2px 5px; border-radius:6px;
    background:#18212b; color:#ffce61; font:bold 12px system-ui }
</style><div></div><b>IA</b>`;

function target(args, screen) {
  const packed = args?.actions?.[0];
  const value = packed?.click ?? packed?.move ?? packed?.scroll ??
    (typeof args?.action === "object" ? args.action : args);
  const point = value?.coordinate ?? value;
  const [x, y] = Array.isArray(point) ? point : [point?.x, point?.y];
  if (![x, y].every(n => Number.isInteger(n) && Math.abs(n) < 1000000)) return;
  return process.platform === "darwin" ? { x, y } : screen.screenToDipPoint?.({ x, y }) ?? { x, y };
}

function createFeedback({ BrowserWindow, screen, nativeImage }) {
  const frames = createDelta(nativeImage);
  let win, ready = false, closed = false, hideTimer, follow;
  function hide() {
    clearTimeout(hideTimer);
    clearInterval(follow);
    hideTimer = undefined;
    try { if (win && !win.isDestroyed()) win.hide(); } catch { destroy(); }
  }
  function destroy() {
    const current = win;
    win = undefined;
    ready = false;
    clearTimeout(hideTimer);
    clearInterval(follow);
    hideTimer = undefined;
    try { if (current && !current.isDestroyed()) current.destroy(); } catch {}
  }
  function open() {
    const current = win = new BrowserWindow({
      width: 64, height: 64, frame: false, transparent: true, hasShadow: false,
      focusable: false, show: false, skipTaskbar: true, alwaysOnTop: true,
      resizable: false, movable: false, minimizable: false, maximizable: false,
      webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, javascript: false },
    });
    current.setIgnoreMouseEvents(true);
    current.setContentProtection?.(true);
    current.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(marker)).then(() => {
      if (current !== win || current.isDestroyed()) return;
      ready = true;
      if (hideTimer) current.showInactive();
    }).catch(() => { if (current === win) destroy(); });
  }
  function position({ x, y }) {
    win.setPosition(x - 32, y - 32, false);
  }
  function show(msg) {
    if (closed || msg?.method !== "tools/call" || isObservation(msg) || isCapture(msg)) return;
    try {
      const args = msg.params?.arguments;
      // Window actions lack a verified screen origin and may leave the cursor elsewhere.
      if (args?.target?.kind === "window" || args?.window_id != null) return hide();
      clearTimeout(hideTimer);
      clearInterval(follow);
      if (!win || win.isDestroyed()) { destroy(); open(); }
      const point = target(args, screen);
      position(point ?? screen.getCursorScreenPoint());
      // Named controls and keyboard actions have no explicit screen point.
      // Follow the actual pointer briefly, without keeping a position history.
      if (!point) follow = setInterval(() => {
        try { position(screen.getCursorScreenPoint()); } catch { destroy(); }
      }, 60);
      hideTimer = setTimeout(hide, 1000);
      if (ready) win.showInactive();
    } catch { destroy(); } // Never fall back to a focusable or clickable window.
  }
  function reset() { hide(); frames.reset(); }
  function close() { closed = true; destroy(); frames.reset(); }
  function delta(response, session) { return closed ? response : frames.delta(response, session); }
  return { show, delta, reset, close };
}

module.exports = { createFeedback };
