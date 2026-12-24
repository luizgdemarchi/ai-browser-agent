const { isDeepStrictEqual } = require("node:util");
const { win32 } = require("node:path");
const { inspect } = require("./guard-windows.cjs");

const keys = new Set(["enter", "tab", "space", "backspace", "delete", "home", "end",
  "pageup", "pagedown", "up", "down", "left", "right"]);
const unsafe = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u;
const positive = value => Number.isSafeInteger(value) && value > 0;
function exact(value, fields) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(key => Object.hasOwn(value, key));
}

// Use the absolute path reported by the OS. No basename, prefix, shortcut,
// relative path, UNC/device name, ADS, environment expansion or alias matching.
function validApp(path) {
  return typeof path === "string" && /^[A-Za-z]:\\.+\.exe$/i.test(path) &&
    !unsafe.test(path) && !/[":<>|?*\/]/.test(path.slice(2)) &&
    !/[. ]\\/.test(path) && win32.normalize(path) === path;
}
function validWindow(w, apps, point) {
  const rect = r => r && [r.top, r.left, r.right, r.bottom].every(Number.isSafeInteger) &&
    r.right > r.left && r.bottom > r.top;
  return w && validApp(w.exe) && apps.includes(w.exe) && positive(w.pid) &&
    positive(w.hwnd) && positive(w.focus) && typeof w.created === "string" && /^[1-9]\d*$/.test(w.created) &&
    rect(w.outer) && rect(w.visible) && (point ? positive(w.hit) : w.hit === 0);
}

// Protected mode accepts a narrower input than the tools do: explicit pixels,
// one plain key or short plain text. No element numbers, shortcuts, extra
// buttons or foreground delivery, because the dialog could not describe them.
const directions = new Map([["up", "cima"], ["down", "baixo"], ["left", "esquerda"], ["right", "direita"]]);
function operation({ name, args }, frame) {
  if (name === "screenshot") return exact(args, []) || exact(args, ["window"]) ? { capture: true } : undefined;
  if (!frame || args.view !== frame.view) return;
  if (name === "press_keys") return exact(args, ["view", "keys"]) && args.keys.length === 1 && keys.has(args.keys[0]) ?
    { detail: "Pressionar a tecla " + args.keys[0] } : undefined;
  let detail;
  if (name === "click" && exact(args, ["view", "x", "y"])) detail = "Clicar";
  else if (name === "type_text" && exact(args, ["view", "x", "y", "text"])) {
    if (args.text.length > 256 || unsafe.test(args.text)) return;
    detail = "Digitar " + JSON.stringify(args.text);
  } else if (name === "scroll" && exact(args, ["view", "x", "y", "direction", "amount"])) {
    detail = "Rolar " + args.amount + " para " + directions.get(args.direction);
  } else return;
  const { width, height } = frame;
  const { outer, visible } = frame.window;
  const matches = r => r.right - r.left === width && r.bottom - r.top === height;
  if (!matches(outer) && !matches(visible)) return;
  if (matches(outer) && matches(visible) && (outer.left !== visible.left || outer.top !== visible.top)) return;
  const { x, y } = args;
  if (![x, y].every(Number.isSafeInteger) || x < 0 || y < 0 || x >= width || y >= height) return;
  return { detail: detail + " na posição (" + x + ", " + y + ") da captura", point: { x, y, width, height } };
}

function createGuard(readWindow = inspect) {
  const sessions = new WeakMap();
  let busy = false;
  // Resolves to false or to the only window the approved call may touch.
  async function authorize(call, { apps, dialog, session } = {}) {
    if (busy || !session || typeof session !== "object" || !Array.isArray(apps) || !apps.length) return false;
    busy = true;
    try {
      const state = sessions.get(session) || {};
      if (state.pending) return false;
      const op = operation(call, state.frame);
      if (!op) return false;
      const frame = state.frame;
      delete state.frame; // One attempt, including denial, consumes this view.
      const before = await readWindow(op.point);
      if (!validWindow(before, apps, op.point)) return false;
      if (op.capture ? call.args.window !== undefined && call.args.window !== before.hwnd
        : !isDeepStrictEqual({ ...before, hit: 0 }, frame.window)) return false;
      const decision = await dialog.showMessageBox({
        type: "warning", title: "pata-desktop · Protegido",
        message: op.capture ? "Compartilhar uma captura desta janela?" : "Permitir esta ação uma vez?",
        detail: before.exe + "\nJanela " + before.hwnd + " · PID " + before.pid + "\n\n" +
          (op.capture ? "A imagem pode incluir dados privados, janelas sobrepostas ou conteúdo de outros apps. Confira a tela antes de compartilhar."
            : op.detail + ".\nA ação pode alterar dados ou abrir outro aplicativo."),
        buttons: ["Cancelar", op.capture ? "Compartilhar uma vez" : "Permitir uma vez"], defaultId: 0, cancelId: 0,
      });
      if (decision?.response !== 1) return false;
      const after = await readWindow(op.point);
      if (!validWindow(after, apps, op.point) || !isDeepStrictEqual(before, after)) return false;
      state.pending = new WeakRef(call);
      state.window = after;
      sessions.set(session, state);
      return { id: after.hwnd, pid: after.pid };
    } catch { return false; }
    finally { busy = false; }
  }

  // Call only AFTER privacy.redact. Keep a single, local, one-use view per
  // connection, never the returned pixels or the typed text.
  function record(reply, call, session) {
    const state = sessions.get(session);
    if (!state || state.pending?.deref() !== call) return null;
    delete state.pending;
    if (reply.error || call.name !== "screenshot") return reply;
    if (reply.image?.mimeType !== "image/png" || !positive(reply.view)) return null;
    const header = Buffer.from(reply.image.data.slice(0, 32), "base64");
    if (header.length !== 24 || header.toString("hex", 0, 16) !== "89504e470d0a1a0a0000000d49484452") return null;
    const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
    if (!width || !height || width * height > 32 * 1024 * 1024) return null;
    state.frame = { window: state.window, view: reply.view, width, height };
    return reply;
  }
  return { authorize, record };
}
module.exports = { ...createGuard(), createGuard, validApp };
