const electron = require("electron");
const { app, Tray, Menu, clipboard, globalShortcut, dialog, shell, nativeImage, powerMonitor } = electron;
const { join } = require("node:path");
const { homedir } = require("node:os");
const fs = require("node:fs");
const { broker } = require("./broker.cjs");
const { createDriver } = require("./driver.cjs");
const { createDisplays } = require("./displays.cjs");
const { createComputer } = require("./computer.cjs");
const { TITLE } = require("./feedback.cjs");
const { clients } = require("./clients.cjs");
const { createControls } = require("./tray-controls.cjs");
const { install } = require("./install-update.cjs");
const { checkUpdates } = require("./check-updates.cjs");
const autoLocal = require("./package.json").pataAutoLocal === true;
const root = join(homedir(), ".pata");
const resources = process.resourcesPath;
const shortcut = "CommandOrControl+Shift+F12";
let updateStatus, tray, control, options, timer, checking = false, updater, registered;
const labels = {
  "local/desktop": "Tela, mouse e teclado",
  "remote/desktop": "SSH · Controle do computador",
};
function pairingItems(source) {
  const name = source === "local" ? "local" : "SSH";
  const paired = control.paired(source);
  const code = control.pending(source);
  const pair = {
    label: "Parear " + (paired ? "outro " : "") + "cliente " + name + (code ? " · pedido recebido" : ""),
    enabled: options.enabled(source + "/desktop"),
    click: () => {
      try {
        if (!code || control.pending(source) !== code) {
          dialog.showMessageBoxSync({message:"Abra uma nova conversa no cliente que quer parear e volte à bandeja em até dois minutos."});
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
  if (!paired) return [pair];
  return [...(code ? [pair] : []), { label: "Revogar acesso " + name, click: () => {
    try { control.forget(source); }
    catch { dialog.showErrorBox("pata-desktop", "Não foi possível salvar a alteração. Verifique a pasta .pata."); }
  } }];
}
function clientItems() {
  return { label: "Conectar um cliente", submenu: clients({ root, resources }).map(({ name, detail, text }) => ({
    label: name, click: () => {
      const choice = dialog.showMessageBoxSync({
        title: "pata-desktop", message: "Conectar " + name, detail: detail + "\n\n" + text,
        buttons: ["Fechar", "Copiar"], defaultId: 1, cancelId: 0,
      });
      if (choice === 1) clipboard.writeText(text);
    },
  })) };
}
function trayIcon(active) {
  const name = active ? "liberado" : "pausado";
  const template = process.platform === "darwin";
  const icon = nativeImage.createFromPath(join(resources, "icons", name + (template ? "Template.png" : ".png")));
  if (template) icon.setTemplateImage(true);
  return icon;
}
function menu() {
  if (!tray || tray.isDestroyed() || !control) return;
  const active = Object.keys(labels).some(control.allowed);
  const status = options.status();
  tray.setToolTip("pata-desktop · " + options.modeName() + " · " + status + (options.listening() ? " · Ouvindo…" : ""));
  tray.setImage(trayIcon(active));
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
          "O cliente pareado poderá operar qualquer aplicativo aberto, inclusive o navegador, com as suas permissões. A tela pode conter dados privados.",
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
    { type: "separator" }, clientItems(), ...pairingItems("local"), ...pairingItems("remote"),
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
    { label: checking ? updateStatus : "Verificar atualizações", enabled: !checking, click: manualCheck },
    { label: "Sair", click: () => app.quit() },
  ]));
}
async function manualCheck() {
  if (checking) return;
  checking = true;
  updateStatus = "Verificando…";
  menu();
  let installing = false;
  try {
    if (updater) {
      const result = await updater.checkForUpdates();
      if (!result) throw Error("Unavailable");
      dialog.showMessageBoxSync({message: result.isUpdateAvailable ? "Atualização em andamento" : "O pata-desktop está atualizado"});
      return;
    }
    const next = await checkUpdates({ version: app.getVersion(), autoLocal });
    if (!next) return dialog.showMessageBoxSync({message: "O pata-desktop está atualizado", detail: app.getVersion()});
    if (next.manualOnly) {
      const choice = dialog.showMessageBoxSync({
        title: "pata-desktop", message: "Versão " + next.version + " disponível",
        detail: "Esta versão exige instalação manual. Abrir a página da versão no GitHub?",
        buttons: ["Depois", "Abrir no GitHub"], defaultId: 0, cancelId: 0,
      });
      if (choice === 1) await shell.openExternal(next.url);
      return;
    }
    control.stop();
    const mac = process.platform === "darwin";
    const choice = dialog.showMessageBoxSync({
      title: "pata-desktop", message: "Atualizar para " + next.version + "?",
      detail: "Versão atual " + app.getVersion() + ". O acesso foi pausado. O aplicativo vai conferir o SHA-256 e fechar para atualizar. " +
        (mac ? "Na janela do disco, arraste o aplicativo para Aplicativos." :
          process.platform === "win32" ? "Confirme o instalador do Windows quando solicitado." : "O AppImage será substituído e reiniciado."),
      buttons: ["Depois", mac ? "Baixar e abrir" : "Baixar e instalar"], defaultId: 0, cancelId: 0,
    });
    if (choice !== 1) return;
    installing = true;
    await install(next, {app, shell, progress(percent) {
      updateStatus = percent === 100 ? "Conferindo instalador…" : "Baixando · " + percent + "%";
      menu();
    }});
  } catch {
    dialog.showErrorBox("pata-desktop", installing ?
      "Não foi possível baixar, verificar ou abrir o instalador. Confira a conexão e as permissões e tente novamente." :
      "Não foi possível verificar atualizações. Confira a conexão e tente novamente.");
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
  tray = new Tray(trayIcon(false));
  options = createControls({ root, resources, electron, changed: menu, autoLocal });
  const displays = createDisplays(electron);
  control = broker({ root, autoLocal, changed: menu, hooks: options.hooks, connect: () =>
    createComputer({ driver: createDriver({ program: driver }), displays, ownTitle: TITLE }) });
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
