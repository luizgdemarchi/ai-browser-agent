const fs = require("node:fs");
const { join } = require("node:path");
const { randomUUID } = require("node:crypto");
const { validApp } = require("./guard.cjs");
const { MODES } = require("./modes.cjs");

const masks = {
  top: { label: "Topo · 15%", region: { x: 0, y: 0, width: 100, height: 15 } },
  bottom: { label: "Rodapé · 15%", region: { x: 0, y: 85, width: 100, height: 15 } },
  left: { label: "Esquerda · 25%", region: { x: 0, y: 0, width: 25, height: 100 } },
  right: { label: "Direita · 25%", region: { x: 75, y: 0, width: 25, height: 100 } },
  center: { label: "Centro · 50% × 50%", region: { x: 25, y: 25, width: 50, height: 50 } },
};
function defaults(mode) {
  return { mode, apps: [], masks: [], allowUnmasked: false, indicator: false, incremental: false, activity: false };
}
function valid(p) {
  const list = (items, check) => Array.isArray(items) && new Set(items).size === items.length && items.every(check);
  return p && Object.keys(p).length === Object.keys(defaults(null)).length && MODES.includes(p.mode) &&
    list(p.apps, validApp) && list(p.masks, key => typeof key === "string" && Object.hasOwn(masks, key)) &&
    ["allowUnmasked", "indicator", "incremental", "activity"].every(k => typeof p[k] === "boolean") &&
    (!p.allowUnmasked || (p.mode !== "free" && !p.masks.length));
}
function readPreferences(root) {
  const path = join(root, "preferences.json");
  try {
    // A dangling symlink or unreadable file is not a first installation.
    const file = fs.lstatSync(path, { throwIfNoEntry: false });
    if (!file) return defaults("free");
    if (file.isFile()) {
      const p = JSON.parse(fs.readFileSync(path, "utf8"));
      if (valid(p)) return p;
    }
  } catch {}
  return defaults(null);
}
function savePreferences(root, prefs) {
  if (!valid(prefs)) throw Error("Preferências inválidas");
  const temporary = join(root, ".preferences-" + randomUUID());
  const fd = fs.openSync(temporary, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, JSON.stringify(prefs));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(temporary, join(root, "preferences.json"));
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
module.exports = { masks, readPreferences, savePreferences };
