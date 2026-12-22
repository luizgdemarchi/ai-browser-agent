const { spawn } = require("node:child_process");
const { win32 } = require("node:path");
const { createInterface } = require("node:readline");
const { compile } = require("./activity-windows.cjs");

// Call only after explicit opt-in. Each noteAction arms the next three
// seconds of local mouse/keyboard activity. Double Esc (600 ms) is always
// available while the watcher is active. close() silently ends observation.
// The tray must show status, including startup and loss of the watcher.
function startActivity({ pause, status }, {
  platform = process.platform, systemRoot = process.env.SystemRoot, launch = spawn,
} = {}) {
  const label = "Pausa automática e Esc duplo · ";
  let child, lines, watchdog, closed = false, ready = false;
  function close() {
    if (closed) return;
    closed = true;
    clearTimeout(watchdog);
    lines?.close();
    child?.stdin?.end();
    child?.kill();
  }
  function unavailable() {
    if (closed) return;
    close();
    status(label + (platform === "win32" ? "indisponíveis no Windows" : "indisponíveis neste sistema"));
  }
  function noteAction() {
    if (ready && !closed) child.stdin.write("a");
  }
  const control = { close, noteAction };
  if (platform !== "win32" || !systemRoot || !win32.isAbsolute(systemRoot)) {
    unavailable();
    return control;
  }
  status(label + "iniciando");
  const cwd = win32.join(systemRoot, "System32");
  const program = win32.join(cwd, "WindowsPowerShell", "v1.0", "powershell.exe");
  try {
    child = launch(program, [
      "-NoLogo", "-NoProfile", "-NonInteractive", "-Command", compile + "[LocalActivity]::Run()",
    ], { cwd, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  } catch {
    unavailable();
    return control;
  }
  child.on("error", unavailable);
  child.once("exit", unavailable);
  child.stdin.on("error", unavailable);
  child.stdout.on("error", unavailable);
  lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on("error", unavailable);
  lines.once("close", unavailable);
  watchdog = setTimeout(unavailable, 15000);
  lines.on("line", signal => {
    if (closed) return;
    if (!ready && signal === "ready") {
      ready = true;
      clearTimeout(watchdog);
      watchdog = setTimeout(unavailable, 5000);
      status(label + "ativos");
    } else if (!ready) unavailable();
    else if (signal === "alive") watchdog.refresh();
    else if (signal === "pause") pause("Atividade humana");
    else if (signal === "stop") pause("Esc duplo");
    else unavailable();
  });
  return control;
}

module.exports = { startActivity };
