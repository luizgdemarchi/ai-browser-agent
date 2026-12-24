const fs = require("node:fs");
const { join } = require("node:path");

// The installed executable also runs the relay, so Windows and macOS clients
// don't need Node.js. An AppImage has no fixed path. There, the relay is copied
// to the data folder and runs with the Node.js of the system.
function connection({ root, resources, platform = process.platform, program = process.execPath }) {
  const packaged = join(resources, "relay.cjs");
  if (platform !== "linux") return { command: program, args: [packaged, "desktop"], env: { ELECTRON_RUN_AS_NODE: "1" } };
  const relay = join(root, "relay.cjs");
  const code = fs.readFileSync(packaged);
  if (!fs.existsSync(relay) || !fs.readFileSync(relay).equals(code)) fs.writeFileSync(relay, code, { mode: 0o600 });
  return { command: "node", args: [relay, "desktop"] };
}
const quote = (value, platform) => platform === "win32" ? '"' + value + '"' : "'" + value.replaceAll("'", "'\\''") + "'";

function clients(options) {
  const { platform = process.platform } = options;
  const { command, args, env } = connection(options);
  const [relay, channel] = args;
  const start = [command === "node" ? command : quote(command, platform), quote(relay, platform), channel].join(" ");
  // Another option after --env keeps it from taking the server name as a value.
  const variables = Object.entries(env ?? {}).map(([key, value]) => "--env " + key + "=" + value + " ").join("");
  const node = command === "node" ? " Requer Node.js." : "";
  return [
    { name: "Claude Code", detail: "Execute no terminal e abra uma conversa nova." + node,
      text: "claude mcp add " + variables + "--scope user pata-desktop -- " + start },
    { name: "Codex", detail: "Execute no terminal e abra uma conversa nova." + node,
      text: "codex mcp add " + variables + "pata-desktop -- " + start },
    { name: "outro cliente MCP", detail: "Adicione à configuração de servidores MCP do cliente." + node,
      text: JSON.stringify({ mcpServers: { "pata-desktop": { command, args, ...(env ? { env } : {}) } } }, null, 2) },
  ];
}
module.exports = { clients };
