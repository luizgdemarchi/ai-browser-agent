// CI contract check of the staged driver. Reads the tool definitions only.
// It sends no input and takes no capture.
const { join } = require("node:path");
const fs = require("node:fs");
const { createDriver } = require("./driver.cjs");

const window = ["pid", "window_id"];
const input = [...window, "delivery_mode"];
const contract = {
  list_windows: [], list_apps: [], get_window_state: [...window, "query", "max_image_dimension", "include_accessibility_tree"],
  launch_app: ["name", "urls"], bring_to_front: window, move_cursor: ["scope", "x", "y"],
  click: [...input, "scope", "element_token", "x", "y", "button", "count", "modifier"],
  type_text: [...input, "scope", "element_token", "x", "y", "text", "literal"],
  set_value: [...window, "element_token", "value"], press_key: [...input, "scope", "element_token", "key"], hotkey: [...input, "scope", "element_token", "keys"],
  scroll: [...input, "scope", "element_token", "x", "y", "direction", "amount"],
  drag: [...input, "scope", "from_x", "from_y", "to_x", "to_y"], invoke_menu: [...input, "path"],
};
async function probe() {
  const dir = join(__dirname, "driver");
  const driver = createDriver({ program: join(dir, fs.readFileSync(join(dir, "entry.txt"), "utf8").trim()), timeout: 30000 });
  try {
    const tools = new Map((await driver.list()).map(tool => [tool.name, tool.inputSchema?.properties ?? {}]));
    const missing = Object.entries(contract).flatMap(([name, fields]) => !tools.has(name) ? [name] :
      fields.filter(field => !Object.hasOwn(tools.get(name), field)).map(field => name + "." + field));
    if (missing.length) throw Error("Contrato do motor mudou: " + missing.join(", "));
    console.log("Motor compatível ·", tools.size, "ferramentas nativas,", Object.keys(contract).length, "usadas");
  } finally { driver.close(); }
}
probe().catch(error => {
  console.log("::error title=Motor de controle::" + error.message);
  process.exitCode = 1;
});
