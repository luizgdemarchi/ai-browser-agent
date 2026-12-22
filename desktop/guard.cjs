const { randomInt, randomUUID } = require("node:crypto");
const { isDeepStrictEqual } = require("node:util");
const { win32 } = require("node:path");
const { inspect } = require("./guard-windows.cjs");
const { isCapture, isObservation, permitted } = require("./modes.cjs");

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

// Accept only the intersection of the broker policy and Cua's packed Turn
// syntax. Never forward a user-supplied target, delivery mode or session.
function operation(msg, frame) {
  if (!permitted("protected", msg, true)) return;
  if (isObservation(msg) && isCapture(msg)) return { name: "get_window_state" };
  const { name, arguments: args } = msg.params;
  if (!frame || name !== "computer" || !exact(args, ["view", "actions"]) || args.view !== frame.view) return;
  const action = args.actions[0];
  if (exact(action, ["key"]) && keys.has(action.key))
    return { name: "press_key", args: { key: action.key }, detail: "Pressionar a tecla " + action.key };
  let xy, op;
  if (exact(action, ["click"])) {
    xy = exact(action.click, ["point"]) ? action.click.point : action.click;
    op = { name: "click", args: {}, detail: "Clicar" };
  } else if (exact(action, ["type"]) && exact(action.type, ["point", "value"])) {
    const { point, value } = action.type;
    if (typeof value !== "string" || !value.length || value.length > 256 || unsafe.test(value)) return;
    xy = point;
    op = { name: "type_text", args: { text: value }, detail: "Digitar " + JSON.stringify(value) };
  } else if (exact(action, ["scroll"]) && exact(action.scroll, ["x", "y", "direction", "amount"])) {
    const { x, y, direction, amount } = action.scroll;
    const directions = new Map([["up", "cima"], ["down", "baixo"], ["left", "esquerda"], ["right", "direita"]]);
    if (!directions.has(direction) || !positive(amount) || amount > 50) return;
    xy = [x, y];
    op = { name: "scroll", args: { direction, amount }, detail: "Rolar " + amount + " para " + directions.get(direction) };
  } else return;
  const { width, height } = frame;
  const { outer, visible } = frame.window;
  const matches = r => r.right - r.left === width && r.bottom - r.top === height;
  if (!matches(outer) && !matches(visible)) return;
  if (matches(outer) && matches(visible) && (outer.left !== visible.left || outer.top !== visible.top)) return;
  if (!Array.isArray(xy) || xy.length !== 2 || !xy.every(Number.isSafeInteger)) return;
  const [x, y] = xy;
  if (x < 0 || y < 0 || x >= width || y >= height) return;
  op.point = { x, y, width, height };
  Object.assign(op.args, { x, y });
  op.detail += " na posição (" + x + ", " + y + ") da captura";
  return op;
}

function createGuard(readWindow = inspect) {
  const sessions = new WeakMap();
  let busy = false;
  async function authorize(msg, { apps, dialog, session } = {}) {
    if (busy || !session || typeof session !== "object" || !Array.isArray(apps) || !apps.length) return false;
    busy = true;
    try {
      if (msg?.jsonrpc !== "2.0" || msg.method !== "tools/call" || !exact(msg, ["jsonrpc", "id", "method", "params"]) ||
          !(typeof msg.id === "string" || Number.isSafeInteger(msg.id))) return false;
      const state = sessions.get(session) || { label: randomUUID() };
      if (state.pending) return false;
      const op = operation(msg, state.frame);
      if (!op) return false;
      const capture = op.name === "get_window_state";
      const frame = state.frame;
      delete state.frame; // One attempt, including denial, consumes this view.
      const before = await readWindow(op.point);
      if (!validWindow(before, apps, op.point)) return false;
      if (!capture && !isDeepStrictEqual({ ...before, hit: 0 }, frame.window)) return false;
      const decision = await dialog.showMessageBox({
        type: "warning", title: "pata-desktop · Protegido",
        message: capture ? "Compartilhar uma captura desta janela?" : "Permitir esta ação uma vez?",
        detail: before.exe + "\nJanela " + before.hwnd + " · PID " + before.pid + "\n\n" +
          (capture ? "A imagem pode incluir dados privados, janelas sobrepostas ou conteúdo de outros apps. Confira a tela antes de compartilhar."
            : op.detail + ".\nA ação pode alterar dados ou abrir outro aplicativo."),
        buttons: ["Cancelar", capture ? "Compartilhar uma vez" : "Permitir uma vez"], defaultId: 0, cancelId: 0,
      });
      if (decision?.response !== 1) return false;
      const after = await readWindow(op.point);
      if (!validWindow(after, apps, op.point) || !isDeepStrictEqual(before, after)) return false;
      const target = { pid: after.pid, window_id: after.hwnd };
      // Packed computer may target an app selected earlier, even in the
      // background. Replace the entire call with the exact native route.
      msg.params = { name: op.name, arguments: capture
        ? { ...target, session: state.label, include_accessibility_tree: false, include_screenshot: true }
        : { target: { kind: "window", ...target }, session: state.label, delivery_mode: "background", ...op.args } };
      state.pending = new WeakRef(msg);
      state.window = after;
      sessions.set(session, state);
      return true;
    } catch { return false; }
    finally { busy = false; }
  }

  // Call only AFTER strict privacy.redact. Keep a single, local, one-use
  // view per broker connection, never the returned pixels or the typed text.
  function record(response, msg, session) {
    const state = sessions.get(session);
    if (!state || !msg || state.pending?.deref() !== msg || response?.id !== msg.id) return null;
    delete state.pending;
    if (response.error) return response;
    if (msg.params.name !== "get_window_state") {
      return { jsonrpc: "2.0", id: msg.id, result: { content: [
        { type: "text", text: "Ação enviada. Solicite uma nova captura para verificar o resultado." },
      ] } };
    }
    const images = response.result?.content?.filter(item => item.type === "image");
    if (images?.length !== 1 || images[0].mimeType !== "image/png") return null;
    const header = Buffer.from(images[0].data.slice(0, 32), "base64");
    if (header.length !== 24 || header.toString("hex", 0, 16) !== "89504e470d0a1a0a0000000d49484452") return null;
    const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
    if (!width || !height || width * height > 32 * 1024 * 1024) return null;
    const view = randomInt(1, 2 ** 47);
    state.frame = { window: state.window, view, width, height };
    return { jsonrpc: "2.0", id: msg.id, result: {
      content: [images[0], { type: "text", text: JSON.stringify({ view }) }],
      structuredContent: { view }, _meta: { "ai.cua/live": { view } },
    } };
  }
  return { authorize, record };
}
module.exports = { ...createGuard(), createGuard, validApp };
