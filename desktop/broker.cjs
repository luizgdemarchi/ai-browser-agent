const { channelAllowed, modeOf, permitted } = require("./modes.cjs");
const { pairing } = require("./pairing.cjs");
const { lines } = require("./frames.cjs");
const { compose } = require("./privacy.cjs");
const { instructions, tools, validate } = require("./tools.cjs");
const net = require("node:net");
const { randomUUID } = require("node:crypto");
const { join } = require("node:path");
const fs = require("node:fs");

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const QUEUE = 32;
const denials = {
  paused: "Acesso negado. O controle está pausado ou não foi autorizado na bandeja do pata-desktop. Peça para a pessoa conferir.",
  assistant: "Acesso negado. O modo Assistente só permite observar a tela.",
  protected: "Acesso negado. O modo Protegido só aceita uma captura ou uma ação simples por vez, na janela autorizada em foco, com a aprovação da pessoa.",
};

function write(stream, message) {
  return new Promise((resolve, reject) => {
    stream.write(JSON.stringify(message) + "\n", err => err ? reject(err) : resolve());
  });
}

// `connect` returns the computer controls for one connection. The broker is the
// MCP server: no client message reaches the native process directly.
function broker({ root, connect, autoLocal = false, changed = () => {}, now = Date.now, hooks = {} },
                { createServer = net.createServer } = {}) {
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
  function session(socket, key) {
    if (clients.size >= 12 || !channelAllowed(modeOf(hooks), key)) return socket.destroy();
    const computer = connect(key);
    const identity = {};
    let voiceRequest;
    const client = { key, close() {
      if (!clients.delete(client)) return;
      computer.close();
      socket.destroy();
      voiceRequest?.controller.abort();
      hooks.disconnected?.(identity);
    } };
    clients.add(client);
    for (const event of ["error", "close"]) socket.on(event, client.close);
    socket.once("end", client.close);
    // Opaque identity for a single authenticated connection, never a shared channel key.
    const waiting = new Set();
    let queue = Promise.resolve();
    const current = mode => clients.has(client) && !socket.destroyed && mode === modeOf(hooks) && allowed(key);
    const send = message => write(socket, { jsonrpc: "2.0", ...message });
    const deny = (id, mode) => send({ id, error: { code: -32001, message: denials[allowed(key) ? mode : "paused"] ?? denials.paused } });

    async function execute(call, mode, id) {
      const { name, args } = call;
      if (name === "voice_turn") {
        if (key !== "local/desktop" || mode !== "free" || !hooks.voiceTurn) return;
        const controller = new AbortController();
        voiceRequest = { id, controller };
        try { return await hooks.voiceTurn(args, identity, controller.signal); }
        finally { voiceRequest = undefined; }
      }
      let window;
      if (mode === "protected") {
        try { window = await hooks.authorize?.(call, key, identity); } catch {}
        if (!window) return undefined;
      }
      if (!current(mode)) return undefined;
      log(key + " · " + name);
      let reply;
      try {
        reply = await computer.run(name, args, { window, before(action) {
          // Last check before input leaves the tray, after any wait or dialog.
          if (!current(mode)) throw Object.assign(Error(denials.paused), { code: "ACCESS_DENIED" });
          hooks.activity?.(action, key);
          if (!current(mode)) throw Object.assign(Error(denials.paused), { code: "ACCESS_DENIED" });
        } });
      } catch (error) {
        // Unknown failures may carry private paths or window contents.
        reply = error.code && /^[A-Z_]+$/.test(error.code) && !error.syscall ?
          { error: error.code, notes: [error.message], details: error.details || undefined } :
          { error: "ACTION_FAILED", notes: ["Falha interna. Capture de novo antes de repetir."] };
      }
      try { return hooks.filter ? await hooks.filter(reply, call, key, identity) : mode === "free" ? reply : null; }
      catch { return null; }
    }
    async function handle(id, call, mode) {
      if (!waiting.delete(id) || !clients.has(client)) return;
      const reply = current(mode) ? await execute(call, mode, id) : undefined;
      if (!clients.has(client)) return;
      // A pause or a change of mode while the action ran discards its result.
      if (!reply || !current(mode)) {
        log("Bloqueado · " + key);
        return deny(id, mode);
      }
      await send({ id, result: compose(reply) });
    }
    async function receive({ id, method, params }) {
      if (typeof method !== "string" || (id !== undefined && typeof id !== "string" && !Number.isSafeInteger(id))) return client.close();
      if (id === undefined) {
        if (method === "notifications/cancelled") {
          waiting.delete(params?.requestId);
          if (voiceRequest && voiceRequest.id === params?.requestId) voiceRequest.controller.abort();
        }
        return;
      }
      const mode = modeOf(hooks);
      if (!channelAllowed(mode, key)) return client.close();
      if (method === "ping") return send({ id, result: {} });
      if (method === "initialize") return send({ id, result: {
        protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
        capabilities: { tools: {} }, instructions,
        serverInfo: { name: "pata-desktop", title: "pata-desktop", version: require("./package.json").version } } });
      if (method === "tools/list") return send({ id, result: { tools: key === "local/desktop" ? tools : tools.filter(t => t.name !== "voice_turn") } });
      if (method !== "tools/call") return send({ id, error: { code: -32601, message: "Método não disponível." } });
      const name = params?.name, args = params?.arguments ?? {};
      const reason = validate(name, args);
      if (reason) return send({ id, error: { code: -32602, message: reason } });
      if (waiting.has(id) || waiting.size >= QUEUE) return client.close();
      if (!current(mode) || !permitted(mode, name)) {
        log("Bloqueado · " + key);
        return deny(id, mode);
      }
      waiting.add(id);
      // One action at a time. Pings and cancellations are still answered meanwhile.
      queue = queue.then(() => handle(id, { name, args }, mode)).catch(client.close);
    }
    lines(socket, 4 * 1024 * 1024, receive).catch(client.close);
  }
  const timer = setInterval(() => {
    for (const key of grants.keys()) if (!allowed(key)) stop(key);
  }, 1000);
  timer.unref();
  async function start() {
    const endpoints = { local: {}, remote: {} };
    for (const source of Object.keys(endpoints)) {
      const id = randomUUID();
      const path = process.platform === "win32" ? "\\\\.\\pipe\\pata-" + id : join(sockets, id + ".sock");
      const key = source + "/desktop";
      const server = createServer(s => {
        if (!channelAllowed(modeOf(hooks), key)) return s.destroy();
        peers.accept(s, key);
      });
      servers.push(server);
      await new Promise((resolve, reject) => server.once("error", reject).listen(path, resolve));
      endpoints[source].desktop = path;
    }
    fs.writeFileSync(file, JSON.stringify(endpoints), { mode: 0o600 });
    if (!startupPaused && continuousLocal()) allow("local/desktop");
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
