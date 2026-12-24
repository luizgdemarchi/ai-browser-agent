// Starts the packaged application with an already paired client and speaks MCP
// through the relay that ships with it. Only for disposable CI machines.
const { spawn } = require("node:child_process");
const { createHash, generateKeyPairSync } = require("node:crypto");
const { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } = require("node:fs");
const { homedir, tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { createInterface } = require("node:readline");
const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");

assert.equal(process.env.GITHUB_ACTIONS, "true", "Este teste usa o mouse e o teclado. Rode apenas no CI.");

function packaged() {
  const { globSync } = require("node:fs");
  const pattern = { win32: "desktop/dist/win*-unpacked/pata-desktop.exe", linux: "squashfs-root/pata-desktop" }[process.platform];
  const [program] = globSync(pattern);
  assert.ok(program, "Aplicativo empacotado ausente");
  return resolve(program);
}
// Community installers carry this flag. Development builds don't, so the test
// changes a copy of the package instead of opening a door in the product.
async function continuous(program) {
  const asar = require(resolve("desktop/node_modules/@electron/asar"));
  const { cpSync, renameSync } = require("node:fs");
  const { basename, dirname } = require("node:path");
  const root = mkdtempSync(join(tmpdir(), "pata-app-"));
  cpSync(dirname(program), root, { recursive: true, verbatimSymlinks: true });
  const archive = join(root, "resources", "app.asar"), code = join(root, "app-code");
  asar.extractAll(archive, code);
  const manifest = JSON.parse(readFileSync(join(code, "package.json"), "utf8"));
  writeFileSync(join(code, "package.json"), JSON.stringify({ ...manifest, pataAutoLocal: true }));
  await asar.createPackage(code, archive + ".new");
  renameSync(archive + ".new", archive);
  return join(root, basename(program));
}

async function open({ auto }) {
  const program = auto ? await continuous(packaged()) : packaged();
  const resources = join(program, "..", "resources");
  // Windows applications read the real profile, so only Linux gets another home.
  const home = process.platform === "win32" ? homedir() : mkdtempSync(join(tmpdir(), "pata-home-"));
  const root = join(home, ".pata");
  mkdirSync(root, { mode: 0o700 }); // Never replace an existing profile.
  mkdirSync(join(root, "clients"), { recursive: true, mode: 0o700 });
  // Exercise the stable Linux runtime link and the actual tray command.
  const config = require("../../desktop/clients.cjs").clients({ root, resources, program })[2];
  const server = JSON.parse(config.text).mcpServers["pata-desktop"];
  const relay = server.args[0];
  const keys = generateKeyPairSync("ed25519");
  const id = createHash("sha256").update(realpathSync(relay)).digest("hex");
  writeFileSync(join(root, "clients", "local-" + id + ".pem"), keys.privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
  writeFileSync(join(root, "trusted-local.pub"), keys.publicKey.export({ type: "spki", format: "der" }).toString("base64"));
  const env = { ...process.env, HOME: home, SSH_CONNECTION: "" };
  const app = spawn(program, process.platform === "linux" ? ["--no-sandbox"] : [], { env, stdio: "inherit" });
  for (let i = 0; i < 200 && !existsSync(join(root, "session.json")); i++) {
    assert.equal(app.exitCode, null, "O aplicativo fechou ao iniciar");
    await delay(150);
  }
  // The installed executable runs the relay. No Node.js from the machine.
  const client = spawn(server.command, server.args, { env: { ...env, ...server.env }, stdio: ["pipe", "pipe", "inherit"] });
  const waiting = new Map();
  let next = 0;
  createInterface({ input: client.stdout }).on("line", line => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
    waiting.delete(message.id);
  });
  function request(method, params) {
    const id = ++next;
    client.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return Promise.race([new Promise(done => waiting.set(id, done)),
      delay(90000, undefined, { ref: false }).then(() => { throw Error("Sem resposta de " + method + " " + (params?.name ?? "")); })]);
  }
  const hello = await request("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "pata-ci", version: "1" } });
  assert.match(hello.result.instructions, /segundo plano/);
  client.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
  // Flattens a tool result into what an agent reads.
  async function call(name, args = {}) {
    const { result, error } = await request("tools/call", { name, arguments: args });
    if (error) return { code: String(error.code), text: error.message };
    const text = result.content.filter(item => item.type === "text").map(item => item.text).join("\n");
    const image = result.content.find(item => item.type === "image");
    return { text, image, code: /^\[([A-Z_]+)\]/.exec(text)?.[1], view: Number(/^view (\d+)/m.exec(text)?.[1]) || undefined };
  }
  return { request, call, app, root, async close() {
    client.kill();
    app.kill();
    await delay(1000);
  } };
}
module.exports = { open, delay, assert };
