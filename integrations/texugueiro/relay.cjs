// A separate identity per plugin installation and transport. Never send private keys over IPC.
const fs = require("node:fs");
const { join } = require("node:path");
const { homedir } = require("node:os");
const { connect } = require("node:net");
const { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } = require("node:crypto");
const forced = process.argv[2] === "--ssh";
const channel = forced ? process.env.SSH_ORIGINAL_COMMAND : process.argv[2];
if (!["chrome", "desktop"].includes(channel)) process.exit(2);
const source = forced || process.env.SSH_CONNECTION ? "remote" : "local";
const root = join(homedir(), ".pata");
const dir = join(root, "clients");
const id = createHash("sha256").update(__filename).digest("hex");
const file = join(dir, source + "-" + id + ".pem");
function identity() {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (!fs.existsSync(file)) {
    const { privateKey } = generateKeyPairSync("ed25519");
    // Both MCP channels may start concurrently. Publish only a complete key.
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
  fs.writeFileSync(join(dir, source + "-codigo.txt"), code + "\n" + __filename + "\n", {mode:0o600});
  const endpoints = JSON.parse(fs.readFileSync(join(root, "session.json"), "utf8"));
  const address = endpoints[source][channel];
  if (typeof address !== "string") throw Error("Invalid endpoint");
  const socket = connect(address);
  let ready = false, challenge = false, line = "";
  socket.setTimeout(6000, () => socket.destroy());
  socket.on("error", () => socket.destroy());
  socket.once("close", () => {
    if (!ready) console.error("Confira o pareamento na bandeja do pata-desktop. Código " + code);
    process.exit(ready ? 0 : 1);
  });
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
    ready = true;
    socket.setTimeout(0);
    socket.off("data", receive);
    socket.pipe(process.stdout);
    process.stdin.pipe(socket);
  }
  socket.on("data", receive);
} catch {
  console.error("Confira a instalação do pata-desktop e as permissões da pasta pessoal.");
  process.exit(1);
}
