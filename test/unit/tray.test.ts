import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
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
      const result = method === "initialize"
        ? { protocolVersion: params.protocolVersion, capabilities: {tools:{}}, serverInfo:{name:"fixture", version:"1"} }
        : {content:[{type:"text", text:"sent"}]};
      console.log(JSON.stringify({jsonrpc:"2.0", id, result}));
    });`;
  const control = broker({root, autoLocal, now: () => clock, commands:{desktop:[process.execPath, ["-e", mock]]}});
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
    await expect(call(await connect(false))).rejects.toThrow(/negado/);
    control.clear();
    expect(control.history()).toEqual([]);
  } finally {
    await Promise.all(clients.map(c=>c.close()));
    control.close();
    rmSync(home,{recursive:true, force:true});
  }
});
