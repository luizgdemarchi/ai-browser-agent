const { createDelta } = require("./feedback-delta.cjs");

// The renderer is static. No tool arguments, labels, images or coordinates
// enter the document. Only the main process positions the window.
const TITLE = "pata-desktop · indicador";
const marker = `<!doctype html><meta charset="utf-8"><title>${TITLE}</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<style>
body { margin:0; display:grid; place-items:center; height:100vh; overflow:hidden }
div { width:32px; height:32px; border:3px solid #ffbd34; border-radius:50%;
      box-shadow:0 0 0 2px #18212b,inset 0 0 0 2px #18212b }
b { position:absolute; top:1px; right:1px; padding:2px 5px; border-radius:6px;
    background:#18212b; color:#ffce61; font:bold 12px system-ui }
</style><div></div><b>IA</b>`;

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
      title: TITLE, width: 64, height: 64, frame: false, transparent: true, hasShadow: false,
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
  // Background work has no place on the screen to point at. The driver shows
  // its own cursor over the window when it can.
  function show({ background, point } = {}) {
    if (closed) return;
    try {
      if (background) return hide();
      clearTimeout(hideTimer);
      clearInterval(follow);
      if (!win || win.isDestroyed()) { destroy(); open(); }
      position(point ?? screen.getCursorScreenPoint());
      // Keyboard and named controls have no explicit screen point. Follow the
      // pointer briefly, without keeping a position history.
      if (!point) follow = setInterval(() => {
        try { position(screen.getCursorScreenPoint()); } catch { destroy(); }
      }, 60);
      hideTimer = setTimeout(hide, 1000);
      if (ready) win.showInactive();
    } catch { destroy(); } // Never fall back to a focusable or clickable window.
  }
  function reset() { hide(); frames.reset(); }
  function close() { closed = true; destroy(); frames.reset(); }
  function delta(reply, session) { return closed ? reply : frames.delta(reply, session); }
  return { show, delta, reset, close };
}

module.exports = { createFeedback, TITLE };
