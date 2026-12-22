const fs = require("node:fs");
const path = require("node:path");

function check(read) {
  try { return read(); } catch { return undefined; }
}

function fileAvailable(file, flags) {
  return fs.statSync(file).isFile() && fs.accessSync(file, flags) === undefined;
}

function diagnose({ root, resources, control, registered, electron, mode, activityStatus }, {
  platform = process.platform, env = process.env,
} = {}) {
  const { R_OK, W_OK, X_OK } = fs.constants;
  const driver = check(() => {
    const dir = path.join(resources, "driver");
    const entry = fs.readFileSync(path.join(dir, "entry.txt"), "utf8").trim();
    if (!entry || path.isAbsolute(entry) || entry.split(/[\\/]/).includes("..")) return false;
    return fileAvailable(path.join(dir, entry), platform === "win32" ? R_OK : X_OK);
  });
  const plugin = check(() => fileAvailable(path.join(resources, "plugin", "server.mjs"), R_OK));
  const session = check(() => {
    fs.accessSync(root, W_OK);
    return fileAvailable(path.join(root, "session.json"), R_OK);
  });
  const lines = [
    "Instalação · " + (driver && plugin ? "driver e plugin presentes" :
      "reinstale o aplicativo. Componente indisponível: " + [!driver && "driver", !plugin && "plugin"].filter(Boolean).join(", ")),
    "Sessão local · " + (session ? "arquivo de sessão legível e pasta gravável" :
      "verifique as permissões da pasta .pata e reinicie o aplicativo"),
  ];
  if (platform === "darwin") {
    const prefs = electron?.systemPreferences;
    const screen = check(() => prefs.getMediaAccessStatus("screen"));
    const input = check(() => prefs.isTrustedAccessibilityClient(false));
    lines.push("macOS · Gravação da Tela: " + (screen === "granted" ? "permitida" :
      (["denied", "restricted"].includes(screen) ? "bloqueada" : "a confirmar") +
      ". Confira Privacidade e Segurança > Gravação da Tela"),
    "Acessibilidade do aplicativo: " + (input === true ? "permitida" :
      (input === false ? "sem permissão" : "a confirmar") + ". Confira Privacidade e Segurança > Acessibilidade"));
  } else if (platform === "linux") {
    const wayland = env.XDG_SESSION_TYPE === "wayland" || !!env.WAYLAND_DISPLAY;
    lines.push("Linux · " + (wayland ? "Wayland pode restringir captura, entrada e atalhos. Confira as permissões do compositor" :
      env.DISPLAY ? "display X11 disponível. Confira captura e entrada na sessão gráfica" :
      "sessão gráfica não identificada. Abra o aplicativo na sessão gráfica do usuário"));
  } else if (platform === "win32") {
    lines.push("Windows · Telas protegidas do UAC e janelas elevadas podem limitar o controle.");
  } else lines.push("Sistema sem verificação automática de permissões.");

  for (const [source, name] of [["local", "Local"], ["remote", "SSH"]]) {
    const paired = check(() => control.paired(source));
    const pending = paired === false && check(() => Boolean(control.pending(source)));
    const pairing = paired === true ? "pareado" : paired !== false || pending === undefined ? "pareamento a confirmar" :
      pending ? "pedido pendente. Confira o código ao parear pela bandeja" :
      "sem pareamento. Para conectar, abra o plugin e pareie pela bandeja";
    const channels = [["desktop", "desktop"], ["chrome", "Chrome"]].map(([channel, label]) => {
      const allowed = check(() => control.allowed(source + "/" + channel));
      return label + " " + (allowed === true ? "liberado" : allowed === false ? "pausado" : "a confirmar");
    });
    lines.push(name + " · " + pairing + " · " + channels.join(", "));
  }
  const names = new Map([["free", "Livre"], ["protected", "Protegido"], ["assistant", "Assistente"]]);
  lines.push("Modo · " + (names.get(mode) || "a confirmar"),
    "Atalho de parada · " + (registered ? (platform === "darwin" ? "Command" : "Ctrl") + "+Shift+F12 registrado" :
      "indisponível. Use Parar tudo na bandeja e confira conflitos de atalhos"));
  const activityPrefix = "Pausa automática e Esc duplo · ";
  const states = ["ativos", "iniciando", "desativados", "indisponíveis no Windows", "indisponíveis neste sistema"];
  const activity = states.find(state => activityStatus === activityPrefix + state || activityStatus === state);
  lines.push(activityPrefix + (activity || (platform === "win32" ? "confira o estado na bandeja" : "indisponíveis neste sistema")));
  return lines.join("\n");
}

module.exports = { diagnose };
