import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { connect as openSocket } from "node:net";
import { once } from "node:events";
import { generateKeyPairSync, sign } from "node:crypto";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
// @ts-expect-error Tray code runs directly in Electron.
import { broker } from "../../desktop/broker.cjs";

it.each([false, true])("enforces tray permissions with autoLocal=%s", async (autoLocal) => {
  const home = mkdtempSync(join(tmpdir(), "pata-"));
  const root = join(home, ".pata");
  let clock = Date.now();
  const mock = `
    const rl = require("node:readline").createInterface({ input: process.stdin });
    rl.on("line", line => {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) return;
      if (params?.name === "interrupt") process.exit(1);
      const result = method === "initialize"
        ? { protocolVersion: params.protocolVersion, capabilities: {tools:{}}, serverInfo:{name:"fixture", version:"1"} }
        : {content:[{type:"text", text:"sent"}]};
      console.log(JSON.stringify({jsonrpc:"2.0", id, result}));
    });`;
  const startBroker = () => broker({root, autoLocal, now: () => clock, commands:{desktop:[process.execPath, ["-e", mock]]}});
  let control = startBroker();
  const folder = resolve("integrations/texugueiro");
  const plugin = JSON.parse(readFileSync(join(folder,".claude-plugin/plugin.json"),"utf8"));
  const config = plugin.mcpServers["pata-desktop"];
  const clients: Client[] = [];
  async function connect(remote: boolean) {
    const client = new Client({name:"texugueiro-test",version:"1"});
    const transport = new StdioClientTransport({
      command:process.execPath, args:config.args.map((a:string)=>remote && a === "desktop" ? "--ssh" : a.replace("${CLAUDE_PLUGIN_ROOT}",folder)),
      env:{ HOME:home, USERPROFILE:home, SSH_ORIGINAL_COMMAND:remote ? "desktop" : "" },
    });
    clients.push(client);
    await client.connect(transport);
    return client;
  }
  const call = (client:Client) => client.callTool({name:"click", arguments:{text:"hidden-value"}});
  try {
    await control.start();
    expect(control.allowed("local/desktop")).toBe(false);
    for (const source of ["local", "remote"]) {
      await expect(connect(source === "remote")).rejects.toThrow();
      const code = readFileSync(join(root, "clients", source + "-codigo.txt"), "utf8").split("\n")[0];
      expect(control.pending(source)).toBe(code);
      expect(control.approve(source, "invalid")).toBe(false);
      expect(control.approve(source, code)).toBe(true);
    }
    const local = await connect(false), remote = await connect(true);
    expect(control.allowed("local/chrome")).toBe(false);
    expect(control.allowed("remote/chrome")).toBe(false);
    if (!autoLocal) {
      await expect(call(local)).rejects.toThrow(/negado/);
      control.allow("local/desktop");
    }
    expect(await call(local)).toHaveProperty("content");
    await expect(call(remote)).rejects.toThrow(/negado/);
    expect(readFileSync(join(root,"history.json"),"utf8")).not.toContain("hidden-value");
    clock += 600001;
    if (autoLocal) expect(await call(local)).toHaveProperty("content");
    else await expect(call(local)).rejects.toThrow();
    control.allow("remote/desktop");
    expect(await call(remote)).toHaveProperty("content");
    clock += 600001;
    expect(control.allowed("remote/desktop")).toBe(false);
    control.allow("remote/desktop");
    const disconnected = new Promise<void>(resolve => {remote.onclose=resolve;});
    control.stop();
    await disconnected;
    expect(control.allowed("remote/desktop")).toBe(false);
    expect(control.allowed("local/desktop")).toBe(false);
    await expect(local.ping()).resolves.toEqual({});
    await expect(call(local)).rejects.toThrow(/negado/);
    control.allow("local/desktop");
    await expect(call(local)).resolves.toHaveProperty("content");
    await expect(local.callTool({name:"interrupt"})).rejects.toThrow(/interrompida/);
    await expect(call(local)).resolves.toHaveProperty("content");
    expect(control.history().filter((entry:{event:string})=>entry.event.endsWith(" · interrupt"))).toHaveLength(1);
    control.close();
    await local.ping();
    await expect(call(local)).rejects.toThrow(/Abra o pata-desktop/);
    control = startBroker();
    await control.start();
    if (!autoLocal) control.allow("local/desktop");
    await expect(call(local)).resolves.toHaveProperty("content");
    control.stop("local/desktop");
    const paused = await connect(false);
    await expect(call(paused)).rejects.toThrow(/negado/);

    control.forget("local");
    await expect(paused.ping()).resolves.toEqual({});
    await expect(call(paused)).rejects.toThrow(/revogado/);
    expect(control.pending("local")).toBeUndefined();
    expect(control.paired("local")).toBe(false);
    await expect(connect(false)).rejects.toThrow();
    control.clear();
    expect(control.history()).toEqual([]);
  } finally {
    await Promise.all(clients.map(c=>c.close()));
    control.close();
    rmSync(home,{recursive:true, force:true});
  }
});

it("rejects old clients, expired pairing, replay and channel changes before launching a driver", async () => {
  const root = mkdtempSync(join(tmpdir(), "pata-auth-"));
  let clock = Date.now();
  const commands = {desktop:[process.execPath, ["-e", "process.stdin.resume()"]]};
  const control = broker({root, commands, autoLocal:true, now:()=>clock});
  const keys = generateKeyPairSync("ed25519");
  const pub = keys.publicKey.export({type:"spki",format:"der"}).toString("base64");
  async function attempt(address:string, response?:string) {
    const socket = openSocket(address);
    const closed = once(socket, "close");
    const challenge = String((await once(socket,"data"))[0]).trim();
    const proof = pub+" "+sign(null,Buffer.from(challenge),keys.privateKey).toString("base64")+"\n";
    let received = "";
    socket.on("data",chunk=>{received+=chunk;socket.destroy();});
    socket.write(response ?? proof);
    await closed;
    expect(received).toBe("");
    return proof;
  }
  try {
    const {local,remote}=await control.start();
    await attempt(local.desktop, '{"jsonrpc":"2.0","method":"tools/list"}\n');
    expect(control.pending("local")).toBeUndefined();
    await attempt(local.desktop);
    const code = control.pending("local");
    clock += 120001;
    expect(control.approve("local",code)).toBe(false);
    const old = await attempt(local.desktop);
    expect(control.approve("local",code)).toBe(true);
    await attempt(local.desktop,old);
    await attempt(remote.desktop,old);
    expect(control.pending("remote")).toBeUndefined();
  } finally {
    control.close();
    rmSync(root,{recursive:true,force:true});
  }
});
