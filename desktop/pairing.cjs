const fs = require("node:fs");
const { join } = require("node:path");
const { createHash, createPublicKey, randomBytes, verify } = require("node:crypto");

function pairing(root, now, changed, authorized) {
  const waiting = new Set();
  const requests = new Map();
  const trusted = new Map();
  const path = source => join(root, "trusted-" + source + ".pub");
  for (const source of ["local", "remote"]) {
    try { trusted.set(source, fs.readFileSync(path(source), "utf8")); } catch {}
  }
  function pending(source) {
    const request = requests.get(source);
    return request && request.until > now() ? request.code : undefined;
  }
  function cancel(key) {
    for (const client of waiting) if (!key || key === client.key) client.close();
    if (key) requests.delete(key.split("/")[0]); else requests.clear();
  }
  function accept(socket, key, channel) {
    if (waiting.size >= 12) return socket.destroy();
    const source = key.split("/")[0];
    const challenge = "pata-v1 " + key + " " + randomBytes(32).toString("hex");
    const client = { key, close() { waiting.delete(client); socket.destroy(); } };
    waiting.add(client);
    socket.on("error", client.close);
    socket.once("close", client.close);
    socket.setTimeout(5000, client.close);
    socket.write(challenge + "\n");
    let data = "";
    socket.setEncoding("utf8");
    function receive(chunk) {
      data += chunk;
      if (data.length > 160 || !waiting.has(client)) return client.close();
      if (!data.includes("\n")) return;
      const match = /^([A-Za-z0-9+/]{59}=) ([A-Za-z0-9+/]{86}==)\n$/.exec(data);
      if (!match) return client.close();
      const [, pub, sig] = match;
      try {
        const publicKey = createPublicKey({ key: Buffer.from(pub, "base64"), type: "spki", format: "der" });
        if (publicKey.asymmetricKeyType !== "ed25519" ||
            !verify(null, Buffer.from(challenge), publicKey, Buffer.from(sig, "base64"))) return client.close();
      } catch { return client.close(); }
      if (trusted.get(source) !== pub) {
        if (!trusted.has(source) && !pending(source)) {
          const code = createHash("sha256").update(pub).digest("hex").slice(0, 16);
          requests.set(source, { code, pub, until: now() + 120000 });
          changed();
        }
        return client.close();
      }
      waiting.delete(client);
      socket.setTimeout(0);
      socket.off("data", receive);
      socket.write("OK\n");
      authorized(socket, key, channel);
    }
    socket.on("data", receive);
  }
  return { accept, cancel, pending, paired: source => trusted.has(source),
    approve(source, code) {
      if (!code || pending(source) !== code || trusted.has(source)) return false;
      const { pub } = requests.get(source);
      fs.writeFileSync(path(source), pub, { flag: "wx", mode: 0o600 });
      trusted.set(source, pub);
      requests.delete(source);
      return true;
    },
    forget(source) {
      fs.rmSync(path(source), { force: true });
      trusted.delete(source);
      requests.delete(source);
    },
  };
}
module.exports = { pairing };
