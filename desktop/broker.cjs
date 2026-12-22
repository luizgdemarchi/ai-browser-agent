const { pairing } = require("./pairing.cjs");
const { spawn } = require("node:child_process");
const { createServer } = require("node:net");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const fs = require("node:fs");

function broker({ root, commands, autoLocal = false, changed = () => {}, now = Date.now }) {
  const clients = new Set();
  const servers = [];
  const file = join(root, "session.json");
  const audit = join(root, "history.json");
  const grants = new Map();
  fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  // Unix socket paths are limited to 104 bytes on macOS. mkdtemp creates a private directory.
  const sockets = process.platform === "win32" ? null : fs.mkdtempSync("/tmp/pata-");
  const peers = pairing(root, now, changed, session);
  let history = [];
  try { history = JSON.parse(fs.readFileSync(audit, "utf8")).slice(-100); } catch {}
  function log(event) {
    history.push({ time: new Date(now()).toISOString(), event });
    history = history.slice(-100);
    try { fs.writeFileSync(audit, JSON.stringify(history), { mode: 0o600 }); }
    catch { console.error("Histórico local indisponível."); }
    changed();
  }
  function allowed(key) { return now() < (grants.get(key) || 0); }
  function stop(key) {
    peers.cancel(key);
    if (key) grants.delete(key); else grants.clear();
    for (const c of clients) if (!key || key === c.key) c.close();
    log("Pausa · " + (key || "tudo"));
  }
  function allow(key) {
    if (!peers.paired(key.split("/")[0])) return;
    const continuous = autoLocal && key === "local/desktop";
    grants.set(key, continuous ? Infinity : now() + 600000);
    log((continuous ? "Até pausar · " : "10 min · ") + key);
  }
  function session(socket, key, channel) {
    if (clients.size >= 12) return socket.destroy();
    const [program, args, env] = commands[channel];
    const child = spawn(program, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env });
    const client = { key, close() {
      if (!clients.delete(client)) return;
      child.kill("SIGKILL");
      socket.destroy();
    } };
    clients.add(client);
    child.on("error", client.close);
    child.on("exit", client.close);
    child.stdin.on("error", client.close);
    socket.on("error", client.close);
    socket.on("close", client.close);
    child.stdout.pipe(socket);
    let pending = "";
    socket.setEncoding("utf8");
    socket.on("data", chunk => {
      pending += chunk;
      if (pending.length > 4 * 1024 * 1024) return client.close();
      let i;
      while ((i = pending.indexOf("\n")) >= 0) {
        let msg;
        try { msg = JSON.parse(pending.slice(0, i)); } catch { return client.close(); }
        pending = pending.slice(i + 1);
        if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return client.close();
        const discovery = ["initialize", "notifications/initialized", "ping", "tools/list", "notifications/cancelled"];
        if (!discovery.includes(msg.method)) {
          const name = msg.params?.name;
          const valid = msg.method === "tools/call" && typeof name === "string" && /^[\w.-]{1,128}$/.test(name);
          if (!valid || !allowed(key)) {
            if (msg.id !== undefined) socket.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id,
              error: { code: -32001, message: "Acesso negado. Confira as permissões na bandeja do pata-desktop." } }) + "\n");
            if (valid) log("Bloqueado · " + key);
            continue;
          }
          log(key + " · " + name);
        }
        if (!child.stdin.write(JSON.stringify(msg) + "\n")) {
          socket.pause();
          child.stdin.once("drain", () => socket.resume());
        }
      }
    });
  }
  const timer = setInterval(() => {
    for (const key of grants.keys()) if (!allowed(key)) stop(key);
  }, 1000);
  timer.unref();
  async function start() {
    const endpoints = { local: {}, remote: {} };
    for (const source of Object.keys(endpoints)) for (const channel of Object.keys(commands)) {
      const id = randomUUID();
      const path = process.platform === "win32" ? "\\\\.\\pipe\\pata-" + id : join(sockets, id + ".sock");
      const server = createServer(s => peers.accept(s, source + "/" + channel, channel));
      servers.push(server);
      await new Promise((resolve, reject) => server.once("error", reject).listen(path, resolve));
      endpoints[source][channel] = path;
    }
    fs.writeFileSync(file, JSON.stringify(endpoints), { mode: 0o600 });
    if (autoLocal && commands.desktop) allow("local/desktop");
    return endpoints;
  }
  return { start, stop, allow, allowed, paired: peers.paired, pending: peers.pending,
    approve(source, code) {
      if (!peers.approve(source, code)) return false;
      log("Pareado · " + source);
      if (autoLocal && source === "local") allow("local/desktop");
      return true;
    },
    forget(source) {
      stop();
      peers.forget(source);
      log("Pareamento removido · " + source);
    }, history: () => history.slice(), clear() {
    history = [];
    fs.rmSync(audit, { force: true });
    changed();
  }, close() {
    clearInterval(timer);
    stop();
    for (const s of servers) s.close();
    if (sockets) fs.rmSync(sockets, { recursive: true, force: true });
    fs.rmSync(file, { force: true });
  } };
}
module.exports = { broker };
