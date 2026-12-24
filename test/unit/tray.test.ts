import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { connect as openSocket } from "node:net";
import { once } from "node:events";
import { generateKeyPairSync, sign } from "node:crypto";
import { tmpdir } from "node:os";
import { expect, it, vi } from "vitest";
// @ts-expect-error Tray code runs directly in Electron.
import { broker } from "../../desktop/broker.cjs";

it.each([false, true])("enforces tray permissions with autoLocal=%s", async (autoLocal) => {
  const home = mkdtempSync(join(tmpdir(), "pata-"));
  const root = join(home, ".pata");
  let clock = Date.now();
  const performed: string[] = [];
  const connect = () => ({ close() {}, async run(name: string, _args: object, { before }: { before: (action: object) => void }) {
    before({ name, background: true });
    performed.push(name);
    return { notes: ["sent"] };
  } });
  const startBroker = () => broker({ root, autoLocal, now: () => clock, connect });
  let control = startBroker();
  const plugin = JSON.parse(readFileSync("integrations/texugueiro/.claude-plugin/plugin.json","utf8"));
  const config = plugin.mcpServers["pata-desktop"];
  const clients: Client[] = [];
  async function open(remote: boolean, folder = resolve("integrations/texugueiro")) {
    const client = new Client({name:"texugueiro-test",version:"1"});
    const transport = new StdioClientTransport({
      command:process.execPath, args:config.args.map((a:string)=>remote && a === "desktop" ? "--ssh" : a.replace("${CLAUDE_PLUGIN_ROOT}",folder)),
      env:{ HOME:home, USERPROFILE:home, SSH_ORIGINAL_COMMAND:remote ? "desktop" : "" },
    });
    clients.push(client);
    await client.connect(transport);
    return client;
  }
  const call = (client:Client) => client.callTool({name:"type_text", arguments:{view:1, text:"hidden-value"}});
  try {
    await control.start();
    expect(control.allowed("local/desktop")).toBe(false);
    for (const source of ["local", "remote"]) {
      await expect(open(source === "remote")).rejects.toThrow();
      const code = readFileSync(join(root, "clients", source + "-codigo.txt"), "utf8").split("\n")[0];
      expect(control.pending(source)).toBe(code);
      expect(control.approve(source, "invalid")).toBe(false);
      expect(control.approve(source, code)).toBe(true);
    }
    const local = await open(false), remote = await open(true);
    // The official client validates every definition while listing.
    const { tools } = await local.listTools();
    expect(tools.map(tool => tool.name)).toContain("screenshot");
    expect(local.getInstructions()).toContain("segundo plano");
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
    const count = performed.length;
    expect(control.history().filter((entry:{event:string})=>entry.event.endsWith(" · type_text")).length).toBeGreaterThanOrEqual(count);
    control.close();
    await local.ping();
    await expect(call(local)).rejects.toThrow(/Abra o pata-desktop/);
    control = startBroker();
    await control.start();
    if (!autoLocal) control.allow("local/desktop");
    await expect(call(local)).resolves.toHaveProperty("content");
    control.stop("local/desktop");
    const paused = await open(false);
    await expect(call(paused)).rejects.toThrow(/negado/);

    control.forget("local");
    await expect(paused.ping()).resolves.toEqual({});
    await expect(call(paused)).rejects.toThrow(/revogado/);
    expect(control.pending("local")).toBeUndefined();
    expect(control.paired("local")).toBe(false);
    await expect(open(false)).rejects.toThrow();
    control.clear();
    expect(control.history()).toEqual([]);
  } finally {
    await Promise.all(clients.map(c=>c.close()));
    control.close();
    rmSync(home,{recursive:true, force:true});
  }
});

it("rejects old clients, expired pairing, replay and channel changes before giving access to the computer", async () => {
  const root = mkdtempSync(join(tmpdir(), "pata-auth-"));
  let clock = Date.now();
  const connect = vi.fn();
  const control = broker({root, connect, autoLocal:true, now:()=>clock});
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
    expect(connect).not.toHaveBeenCalled();
  } finally {
    control.close();
    rmSync(root,{recursive:true,force:true});
  }
});

it("pairs several local clients, keeps their identity across plugin versions and revokes them together", async () => {
  const home = mkdtempSync(join(tmpdir(), "pata-clients-"));
  const control = broker({ root: join(home, ".pata"), autoLocal: true,
    connect: () => ({ close() {}, run: async () => ({ notes: ["ok"] }) }) });
  const clients: Client[] = [];
  const install = (path: string) => {
    mkdirSync(join(home, path), { recursive: true });
    cpSync("integrations/texugueiro/relay.cjs", join(home, path, "relay.cjs"));
    return join(home, path, "relay.cjs");
  };
  async function open(relay: string) {
    const client = new Client({ name: "test", version: "1" });
    clients.push(client);
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [relay, "desktop"], env: { HOME: home, USERPROFILE: home } }));
    return client.callTool({ name: "list_windows" });
  }
  async function pair(relay: string) {
    await expect(open(relay)).rejects.toThrow();
    const [code, path] = readFileSync(join(home, ".pata", "clients", "local-codigo.txt"), "utf8").split("\n");
    expect(path).toBe(relay);
    expect(control.approve("local", code)).toBe(true);
  }
  try {
    await control.start();
    const claude = install("cache/pata/0.5.0"), codex = install("codex/pata/0.5.0");
    await pair(claude);
    await expect(open(claude)).resolves.toHaveProperty("content");
    await pair(codex);
    await expect(open(claude)).resolves.toHaveProperty("content");
    await expect(open(codex)).resolves.toHaveProperty("content");
    await expect(open(install("cache/pata/0.6.1-beta.2"))).resolves.toHaveProperty("content");
    expect(control.pending("local")).toBeUndefined();
    control.forget("local");
    await expect(open(codex)).rejects.toThrow();
    await expect(open(claude)).rejects.toThrow();
  } finally {
    await Promise.all(clients.map(client => client.close()));
    control.close();
    rmSync(home, { recursive: true, force: true });
  }
}, 40000);
