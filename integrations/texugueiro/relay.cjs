// A separate identity per plugin installation and transport. Never send private keys over IPC.
const fs = require("node:fs");
const { join } = require("node:path");
const { homedir } = require("node:os");
const { connect } = require("node:net");
const { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } = require("node:crypto");
const forced = process.argv[2] === "--ssh";
const channel = forced ? process.env.SSH_ORIGINAL_COMMAND : process.argv[2];
if (channel !== "desktop") process.exit(2);
const source = forced || process.env.SSH_CONNECTION ? "remote" : "local";
const root = join(homedir(), ".pata");
const dir = join(root, "clients");
// Claude Code and Codex keep each plugin version in its own folder. The same
// installation must not ask for pairing again after an update.
const place = __filename.replace(/([\\/])\d+\.\d+\.\d+[^\\/]*(?=[\\/])/g, "$1*");
const id = createHash("sha256").update(place).digest("hex");
const file = join(dir, source + "-" + id + ".pem");
function identity() {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(file)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    // Two conversations may start concurrently. Publish only a complete key.
    const temp = join(dir, randomUUID() + ".tmp");
    fs.writeFileSync(temp, privateKey.export({type:"pkcs8",format:"pem"}), {flag:"wx",mode:0o600});
    try { fs.linkSync(temp, file); }
    catch (err) { if (err.code !== "EEXIST") throw err; }
    finally { fs.unlinkSync(temp); }
  }
  return createPrivateKey(fs.readFileSync(file));
}
try {
  const secret = identity();
  const pub = createPublicKey(secret).export({type:"spki",format:"der"}).toString("base64");
  const code = createHash("sha256").update(pub).digest("hex").slice(0,16);
  const trusted = () => {
    try { return fs.readFileSync(join(root, "trusted-" + source + ".pub"), "utf8").split("\n").includes(pub); }
    catch { return false; }
  };
  // The file shows the client that still has to be compared with the tray.
  if (!trusted()) fs.writeFileSync(join(dir, source + "-codigo.txt"), code + "\n" + __filename + "\n", {mode:0o600});
  function authenticate() {
    return new Promise((resolve, reject) => {
      const endpoints = JSON.parse(fs.readFileSync(join(root, "session.json"), "utf8"));
      const address = endpoints[source][channel];
      if (typeof address !== "string") throw Error("Invalid endpoint");
      const socket = connect(address);
      let challenge = false, line = "";
      socket.setTimeout(6000, () => socket.destroy());
      socket.on("error", () => socket.destroy());
      const failed = () => reject(Error("Falha ao autenticar"));
      socket.once("close", failed);
      function receive(chunk) {
        line += chunk.toString("ascii");
        if (line.length > 128) return socket.destroy();
        if (!line.includes("\n")) return;
        if (!challenge) {
          const prefix = "pata-v1 " + source + "/" + channel + " ";
          if (!line.startsWith(prefix) || !/^[a-f0-9]{64}\n$/.test(line.slice(prefix.length))) return socket.destroy();
          const signature = sign(null, Buffer.from(line.slice(0,-1)), secret);
          challenge = true;
          line = "";
          socket.write(pub + " " + signature.toString("base64") + "\n");
          return;
        }
        if (line !== "OK\n") return socket.destroy();
        socket.setTimeout(0);
        socket.off("data", receive);
        socket.off("close", failed);
        resolve(socket);
      }
      socket.on("data", receive);
    });
  }
  const fail = () => {
    console.error("Confira o aplicativo e o pareamento na bandeja do pata-desktop. Código " + code);
    process.exit(1);
  };
  if (source === "local") desktopRelay(authenticate, trusted).catch(fail);
  else {
    authenticate().then(socket => {
      socket.once("close", () => process.exit(0));
      socket.pipe(process.stdout);
      process.stdin.pipe(socket);
    }).catch(fail);
  }
} catch {
  console.error("Confira a instalação do pata-desktop e as permissões da pasta pessoal.");
  process.exit(1);
}

