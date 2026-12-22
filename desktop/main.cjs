const { app, Tray, Menu, globalShortcut, dialog, nativeImage, powerMonitor } = require("electron");
const { join } = require("node:path");
const { homedir } = require("node:os");
const fs = require("node:fs");
const { broker } = require("./broker.cjs");
const autoLocal = require("./package.json").pataAutoLocal === true;
const root = join(homedir(), ".pata");
const resources = process.resourcesPath;
const shortcut = "CommandOrControl+Shift+F12";
let tray, control, timer, updateState = "Atualizações", updater, registered;
const labels = {
  "local/desktop": autoLocal ? "Tela, mouse e teclado · até pausar" : "Tela, mouse e teclado",
  "local/chrome": "Perfis do Chrome",
  "remote/desktop": "SSH · Controle do computador",
  "remote/chrome": "SSH · Perfis do Chrome",
};
function menu() {
  if (!tray || !control) return;
  const active = Object.keys(labels).some(control.allowed);
  const status = active ? "Acesso liberado" : "Pausado";
  tray.setToolTip("Pata · " + status);
  tray.setImage(nativeImage.createFromPath(join(resources, "icons", active ? "icon-active-32.png" : "icon-32.png")).resize({ width: 20, height: 20 }));
  const items = Object.entries(labels).map(([key, label]) => ({
    label, type: "checkbox", checked: control.allowed(key),
    click: () => {
      if (control.allowed(key)) return control.stop(key);
      if (autoLocal && key === "local/desktop") return control.allow(key);
      const answer = dialog.showMessageBoxSync({
        type: "warning", title: "Pata", message: label + " por 10 minutos?",
        detail: "Qualquer cliente conectado a este canal poderá agir com suas permissões. A tela pode conter dados privados.",
        buttons: ["Cancelar", "Permitir"], defaultId: 0, cancelId: 0,
      });
      if (answer === 1) control.allow(key); else menu();
    },
  }));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Pata · " + status, enabled: false },
    { label: "Parar tudo", ...(registered ? { accelerator: shortcut } : {}), click: () => control.stop() },
    { type: "separator" }, ...items,
    { type: "separator" },
    { label: "Histórico local", submenu: [
      ...control.history().slice(-15).reverse().map(({ time, event }) => ({
        label: new Date(time).toLocaleString() + " · " + event, enabled: false,
      })),
      { label: "Limpar histórico", click: () => control.clear() },
    ] },
    { label: updateState, enabled: !!updater, click: () => updater.checkForUpdates().catch(() => {}) },
    { label: "Sair", click: () => app.quit() },
  ]));
}
function updates() {
  // Opt in through release builds only. Unsigned test packages never self-update.
  if (!fs.existsSync(join(resources, "updates-enabled"))) {
    updateState = "Atualizações desativadas nesta compilação";
    return menu();
  }
  updater = require("electron-updater").autoUpdater;
  updater.channel = "latest-" + process.arch;
  updater.allowDowngrade = false;
  updater.allowPrerelease = false;
  updater.autoInstallOnAppQuit = false;
  updater.on("error", () => { updateState = "Erro ao atualizar · Tentar de novo"; menu(); });
  updater.on("update-downloaded", () => {
    control.stop();
    if (dialog.showMessageBoxSync({ message: "Reiniciar para atualizar o Pata?", buttons: ["Depois", "Reiniciar"], cancelId: 0 }) === 1)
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
  control = broker({ root, autoLocal, changed: menu, commands: {
    desktop: [driver, ["mcp", "--direct"], process.env],
    chrome: [process.execPath, [join(resources, "plugin", "server.mjs")],
      { ...process.env, ELECTRON_RUN_AS_NODE: "1", AI_BROWSER_DESKTOP: "0" }],
  } });
  await control.start();
  registered = globalShortcut.register(shortcut, () => control.stop());
  for (const event of ["lock-screen", "suspend"]) powerMonitor.on(event, () => control.stop());
  menu();
  updates();
}
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(start).catch(error => {
  dialog.showErrorBox("Pata", error.message);
  app.quit();
});
app.on("window-all-closed", () => {});
app.on("will-quit", () => {
  clearInterval(timer);
  globalShortcut.unregisterAll();
  control?.close();
  tray?.destroy();
});
