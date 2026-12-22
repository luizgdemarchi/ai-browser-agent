// Linux CI smoke test of the actual packaged tray, plugin and native MCP process.
const { spawn } = require("node:child_process");
const { join, resolve } = require("node:path");
const { existsSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { createInterface } = require("node:readline");
const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

async function test() {
  assert.equal(process.env.GITHUB_ACTIONS, "true");
  const home = mkdtempSync(join(tmpdir(), "pata-ci-"));
  // Seed a paired client in this isolated test home. Production requires the tray.
  const { generateKeyPairSync, createHash } = require("node:crypto");
  const keys = generateKeyPairSync("ed25519");
  const root = join(home, ".pata");
  mkdirSync(join(root,"clients"), { recursive:true, mode:0o700 });
  const id = createHash("sha256").update(resolve("integrations/texugueiro/relay.cjs")).digest("hex");
  writeFileSync(join(root,"clients","local-"+id+".pem"),keys.privateKey.export({type:"pkcs8",format:"pem"}),{mode:0o600});
  writeFileSync(join(root,"trusted-local.pub"),keys.publicKey.export({type:"spki",format:"der"}).toString("base64"));
  const env = { ...process.env, HOME: home, SSH_CONNECTION: "" };
  const app = spawn(resolve("desktop/dist/linux-unpacked/pata-desktop"), ["--no-sandbox"], {env, stdio:"inherit"});
  let relay;
  try {
    for (let i=0; i<100 && !existsSync(join(home,".pata","session.json")); i++) {
      assert.equal(app.exitCode, null);
      await delay(150);
    }
    assert.ok(existsSync(join(home,".pata","session.json")));
    relay = spawn(process.execPath, ["integrations/texugueiro/relay.cjs","desktop"], {env, stdio:["pipe","pipe","inherit"]});
    const input = createInterface({input: relay.stdout})[Symbol.asyncIterator]();
    const send = (id, method, params) => relay.stdin.write(JSON.stringify({jsonrpc:"2.0",id,method,params})+"\n");
    async function read(id) {
      for (;;) {
        const result = await input.next();
        assert.equal(result.done,false);
        const msg = JSON.parse(result.value);
        if (msg.id === id) return msg;
      }
    }
    send(1,"initialize",{protocolVersion:"2025-06-18",capabilities:{},clientInfo:{name:"pata-ci",version:"1"}});
    assert.ok((await read(1)).result);
    send(undefined,"notifications/initialized");
    send(2,"tools/list",{});
    assert.ok((await read(2)).result.tools.length);
    send(3,"tools/call",{name:"computer",arguments:{}});
    assert.equal((await read(3)).error.code,-32001);
    console.log("Tray + Texugueiro relay + Cua MCP + default deny OK");
  } finally {
    relay?.kill();
    app.kill();
    await delay(500);
    rmSync(home,{recursive:true,force:true});
  }
}
test().catch(err => {console.error(err); process.exitCode=1;});
