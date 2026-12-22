const electron = require("electron");
const { app, Tray, Menu, globalShortcut, dialog, shell, nativeImage, powerMonitor } = electron;
const { join } = require("node:path");
const { homedir } = require("node:os");
const fs = require("node:fs");
const { broker } = require("./broker.cjs");
const { createControls } = require("./tray-controls.cjs");
const { checkUpdates, releasesUrl } = require("./check-updates.cjs");
const autoLocal = require("./package.json").pataAutoLocal === true;
const root = join(homedir(), ".pata");
const resources = process.resourcesPath;
const shortcut = "CommandOrControl+Shift+F12";
let tray, control, options, timer, checking = false, updater, registered;
const labels = {
  "local/desktop": "Tela, mouse e teclado",
  "local/chrome": "Perfis do Chrome",
  "remote/desktop": "SSH · Controle do computador",
  "remote/chrome": "SSH · Perfis do Chrome",
};
function pairingItem(source) {
  const name = source === "local" ? "local" : "SSH";
  const paired = control.paired(source);
  const code = control.pending(source);
  return {
    label: paired ? "Revogar acesso " + name : "Parear cliente " + name + (code ? " · pedido recebido" : ""),
    enabled: paired || options.enabled(source + "/desktop"),
    click: () => {
      try {
        if (paired) return control.forget(source);
        if (!code || control.pending(source) !== code) {
          dialog.showMessageBoxSync({message:"Abra uma nova conversa com o plugin atualizado e volte à bandeja em até dois minutos."});
          return menu();
        }
        const answer = dialog.showMessageBoxSync({
          type: "warning", title: "pata-desktop", message: "Parear cliente " + name + " · " + code + "?",
          detail: "Confira o código no arquivo " + join(root, "clients", source + "-codigo.txt") +
            ". Cancele se não iniciou esta conexão ou se o código for diferente." +
            (source === "local" && options.continuous() ? " Este cliente poderá controlar a tela, o mouse e o teclado ao abrir o pata-desktop." : ""),
          buttons: ["Cancelar", "Parear"], defaultId: 0, cancelId: 0,
        });
        if (answer === 1 && !control.approve(source, code))
          dialog.showErrorBox("pata-desktop", "Pedido expirado. Inicie uma nova conexão.");
      } catch { dialog.showErrorBox("pata-desktop", "Não foi possível salvar a alteração. Verifique a pasta .pata."); }
    },
  };
}
function menu() {
  if (!tray || tray.isDestroyed() || !control) return;
  const active = Object.keys(labels).some(control.allowed);
  const status = options.status();
  tray.setToolTip("pata-desktop · " + options.modeName() + " · " + status + (options.listening() ? " · Ouvindo…" : ""));
  tray.setImage(nativeImage.createFromPath(join(resources, "icons", active ? "icon-active-32.png" : "icon-32.png")).resize({ width: 20, height: 20 }));
  const items = Object.entries(labels).map(([key, label]) => ({
    label: key !== "local/desktop" ? label : options.continuous() ? label + " · até pausar" :
      options.hooks.mode() === "assistant" ? "Observar tela local · 10 minutos" : label,
    enabled: options.enabled(key) && control.paired(key.split("/")[0]), type: "checkbox", checked: control.allowed(key),
    click: () => {
      if (control.allowed(key)) return control.stop(key);
      if (options.continuous() && key === "local/desktop") return control.allow(key);
      const observe = options.hooks.mode() === "assistant";
      const answer = dialog.showMessageBoxSync({
        type: "warning", title: "pata-desktop", message: (observe ? "Observar tela local" : label) + " por 10 minutos?",
        detail: observe ? "O cliente pareado poderá observar sua tela, que pode conter dados privados." :
          "O cliente pareado com este canal poderá agir com suas permissões. A tela pode conter dados privados.",
        buttons: ["Cancelar", "Permitir"], defaultId: 0, cancelId: 0,
      });
      if (answer === 1) control.allow(key); else menu();
    },
  }));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "pata-desktop · " + status, enabled: false },
    { label: "Parar tudo", ...(registered ? { accelerator: shortcut } : {}), click: () => control.stop() },
    ...(!registered ? [{ label: "Atalho de parada indisponível", enabled: false }] : []),
    { type: "separator" }, ...options.items(),
    { type: "separator" }, pairingItem("local"), pairingItem("remote"),
    { type: "separator" }, ...items,
    { type: "separator" },
    { label: "Histórico local", submenu: [
      ...control.history().slice(-15).reverse().map(({ time, event }) => ({
        label: new Date(time).toLocaleString() + " · " + event, enabled: false,
      })),
      { label: "Limpar histórico", click: () => control.clear() },
    ] },
    { type: "separator" },
    { label: "Versão " + app.getVersion(), enabled: false },
    { label: checking ? "Verificando…" : "Verificar atualizações", enabled: !checking, click: manualCheck },
    { label: "Sair", click: () => app.quit() },
  ]));
}
async function manualCheck() {
  if (checking) return;
  checking = true;
  menu();
  const version = app.getVersion();
  try {
    let info;
    try {
      const next = await checkUpdates({ version, autoLocal });
      info = next ? {
        message: "Nova versão disponível · " + next.version,
        detail: "Versão instalada: " + version + "\nNa página da versão, baixe " + next.name,
        url: next.url,
      } : { message: "O pata-desktop está atualizado", detail: "Versão instalada: " + version };
    } catch {
      info = { message: "Não foi possível verificar atualizações",
        detail: "Versão instalada: " + version + "\nConfira a conexão ou consulte as versões no GitHub.", url: releasesUrl };
    }
    const { response } = await dialog.showMessageBox({
      title: "pata-desktop", message: info.message, detail: info.detail,
      buttons: info.url ? ["Fechar", "Abrir no GitHub"] : ["Fechar"], cancelId: 0, defaultId: 0,
    });
    if (response === 1 && info.url) await shell.openExternal(info.url);
  } catch {
    dialog.showErrorBox("pata-desktop", "Não foi possível abrir a página de versões. " + releasesUrl);
  } finally {
    checking = false;
    if (tray && !tray.isDestroyed()) menu();
  }
}
function updates() {
  // Opt in through release builds only. Unsigned test packages never self-update.
  if (!fs.existsSync(join(resources, "updates-enabled"))) return;
  updater = require("electron-updater").autoUpdater;
  updater.channel = "latest-" + process.arch;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  updater.autoInstallOnAppQuit = false;
  updater.on("error", () => console.error("Falha na atualização automática."));
  updater.on("update-downloaded", () => {
    control.stop();
    if (dialog.showMessageBoxSync({ message: "Reiniciar para atualizar o pata-desktop?", buttons: ["Depois", "Reiniciar"], cancelId: 0 }) === 1)
      updater.quitAndInstall();
  });
  const check = () => updater.checkForUpdates().catch(() => {});
  check();
  timer = setInterval(check, 6 * 60 * 60 * 1000);
}
async function start() {
  app.dock?.hide();
  const driver = join(resources, "driver", fs.readFileSync(join(resources, "driver", "entry.txt"), "utf8").trim());
  fs.accessSync(driver);
  tray = new Tray(join(resources, "icons", "icon-32.png"));
  options = createControls({ root, resources, electron, changed: menu, autoLocal });
  control = broker({ root, autoLocal, changed: menu, hooks: options.hooks, commands: {
    desktop: [driver, ["mcp", "--direct"], process.env],
    chrome: [process.execPath, [join(resources, "plugin", "server.mjs")],
      { ...process.env, ELECTRON_RUN_AS_NODE: "1", AI_BROWSER_DESKTOP: "0" }],
  } });
  try { registered = globalShortcut.register(shortcut, () => control.stop()); } catch { registered = false; }
  options.init(control, registered);
  for (const event of ["lock-screen", "suspend"]) powerMonitor.on(event, () => control.stop());
  await control.start();
  menu();
  updates();
}
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start).catch(error => {
  dialog.showErrorBox("pata-desktop", error.message);
  app.quit();
});
app.on("window-all-closed", () => {});
app.on("will-quit", () => {
  clearInterval(timer);
  globalShortcut.unregisterAll();
  control?.close();
  options?.close();
  tray?.destroy();
});
