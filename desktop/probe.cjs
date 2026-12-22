// Native MCP discovery in CI. Do not send input to the runner's desktop.
const { join } = require("node:path");
const fs = require("node:fs");
const readline = require("node:readline");
const { spawn } = require("node:child_process");
const dir = join(__dirname, "driver");
const driver = join(dir, fs.readFileSync(join(dir, "entry.txt"), "utf8").trim());
const child = spawn(driver, ["mcp", "--direct"], { stdio: ["pipe", "pipe", "inherit"] });
const send = (method, id, params) => child.stdin.write(JSON.stringify({ jsonrpc:"2.0", method, id, params })+"\n");
process.exitCode = 1;
const deadline = setTimeout(() => child.kill(), 30000);
child.on("exit", () => clearTimeout(deadline));
readline.createInterface({input:child.stdout}).on("line", line => {
  const response = JSON.parse(line);
  if (response.error) throw Error(JSON.stringify(response.error));
  if (response.id === 1) {
    send("notifications/initialized");
    send("tools/list", 2, {});
  }
  if (response.id === 2 && response.result.tools.length) {
    console.log("Cua MCP tools:", response.result.tools.map(t=>t.name).join(", "));
    process.exitCode = 0;
    child.kill();
  }
});
send("initialize",1,{protocolVersion:"2025-06-18", capabilities:{}, clientInfo:{name:"pata",version:require("./package.json").version}});
