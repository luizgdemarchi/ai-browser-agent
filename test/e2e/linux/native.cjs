const { execFileSync, spawn } = require("node:child_process");
const { open, assert, delay } = require("../session.cjs");
const x = (...args) => execFileSync("xdotool", args, { encoding: "utf8", timeout: 5000 }).trim();
const children = [];
let phase = "session";

async function form(title) {
  const child = spawn("./pata-gtk", [title], { stdio: ["ignore", "pipe", "inherit"] });
  children.push(child);
  let events = "";
  child.stdout.on("data", chunk => { events += chunk; });
  const id = x("search", "--sync", "--onlyvisible", "--name", "^" + title + "$");
  x("windowactivate", "--sync", id);
  return { id, events: () => events };
}
function state() {
  return [x("getactivewindow"), x("getmouselocation", "--shell"),
    execFileSync("xclip", ["-selection", "clipboard", "-o"], { encoding: "utf8" })];
}
async function main() {
  const session = await open({ auto: true });
  const call = async (name, args = {}) => {
    phase = name;
    const reply = await session.call(name, args);
    if (reply.code) throw Error(reply.text.slice(0, 250));
    return reply;
  };
  try {
    phase = "GTK";
    const target = await form("PataTarget");
    const person = await form("PataPerson");
    x("windowmove", target.id, "20", "40");
    x("windowmove", person.id, "20", "40");
    x("mousemove", "200", "120");
    execFileSync("xclip", ["-selection", "clipboard"], { input: "PataClipboard", stdio: ["pipe", "ignore", "ignore"] });
    await delay(800);
    const before = state();
    assert.equal(before[0], person.id);
    const list = await call("list_windows");
    const window = Number(/\[(\d+)\].*PataTarget/.exec(list.text)?.[1]);
    assert.ok(window, list.text);
    const screen = await call("screenshot", { display: 1 });
    assert.ok(screen.image?.data.length > 1000);
    assert.equal((await session.call("click", { view: screen.view, x: 1, y: 1 })).code, "FOREGROUND_REQUIRED");
    const element = (shot, name) => {
      const row = shot.text.split("\n").find(line => line.includes(name));
      const match = /\[(\d+)\]/.exec(row);
      assert.ok(match, name + " missing " + shot.text.slice(0, 350));
      return Number(match[1]);
    };
    const shot = await call("screenshot", { window });
    assert.ok(shot.image?.data.length > 1000);
    const filled = await call("set_value", { view: shot.view, element: element(shot, "PataField"), value: "Linux" });
    assert.match(target.events(), /entry=Linux/);
    assert.deepEqual(state(), before);
    await call("click", { view: filled.view, element: element(filled, "PataSubmit") });
    assert.match(target.events(), /clicked/);
    assert.deepEqual(state(), before);
    assert.equal(person.events(), "");
    await call("focus_window", { window });
    assert.equal(x("getactivewindow"), target.id);
    const front = await call("screenshot", { window });
    await call("press_keys", { view: front.view, keys: ["end"], foreground: true });
    assert.match(target.events(), /end-key/);
    assert.equal(person.events(), "");
  } finally {
    for (const child of children) child.kill();
    await session.close();
  }
}
main().then(() => process.exit(0), error => {
  console.error(error);
  if (process.env.GITHUB_OUTPUT) require("node:fs").appendFileSync(process.env.GITHUB_OUTPUT,
    "error=" + phase + " " + String(error.message).replace(/\s+/g, " ").slice(0, 200) + "\n");
  process.exit(1);
});
