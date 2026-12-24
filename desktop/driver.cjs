const childProcess = require("node:child_process");
const { lines } = require("./frames.cjs");

const LIMIT = 64 * 1024 * 1024;
const PROTOCOL = "2025-06-18";

// The bundled driver may report usage and look for its own updates. The tray
// ships a pinned, verified build and keeps the session on this computer.
function quiet(env) {
  return { ...env, DO_NOT_TRACK: "1", CUA_TELEMETRY_ENABLED: "false",
    CUA_DRIVER_RS_TELEMETRY_ENABLED: "false", CUA_DRIVER_RS_UPDATE_CHECK: "false" };
}

function stopped() {
  return Object.assign(Error("O motor de controle parou."), { code: "DRIVER_STOPPED" });
}

// One native process per MCP connection, started by the first permitted call.
// close() kills it, so "Parar tudo" also interrupts an action in progress.
function createDriver({ program, args = ["mcp", "--direct", "--legacy-mcp"], env = process.env, timeout = 45000 },
                      { spawn = childProcess.spawn } = {}) {
  let running, closed = false;
  function launch() {
    const child = spawn(program, args, { windowsHide: true, stdio: ["pipe", "pipe", "ignore"], env: quiet(env) });
    const pending = new Map();
    let next = 0;
    const session = { child, end() {
      if (running === session) running = undefined;
      child.kill("SIGKILL");
      for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(stopped()); }
      pending.clear();
    } };
    for (const event of ["error", "exit"]) child.on(event, session.end);
    child.stdin.on("error", session.end);
    session.request = (method, params, limit = timeout) => new Promise((resolve, reject) => {
      const id = ++next;
      const timer = setTimeout(() => {
        // The driver may still be acting. Kill it rather than let a late input land.
        session.end();
      }, limit);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
    lines(child.stdout, LIMIT, msg => {
      const call = msg.method === undefined && pending.get(msg.id);
      if (!call) return;
      pending.delete(msg.id);
      clearTimeout(call.timer);
      if (msg.error) call.reject(Object.assign(Error(String(msg.error.message)), { code: "ACTION_FAILED" }));
      else call.resolve(msg.result);
    }).then(session.end, session.end);
    session.ready = session.request("initialize", { protocolVersion: PROTOCOL, capabilities: {},
      clientInfo: { name: "pata-desktop", version: require("./package.json").version } })
      .then(() => child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n'));
    return session;
  }
  async function request(method, params, limit) {
    if (closed) throw stopped();
    const session = running ??= launch();
    await session.ready;
    if (closed) throw stopped();
    return session.request(method, params, limit);
  }
  return {
    call: (name, input = {}, limit) => request("tools/call", { name, arguments: input }, limit),
    list: async () => (await request("tools/list", {})).tools,
    close() { closed = true; running?.end(); },
  };
}
module.exports = { createDriver };
