import { getProfile, getSession, getSettings, setSettings, timeAgo } from "./state.js";

const toggle = document.getElementById("toggle") as HTMLButtonElement;
const title = document.getElementById("toggle-title")!;
const desc = document.getElementById("toggle-desc")!;
const dot = document.getElementById("dot")!;
const connection = document.getElementById("connection")!;
const profileCode = document.getElementById("profile-code")!;
const paused = document.getElementById("paused-count")!;
const lastEmpty = document.getElementById("last-action-empty")!;
const lastBody = document.getElementById("last-action-body")!;
const lastTool = document.getElementById("last-action-tool")!;
const lastTarget = document.getElementById("last-action-target")!;
const lastTime = document.getElementById("last-action-time")!;

document.getElementById("version")!.textContent = "v" + chrome.runtime.getManifest().version;

async function render(): Promise<void> {
  const [settings, session, profile] = await Promise.all([getSettings(), getSession(), getProfile()]);
  profileCode.textContent = profile?.code ?? "…";
  const count = session.pausedCount;
  paused.hidden = count === 0;
  paused.textContent = count === 1 ? "1 aba pausada" : `${count} abas pausadas`;
  toggle.setAttribute("aria-pressed", String(settings.enabled));
  title.textContent = settings.enabled ? "Ligado" : "Desligado";
  desc.textContent = settings.enabled
    ? "A IA pode usar este perfil. Clique para desligar."
    : "Clique para a IA poder usar este perfil.";

  dot.className = "dot";
  if (!settings.enabled) {
    connection.textContent = "Desligado";
  } else if (!settings.token) {
    dot.classList.add("erro");
    connection.textContent = "Cole o token em Opções e pareamento.";
  } else if (session.authFailed) {
    dot.classList.add("erro");
    connection.textContent = "Token recusado. Atualize o token em Opções e pareamento.";
  } else if (session.incompatible) {
    dot.classList.add("erro");
    connection.textContent = "Atualize a extensão e o servidor MCP.";
  } else if (session.connected) {
    dot.classList.add("ok");
    connection.textContent = "Conectado";
  } else if (session.connectionLost) {
    dot.classList.add("erro");
    connection.textContent = "Conexão perdida. Verifique o servidor local.";
  } else {
    connection.textContent = "Conectando…";
  }

  const last = session.lastAction;
  lastEmpty.hidden = !!last;
  lastBody.hidden = !last;
  if (last) {
    lastTool.textContent = last.tool;
    lastTarget.textContent = last.target;
    lastTime.textContent = `há ${timeAgo(last.at)}`;
  }
}

toggle.addEventListener("click", async () => {
  const { enabled } = await getSettings();
  await setSettings({ enabled: !enabled });
  await chrome.runtime.sendMessage({ type: "settings-changed" }).catch(() => {});
});

chrome.storage.onChanged.addListener(() => void render());
setInterval(() => void render(), 5000);
void render();
