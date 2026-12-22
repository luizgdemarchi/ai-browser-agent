const { channelAllowed, modeOf, permitted } = require("./modes.cjs");
const { pairing } = require("./pairing.cjs");
const childProcess = require("node:child_process");
const net = require("node:net");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const fs = require("node:fs");

// Treat each JSON-RPC line as a unit, including when a denial races a large screenshot.
// Async iteration also applies backpressure while a policy hook is waiting for a decision.
async function pump(stream, limit, handle) {
  let pending = "";
  stream.setEncoding("utf8");
  for await (const chunk of stream) {
    pending += chunk;
    let i;
    while ((i = pending.indexOf("\n")) >= 0) {
      if (i > limit) throw Error("Frame too large");
      const msg = JSON.parse(pending.slice(0, i));
      pending = pending.slice(i + 1);
      if (msg?.jsonrpc !== "2.0") throw Error("Expected JSON-RPC");
      await handle(msg);
    }
    if (pending.length > limit) throw Error("Frame too large");
  }
}
function write(stream, message) {
  return new Promise((resolve, reject) => {
    stream.write(JSON.stringify(message) + "\n", err => err ? reject(err) : resolve());
  });
}

function broker({ root, commands, autoLocal = false, changed = () => {}, now = Date.now, hooks = {} },
                { spawn = childProcess.spawn, createServer = net.createServer } = {}) {
  const clients = new Set();
  const servers = [];
  const file = join(root, "session.json");
  const audit = join(root, "history.json");
  const grants = new Map();
  let startupPaused = false;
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
  function allowed(key) { return channelAllowed(modeOf(hooks), key) && now() < (grants.get(key) || 0); }
  function stop(key) {
    if (!key || key === "local/desktop") startupPaused = true;
    peers.cancel(key);
    if (key) grants.delete(key); else grants.clear();
    for (const c of clients) if (!key || key === c.key) c.close();
    hooks.stopped?.(key);
    log("Pausa · " + (key || "tudo"));
  }
  function continuousLocal() {
    return autoLocal && modeOf(hooks) === "free";
  }
  function allow(key) {
    if (!channelAllowed(modeOf(hooks), key) || !peers.paired(key.split("/")[0])) return;
    if (grants.has(key) && !allowed(key)) stop(key);
    const continuous = continuousLocal() && key === "local/desktop";
    grants.set(key, continuous ? Infinity : now() + 600000);
    log((continuous ? "Até pausar · " : "10 min · ") + key);
  }
  function session(socket, key, channel) {
    if (clients.size >= 12 || !channelAllowed(modeOf(hooks), key)) return socket.destroy();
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
    socket.once("end", client.close);
    const requests = new Map();
    // Opaque identity for a single authenticated connection, never a shared channel key.
    const identity = {};
    const current = mode => clients.has(client) && !socket.destroyed && mode === modeOf(hooks) && allowed(key);
    const deny = id => write(socket, { jsonrpc: "2.0", id, error: { code: -32001,
      message: "Acesso negado. Confira as permissões na bandeja do pata-desktop." } });
    async function forward(msg) {
      const { id, method } = msg;
      if (!clients.has(client) || typeof method !== "string" || requests.has(id) ||
          (id !== undefined && typeof id !== "string" && !Number.isSafeInteger(id)) ||
          requests.size >= 128) return client.close();
      const mode = modeOf(hooks);
      if (!channelAllowed(mode, key)) return client.close();
      const discovery = ["initialize", "notifications/initialized", "ping", "tools/list", "notifications/cancelled"];
      if (!discovery.includes(method)) {
        const name = msg.params?.name;
        const valid = id !== undefined && method === "tools/call" && typeof name === "string" && /^[\w.-]{1,128}$/.test(name);
        let ok = valid && current(mode) && permitted(mode, msg, typeof hooks.filter === "function");
        if (ok && mode === "protected") {
          try { ok = (await hooks.authorize?.(msg, key, identity)) === true; }
          catch { ok = false; }
        }
        if (!clients.has(client)) return;
        if (!ok || !current(mode)) {
          if (valid) log("Bloqueado · " + key);
          if (id !== undefined) await deny(id);
          return;
        }
        log(key + " · " + name);
        if (!current(mode)) return client.close();
        hooks.activity?.(msg, key);
        if (!current(mode)) return client.close();
      }
      if (id !== undefined) requests.set(id, { msg, mode });
      await write(child.stdin, msg);
    }
    async function respond(response) {
      if (!clients.has(client)) return;
      if (response.method !== undefined) {
        // Unsolicited notifications must not expose driver output in restricted modes.
        if (modeOf(hooks) === "free") await write(socket, response);
        return;
      }
      const { id } = response;
      const request = requests.get(id);
      if (!request) return client.close();
      const { msg, mode } = request;
      if (msg.method === "tools/call") {
        if (!current(mode)) return client.close();
        if (channel === "desktop") {
          try {
            if (hooks.filter) response = await hooks.filter(response, msg, key, identity);
            else if (mode !== "free") {
              // A tool can include imagery or text even when its name suggests input only.
              response = { jsonrpc: "2.0", id, result: { isError: !!(response.error || response.result?.isError),
                content: [{ type: "text", text: "Conteúdo oculto pelo modo de proteção." }] } };
            }
          } catch { response = null; }
        }
        if (!current(mode)) return client.close();
      }
      requests.delete(id);
      if (response?.jsonrpc !== "2.0" || response.id !== id || response.method !== undefined) return deny(id);
      await write(socket, response);
    }
    pump(socket, 4 * 1024 * 1024, forward).catch(client.close);
    pump(child.stdout, 64 * 1024 * 1024, respond).catch(client.close);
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
      const key = source + "/" + channel;
      const server = createServer(s => {
        if (!channelAllowed(modeOf(hooks), key)) return s.destroy();
        peers.accept(s, key, channel);
      });
      servers.push(server);
      await new Promise((resolve, reject) => server.once("error", reject).listen(path, resolve));
      endpoints[source][channel] = path;
    }
    fs.writeFileSync(file, JSON.stringify(endpoints), { mode: 0o600 });
    if (!startupPaused && continuousLocal() && commands.desktop) allow("local/desktop");
    return endpoints;
  }
  return { start, stop, allow, allowed, paired: peers.paired, pending: peers.pending,
    approve(source, code) {
      if (!peers.approve(source, code)) return false;
      log("Pareado · " + source);
      if (continuousLocal() && source === "local") allow("local/desktop");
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
