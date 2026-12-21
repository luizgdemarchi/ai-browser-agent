// Runs in the user's session, or as the forced command of a restricted SSH key.
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { homedir } = require("node:os");
const { connect } = require("node:net");
const forced = process.argv[2] === "--ssh";
const channel = forced ? process.env.SSH_ORIGINAL_COMMAND : process.argv[2];
if (!["chrome", "desktop"].includes(channel)) process.exit(2);
const source = forced || process.env.SSH_CONNECTION ? "remote" : "local";
try {
  const endpoints = JSON.parse(readFileSync(join(homedir(), ".pata", "session.json"), "utf8"));
  const socket = connect(endpoints[source][channel]);
  socket.on("error", () => { console.error("Abra o Pata na bandeja."); process.exit(1); });
  socket.once("connect", () => {
    process.stdin.pipe(socket);
    socket.pipe(process.stdout);
  });
  socket.once("close", () => process.exit(0));
} catch {
  console.error("Inicie o aplicativo Pata no computador de destino.");
  process.exit(1);
}
