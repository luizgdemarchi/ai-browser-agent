import { registerDesktop } from "./desktop.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { EXTENSION_ID } from "../shared/extension-id.js";
import { VERSION } from "../shared/version.js";
import { createBridge } from "./bridge.js";
import { loadConfig } from "./config.js";
import { registerTools } from "./tools.js";

const desktopOnly = process.argv.includes("--desktop-only");
const server = new McpServer({ title: "pata-desktop", name: desktopOnly ? "ai-desktop" : "ai-browser-agent", version: VERSION });
registerDesktop(server);

function setupBrowser() {
  const config = loadConfig();
  const bridge = createBridge({ port: config.port, token: config.token, extensionId: EXTENSION_ID });
  registerTools(server, bridge.send);
  process.stderr.write(`[ai-browser] Token file: ${config.home}/token\n`);
  return bridge;
}

const bridge = desktopOnly ? undefined : setupBrowser();
let shuttingDown = false;
async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  await bridge?.close().catch(() => {});
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
process.stdin.on("close", shutdown);

await server.connect(new StdioServerTransport());
void bridge?.start();
