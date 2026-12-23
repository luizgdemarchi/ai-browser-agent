// Restricted modes are opt-in per request. Unknown modes and broken providers fail closed.
const MODES = Object.freeze(["free", "protected", "assistant"]);
function modeOf(hooks = {}) {
  try {
    if (hooks.mode === undefined) return "free";
    const mode = hooks.mode();
    return MODES.includes(mode) ? mode : null;
  } catch { return null; }
}
function channelAllowed(mode, key) {
  return mode === "free" || ((mode === "protected" || mode === "assistant") && key === "local/desktop");
}
function record(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function only(value, names) {
  return record(value) && Object.keys(value).every(key => names.includes(key));
}
// Cua exposes unlisted tools too. Match the complete input shape, never substrings or
// the first operation only. In packed MCP, computer({}) is itself an observation.
function isCapture(msg) {
  const { name, arguments: args = {} } = msg.params ?? {};
  return ["screenshot", "desktop_screen"].includes(name) ||
    (name === "computer" && (only(args, []) || args?.action === "screenshot"));
}
function isObservation(msg) {
  if (msg.method !== "tools/call" || !only(msg.params, ["name", "arguments", "_meta"])) return false;
  const { name, arguments: args = {} } = msg.params;
  if (name === "computer") return only(args, ["action"]) &&
    (Object.keys(args).length === 0 || args.action === "screenshot");
  return ["screenshot", "desktop_screen", "get_cursor_position", "list_displays"].includes(name) && only(args, []);
}
// The driver starts without --foreground, so its packed tools act on the selected
// window only. They never take the person's focus or pointer, and their
// coordinates belong to that window's image. Named legacy tools are not covered.
function isBackground(msg) {
  const { name, arguments: args = {} } = msg.params ?? {};
  return name === "apps" || (name === "computer" && record(args) && args.action === undefined);
}
function permitted(mode, msg, hasFilter) {
  if (mode === "free") return true;
  if (mode !== "protected" && mode !== "assistant") return false;
  if (isObservation(msg)) return hasFilter || !isCapture(msg);
  if (mode !== "protected" || !only(msg.params, ["name", "arguments", "_meta"])) return false;
  const { name, arguments: args } = msg.params;
  if (!record(args)) return false;
  if (name === "computer") {
    if (!hasFilter) return false; // Packed actions may return a fresh view.
    if (only(args, ["view", "actions"]) && Number.isSafeInteger(args.view) && args.view >= 0 &&
        Array.isArray(args.actions) && args.actions.length === 1 && record(args.actions[0])) {
      const keys = Object.keys(args.actions[0]);
      return keys.length === 1 && ["click", "type", "key", "scroll", "menu", "move", "drag"].includes(keys[0]);
    }
    return ["left_click", "right_click", "double_click", "mouse_move", "scroll", "type", "key"].includes(args.action) &&
      only(args, ["action", "coordinate", "text", "scroll_direction", "scroll_amount"]);
  }
  // In particular: no scripts, generic batches, recordings, browser or raw text reads.
  return ["click", "double_click", "right_click", "move", "move_mouse", "scroll", "type",
    "type_text", "press_key", "key", "hotkey", "drag", "desktop_input"].includes(name);
}
module.exports = { MODES, modeOf, channelAllowed, isCapture, isObservation, isBackground, permitted };