// Keep stdio alive across local tray pauses. Never replay a tool request:
// it may have acted before the connection was interrupted.
async function desktopRelay(authenticate, trusted) {
  const { createInterface } = require("node:readline");
  const input = createInterface({input:process.stdin, crlfDelay:Infinity});
  const pending = new Set();
  let active, initialize, protocol;
  const output = message => process.stdout.write(JSON.stringify(message) + "\n");
  const error = (id, message) => output({jsonrpc:"2.0", id, error:{code:-32001, message}});
  input.once("close", () => process.exit(0));
  async function open() {
    const resume = !!protocol;
    if (resume && !trusted()) throw Error("Pareamento revogado");
    let socket;
    try { socket = await authenticate(); }
    catch (err) {
      // A paired client can start a few seconds before the tray publishes session.json.
      if (resume || !trusted() || !["ENOENT","ECONNREFUSED"].includes(err.code)) throw err;
      for (const delay of [250, 500, 1000, 2000]) {
        await new Promise(resolve => setTimeout(resolve, delay));
        if (!trusted()) throw err;
        try { socket = await authenticate(); break; }
        catch (retry) {
          if (!["ENOENT","ECONNREFUSED"].includes(retry.code)) throw retry;
        }
      }
      if (!socket) throw err;
    }
    if (input.closed) { socket.destroy(); return; }
    active = socket;
    const lines = createInterface({input:socket, crlfDelay:Infinity});
    let ready, failed;
    const handshake = resume && new Promise((resolve,reject) => {ready=resolve; failed=reject;});
    const timer = resume && setTimeout(() => socket.destroy(), 8000);
    function disconnected() {
      clearTimeout(timer);
      if (active !== socket) return;
      active = undefined;
      failed?.(Error("Inicialização interrompida"));
      for (const id of pending) {
        error(id,"Conexão interrompida. Confira o resultado na tela antes de tentar novamente.");
      }
      pending.clear();
      if (!protocol) process.exit(1);
    }
    socket.once("end", disconnected);
    socket.once("close", disconnected);
    lines.on("error", () => socket.destroy());
    lines.on("line", line => {
      if (socket !== active) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return socket.destroy(); }
      if (!msg || typeof msg !== "object") return socket.destroy();
      if (ready) {
        if (msg.id !== initialize.id || msg.method) return;
        if (msg.result?.protocolVersion !== protocol) return socket.destroy();
        clearTimeout(timer);
        socket.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n');
        ready();
        ready = failed = undefined;
        return;
      }
      if (msg.id !== undefined && !msg.method) {
        pending.delete(msg.id);
        if (!protocol && initialize && msg.id === initialize.id) protocol = msg.result?.protocolVersion;
      }
      if (!process.stdout.write(line + "\n")) {
        socket.pause();
        process.stdout.once("drain", () => socket.resume());
      }
    });
    if (resume) {
      socket.write(JSON.stringify(initialize) + "\n");
      await handshake;
    }
  }
  for await (const line of input) {
    const msg = JSON.parse(line);
    if (!initialize) {
      if (msg.method !== "initialize") throw Error("Esperado initialize");
      initialize = msg;
      await open();
    } else if (!active) {
      if (msg.id === undefined) continue;
      if (msg.method === "ping") {
        output({jsonrpc:"2.0", id:msg.id, result:{}});
        continue;
      }
      try { await open(); } catch {
        error(msg.id, trusted() ? "Abra o pata-desktop e confira a bandeja." : "Pareamento revogado. Pareie o plugin novamente.");
        continue;
      }
    }
    if (!active || active.destroyed || !active.writable) {
      if (msg.id !== undefined) error(msg.id,"Conexão indisponível. Confira a bandeja.");
      continue;
    }
    if (msg.id !== undefined) pending.add(msg.id);
    active.write(line + "\n");
  }
}
