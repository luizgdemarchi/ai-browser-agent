const { spawn } = require("node:child_process");
const { homedir } = require("node:os");
const { join } = require("node:path");
const channel = process.argv[2];
if (!["desktop", "chrome"].includes(channel)) process.exit(2);
const dir = join(homedir(), ".pata");
const child = spawn("ssh", [
  "-T", "-F", join(dir, "ssh_config"),
  "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes",
  "-o", "UserKnownHostsFile=" + JSON.stringify(join(dir, "known_hosts").replaceAll("\\", "/")),
  "-o", "ForwardAgent=no", "-o", "ForwardX11=no", "-o", "ClearAllForwardings=yes",
  "-o", "IdentitiesOnly=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15",
  "-o", "ServerAliveCountMax=2", "pata-pc", channel,
], { stdio:"inherit", windowsHide:true });
child.on("error", () => { console.error("OpenSSH indisponível."); process.exitCode = 1; });
child.on("exit", code => process.exit(code ?? 1));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill());
