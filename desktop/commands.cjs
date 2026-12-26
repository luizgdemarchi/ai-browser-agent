const { spawn } = require("node:child_process");
const { existsSync } = require("node:fs");
const { win32 } = require("node:path");

// Only these labels reach the menu and the offline recognizer. Neither the
// transcript nor a substring of it becomes an argument to an action.
const commands = new Map([
  ["Parar tudo", async hooks => {
    await hooks.stop();
    return "Todos os acessos foram pausados.";
  }],
  ["Diagnóstico", hooks => hooks.diagnose()],
  ["Estado do acesso", hooks => hooks.status()],
  ["Que horas são", () => new Date().toLocaleTimeString("pt-BR", { timeStyle: "short" })],
  ["Que dia é hoje", () => new Date().toLocaleDateString("pt-BR", { dateStyle: "full" })],
  ["Abrir calculadora", openCalculator],
]);
const phrases = Object.freeze([...commands.keys()]);

function normalize(phrase) {
  if (typeof phrase !== "string" || phrase.length > 80 || /[\p{C}\p{Zl}\p{Zp}]/u.test(phrase)) return "";
  return phrase.trim().toLowerCase().normalize("NFD").replace(/[\u0301\u0303]/g, "")
    .replace(/ +/g, " ").replace(/[.!?]$/, "");
}

function calculator(platform, systemRoot, exists) {
  if (platform === "win32" && /^[a-z]:\\Windows$/i.test(systemRoot)) {
    return [win32.join(systemRoot, "System32", "calc.exe"), []];
  }
  if (platform === "darwin") return ["/usr/bin/open", ["/System/Applications/Calculator.app"]];
  if (platform === "linux") {
    const path = ["/usr/bin/gnome-calculator", "/usr/bin/kcalc", "/usr/bin/mate-calc", "/usr/bin/xcalc"].find(exists);
    if (path) return [path, []];
  }
}

const liveApps = new Map([
  ["Abrir calculadora", ["System32", "calc.exe"]],
  ["Abrir bloco de notas", ["System32", "notepad.exe"]],
  ["Abrir explorador de arquivos", ["explorer.exe"]],
]);
const livePhrases = Object.freeze([...new Set([...phrases, ...liveApps.keys(), "Encerrar voz"])]);

async function runLiveCommand(phrase, hooks, {
  platform = process.platform, systemRoot = process.env.SystemRoot, launch = spawn,
} = {}) {
  if (!liveApps.has(phrase)) return runCommand(phrase, hooks);
  if (platform !== "win32" || !/^[a-z]:\\Windows$/i.test(systemRoot)) return "Aplicativo indisponível.";
  if (hooks.mode() !== "free" || !hooks.allowed()) return "Ative o modo Livre e autorize o controle local para abrir aplicativos.";
  try {
    return await launchApp([win32.join(systemRoot, ...liveApps.get(phrase)), []], launch, "Abertura solicitada.");
  } catch { return "Não foi possível abrir o aplicativo."; }
}

async function openCalculator(hooks, {
  platform = process.platform, systemRoot = process.env.SystemRoot, exists = existsSync, launch = spawn,
} = {}) {
  const permitted = () => hooks.mode() === "free" && hooks.allowed() === true;
  const blocked = "A calculadora exige modo Livre e acesso ao desktop local.";
  if (!permitted()) return blocked;
  const target = calculator(platform, systemRoot, exists);
  if (!target) return "Calculadora indisponível neste sistema.";
  const { response } = await hooks.dialog.showMessageBox({
    type: "question", title: "pata-desktop", message: "Abrir a calculadora neste computador?",
    buttons: ["Cancelar", "Abrir"], defaultId: 0, cancelId: 0,
  });
  if (response !== 1) return "Abertura cancelada.";
  if (!permitted()) return blocked;
  return launchApp(target, launch, "Abertura da calculadora solicitada.");
}

function launchApp(target, launch, message) {
  // A calculator may outlive the tray. Wait only for the launch attempt.
  return new Promise((resolve, reject) => {
    const child = launch(...target, { shell: false, stdio: "ignore" });
    child.once("error", reject);
    child.once("spawn", () => resolve(message));
    child.unref();
  });
}

async function runCommand(phrase, hooks, runtime) {
  const key = normalize(phrase);
  const label = phrases.find(item => normalize(item) === key);
  if (!label) return "Comando não reconhecido.";
  try {
    const result = await commands.get(label)(hooks, runtime);
    if (typeof result === "string") return result;
  } catch { /* Keep private system details out of the tray. */ }
  return "Não foi possível executar o comando local.";
}

module.exports = { phrases, runCommand, livePhrases, runLiveCommand };
