const guard = require("./guard.cjs");
const { isCapture, isObservation, isBackground, channelAllowed } = require("./modes.cjs");
const { redact } = require("./privacy.cjs");
const { createFeedback } = require("./feedback.cjs");
const { diagnose } = require("./diagnostics.cjs");
const { masks, readPreferences, savePreferences } = require("./tray-preferences.cjs");
const { phrases, runCommand } = require("./commands.cjs");

const names = { free: "Livre", protected: "Protegido", assistant: "Assistente" };
const descriptions = {
  free: "Permite controlar o computador e habilitar Chrome e SSH. Sem máscaras, as capturas são integrais.",
  protected: "Só o desktop local. Escolha os executáveis autorizados. Cada captura de janela ou ação exige confirmação.",
  assistant: "Só observação do desktop local. O cliente não pode enviar cliques ou digitar.",
};
const separator = { type: "separator" };
const info = label => ({ label, enabled: false });

function createControls({ root, resources, electron, changed, autoLocal }, {
  platform = process.platform, feedback = createFeedback(electron),
  listen = require("./voice.cjs").listen, startActivity = require("./activity.cjs").startActivity,
} = {}) {
  const { dialog, nativeImage } = electron;
  const windows = platform === "win32";
  let prefs = readPreferences(root);
  let control, registered, watcher, listening, generation = 0;
  let activityStatus;
  const activityPrefix = "Pausa automática e Esc duplo · ";
  const modeName = () => names[prefs.mode] ?? "Bloqueado";
  const continuous = () => autoLocal && prefs.mode === "free";
  function blocked() {
    if (!prefs.mode) return "Preferências inválidas · escolha um modo para reconfigurar";
    if (prefs.activity && !windows) return "Desmarque a pausa automática do Windows";
    if (prefs.activity && activityStatus !== activityPrefix + "ativos") return "Verifique a pausa automática";
    if (prefs.mode === "free") return "";
    if (prefs.mode === "protected") {
      if (!windows) return "Protegido indisponível neste sistema";
      if (!prefs.apps.length) return "Escolha um aplicativo do Protegido";
    }
    return prefs.masks.length || prefs.allowUnmasked ? "" : "Configure as máscaras de captura";
  }
  const mode = () => blocked() ? null : prefs.mode;
  const enabled = key => channelAllowed(mode(), key);
  const status = () => blocked() || (["local/desktop", "local/chrome", "remote/desktop", "remote/chrome"].some(control.allowed)
    ? "Acesso liberado" : control.paired("local") ? "Pausado" : "Aguardando pareamento");
  const report = () => diagnose({ root, resources, control, registered, electron, mode: prefs.mode, activityStatus }) +
    (blocked() ? "\n" + blocked() : "");
  const stop = () => control.stop();
  function cancelVoice() {
    listening?.abort();
    listening = undefined;
  }
  const hooks = {
    mode,
    stopped() {
      generation++;
      cancelVoice();
      feedback.reset();
    },
    authorize(msg, key, session) {
      return guard.authorize(msg, { apps: prefs.apps, dialog, session });
    },
    activity(msg, key) {
      if (!key.endsWith("/desktop") || isObservation(msg) || msg.params.name === "get_window_state") return;
      // The person keeps using the mouse and keyboard during background work.
      // Double Esc and the global shortcut still stop it.
      if (!isBackground(msg)) watcher?.noteAction();
      if (prefs.indicator) feedback.show(msg);
    },
    filter(response, msg, key, session) {
      const regions = prefs.masks.map(id => masks[id].region);
      const capture = isCapture(msg) || msg.params.name === "get_window_state";
      const content = response?.result?.content;
      const hasImage = Array.isArray(content) && content.some(item => item?.type === "image");
      const strict = prefs.mode !== "free" || (prefs.incremental && (capture || hasImage));
      let clean = redact(response, { nativeImage, regions, strict, capture,
        allowUnmasked: prefs.mode === "free" || prefs.allowUnmasked });
      if (prefs.mode === "protected") clean = guard.record(clean, msg, session);
      return prefs.incremental && (strict || regions.length) ? feedback.delta(clean, session) : clean;
    },
  };

  function watch() {
    watcher?.close();
    watcher = undefined;
    activityStatus = activityPrefix + (windows ? "desativados" : "indisponíveis neste sistema");
    if (prefs.activity && windows) watcher = startActivity({
      pause: stop, status(value) {
        activityStatus = value;
        if (value.includes("indisponíveis")) stop();
        changed();
      },
    });
  }
  function save(patch) {
    stop();
    const next = { ...prefs, ...patch };
    try {
      savePreferences(root, next);
      const restart = prefs.activity !== next.activity;
      prefs = next;
      if (restart) watch();
    } catch {
      prefs = { ...prefs, mode: null, activity: false, allowUnmasked: false };
      watch();
      dialog.showErrorBox("pata-desktop", "Acesso bloqueado. Confira a pasta .pata e salve novamente as preferências antes de reiniciar.");
    }
    changed();
  }
  async function confirm(message, detail, patch) {
    const before = generation;
    const { response } = await dialog.showMessageBox({
      type: "warning", title: "pata-desktop", message, detail,
      buttons: ["Cancelar", "Confirmar"], defaultId: 0, cancelId: 0,
    });
    if (response === 1 && generation === before) save(patch);
    else changed();
  }
  async function pickApp() {
    const before = generation;
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: "Autorizar executável no Protegido", properties: ["openFile", "dontAddToRecent"],
      filters: [{ name: "Aplicativo Windows", extensions: ["exe"] }],
    });
    if (canceled || generation !== before) return;
    const file = filePaths[0];
    if (!guard.validApp(file)) return dialog.showErrorBox("pata-desktop", "Escolha um executável .exe em um caminho local absoluto.");
    if (!prefs.apps.includes(file)) save({ apps: [...prefs.apps, file] });
  }
  function toggleMask(id) {
    const selected = prefs.masks.includes(id);
    const patch = { masks: selected ? prefs.masks.filter(key => key !== id) : [...prefs.masks, id], allowUnmasked: false };
    if (!patch.masks.length && prefs.mode === "free")
      return confirm("Remover a última máscara?", "No modo Livre, o desktop poderá enviar imagens e textos integrais.", patch);
    save(patch);
  }
  async function execute(phrase) {
    const before = generation;
    const detail = await runCommand(phrase, { stop, diagnose: report, mode, dialog,
      allowed: () => generation === before && control.allowed("local/desktop"),
      status: () => modeName() + " · " + status() + "\nDesktop local · " + (control.allowed("local/desktop") ? "liberado" : "pausado"),
    });
    if (generation === before || phrase === "Parar tudo")
      await dialog.showMessageBox({ title: "pata-desktop", message: phrase, detail });
  }
  async function voice() {
    if (listening) { cancelVoice(); changed(); return; }
    const attempt = listening = new AbortController();
    changed();
    let phrase;
    try {
      phrase = await listen({ signal: attempt.signal, phrases });
    } catch (error) {
      if (attempt === listening && !attempt.signal.aborted && error.name !== "AbortError")
        dialog.showErrorBox("Voz local", error.message);
    } finally {
      if (attempt === listening) { listening = undefined; changed(); }
    }
    if (!attempt.signal.aborted && phrases.includes(phrase)) await execute(phrase);
  }

  function items() {
    const configured = !!prefs.mode;
    const toggle = (key, label, enabled = configured) => ({
      label, enabled, type: "checkbox", checked: prefs[key], click: () => save({ [key]: !prefs[key] }),
    });
    return [
      { label: "Modo · " + modeName(), submenu: [
        ...(!configured ? [{ label: "Bloqueado", type: "radio", checked: true, enabled: false }] : []),
        ...Object.entries(names).map(([id, label]) => ({
          label: id === "protected" && !windows ? label + " · só Windows" : label,
          type: "radio", checked: prefs.mode === id, enabled: id !== "protected" || windows,
          click: () => id === prefs.mode ? changed() : confirm("Ativar modo " + label + "?", descriptions[id] +
            (id === "free" && autoLocal ? " Ao abrir o aplicativo, o cliente local pareado terá acesso automático." : "") +
            "\nA mudança pausa todas as conexões.", { mode: id, allowUnmasked: false }),
        })),
      ] },
      { label: "Aplicativos do Protegido" + (windows ? "" : " · só Windows"), enabled: windows && configured, submenu: [
        { label: "Adicionar executável…", click: pickApp },
        ...prefs.apps.map(file => ({ label: "Remover · " + file.replaceAll("&", "&&"),
          click: () => save({ apps: prefs.apps.filter(app => app !== file) }) })),
      ] },
      { label: "Máscaras de captura", enabled: configured, submenu: [
        info("Áreas fixas da imagem do desktop"), info("Não acompanham janelas ou senhas"),
        ...Object.entries(masks).map(([id, mask]) => ({ label: mask.label, type: "checkbox",
          checked: prefs.masks.includes(id), click: () => toggleMask(id) })),
        separator,
        prefs.mode === "free" ? info("Sem máscara, o modo Livre envia a imagem inteira") :
          { label: "Permitir capturas sem máscara", type: "checkbox", enabled: !prefs.masks.length,
            checked: prefs.allowUnmasked, click: () => prefs.allowUnmasked ? save({ allowUnmasked: false }) :
              confirm("Compartilhar imagens sem máscara?", "A tela pode incluir senhas, mensagens e outras janelas. A permissão fica salva até desmarcar, mudar de modo ou adicionar uma máscara.", { allowUnmasked: true }) },
      ] },
      toggle("indicator", "Indicador de ações"),
      toggle("incremental", "Capturas incrementais"),
      toggle("activity", activityStatus, configured && (windows || prefs.activity)),
      separator,
      { label: "Comandos locais", submenu: phrases.map(phrase => ({ label: phrase,
        enabled: phrase !== "Abrir calculadora" || (mode() === "free" && control.allowed("local/desktop")),
        click: () => execute(phrase) })) },
      { label: !windows ? "Voz local · só Windows" : listening ? "Ouvindo… · Cancelar escuta" : "Ouvir um comando · microfone local",
        enabled: windows, click: voice },
      { label: "Diagnóstico local", click: () => execute("Diagnóstico") },
    ];
  }
  return { hooks, continuous, enabled, status, items, modeName, listening: () => !!listening,
    init(broker, shortcut) { control = broker; registered = shortcut; watch(); },
    close() { watcher?.close(); cancelVoice(); feedback.close(); },
  };
}
module.exports = { createControls };
