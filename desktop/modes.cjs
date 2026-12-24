// Unknown modes and broken providers fail closed.
const MODES = Object.freeze(["free", "protected", "assistant"]);
const OBSERVE = ["list_windows", "list_displays", "screenshot"];
const allowed = {
  assistant: OBSERVE,
  // One reviewed operation at a time, always in the window the person has in front.
  protected: ["screenshot", "click", "type_text", "press_keys", "scroll"],
};
function modeOf(hooks = {}) {
  try {
    if (hooks.mode === undefined) return "free";
    const mode = hooks.mode();
    return MODES.includes(mode) ? mode : null;
  } catch { return null; }
}
function channelAllowed(mode, key) {
  return mode === "free" || (Object.hasOwn(allowed, mode ?? "") && key === "local/desktop");
}
const isObservation = name => OBSERVE.includes(name);
function permitted(mode, name) {
  return mode === "free" || (Object.hasOwn(allowed, mode ?? "") && allowed[mode].includes(name));
}
module.exports = { MODES, modeOf, channelAllowed, isObservation, permitted };
