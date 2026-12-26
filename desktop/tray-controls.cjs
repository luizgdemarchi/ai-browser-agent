const guard = require("./guard.cjs");
const { channelAllowed } = require("./modes.cjs");
const { redact } = require("./privacy.cjs");
const { createFeedback } = require("./feedback.cjs");
const { diagnose } = require("./diagnostics.cjs");
const { masks, readPreferences, savePreferences } = require("./tray-preferences.cjs");
const { phrases, runCommand, livePhrases, runLiveCommand } = require("./commands.cjs");

const names = { free: "Livre", protected: "Protegido", assistant: "Assistente" };
const descriptions = {
  free: "Permite controlar todos os aplicativos, inclusive o navegador, e habilitar SSH. Sem máscaras, as capturas são integrais.",
  protected: "Só clientes locais. Escolha os executáveis autorizados. Cada captura de janela ou ação exige confirmação.",
  assistant: "Só clientes locais e só observação. O cliente não pode enviar cliques ou digitar.",
};
const separator = { type: "separator" };
const info = label => ({ label, enabled: false });

function createControls({ root, resources, electron, changed, autoLocal }, {
  platform = process.platform, feedback = createFeedback(electron),
  openPanel = require("./live-panel.cjs").openPanel, streamVoice = require("./voice.cjs").streamVoice,
  listen = require("./voice.cjs").listen, startActivity = require("./activity.cjs").startActivity,
} = {}) {
  const { dialog, nativeImage } = electron;
  const windows = platform === "win32";
  let prefs = readPreferences(root);
  let control, registered, watcher, listening, generation = 0;
  let activityStatus, live, chat, speak = false;
  const canChat = () => windows && mode() === "free" && control.allowed("local/desktop");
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
  const status = () => blocked() || (["local/desktop", "remote/desktop"].some(control.allowed)
    ? "Acesso liberado" : control.paired("local") ? "Pausado" : "Aguardando pareamento");
  const report = () => diagnose({ root, resources, control, registered, electron, mode: prefs.mode, activityStatus }) +
    (blocked() ? "\n" + blocked() : "");
  const stop = () => control.stop();
  function cancelVoice() {
    live = chat = undefined;
    listening?.abort();
    listening = undefined;
  }
  const hooks = {
    mode,
    voiceTurn(args, identity, request) {
      return chat?.exchange(args, identity, request) ??
        { error: "VOICE_OFF", notes: ["Conversa desligada. Pare de chamar voice_turn."] };
    },
    disconnected(identity) { chat?.disconnect(identity); },
    stopped() {
      generation++;
      cancelVoice();
      feedback.reset();
    },
    authorize(call, key, session) {
      return guard.authorize(call, { apps: prefs.apps, dialog, session });
    },
    // Called with { name, background, point } right before each input.
    activity(action) {
      // The person keeps using the mouse and keyboard during background work.
      // Double Esc and the global shortcut still stop it.
      if (!action.background) watcher?.noteAction();
      if (prefs.indicator) feedback.show(action);
    },
    filter(reply, call, key, session) {
      const regions = prefs.masks.map(id => masks[id].region);
      let clean = redact(reply, { nativeImage, regions, strict: prefs.mode !== "free",
        allowUnmasked: prefs.mode === "free" || prefs.allowUnmasked });
      if (prefs.mode === "protected") clean = guard.record(clean, call, session);
      return clean && prefs.incremental ? feedback.delta(clean, session) : clean;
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
      return confirm("Remover a última máscara?", "No modo Livre, o cliente poderá receber imagens e textos integrais.", patch);
    save(patch);
  }
  function commandHooks(before) {
    return { stop, diagnose: report, mode, dialog,
      allowed: () => generation === before && control.allowed("local/desktop"),
      status: () => modeName() + " · " + status() + "\nControle local · " + (control.allowed("local/desktop") ? "liberado" : "pausado"),
    };
  }
  async function execute(phrase) {
    const before = generation;
    const detail = await runCommand(phrase, commandHooks(before));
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

  function endLive() {
    const pause = !!chat;
    cancelVoice();
    if (pause) control.stop("local/desktop");
    changed();
  }
  async function toggleLive(useAgent = false) {
    if (live) return endLive();
    if (useAgent && !canChat()) return;
    if (!windows || listening) return;
    const session = live = listening = new AbortController();
    const { signal } = session;
    const cancel = () => {
      if (session === live) endLive();
    };
    changed();
    try {
      const access = () => {
        if (!control.allowed("local/desktop")) return "Controle local pausado.";
        if (mode() === "assistant") return "Acesso local somente para observar a tela.";
        if (mode() === "protected") return "Controle local com confirmação por ação.";
        return "Tela, mouse e teclado liberados." + (useAgent ? "" : " Aplicativos abrem sem confirmação.");
      };
      const panel = await openPanel(electron, useAgent ? [] : livePhrases, cancel, stop, resources, access);
      if (signal.aborted) return panel.close();
      signal.addEventListener("abort", panel.close, { once: true });
      let question = "Como posso ajudar?";
      let answer = "Diga um comando de voz.";
      if (useAgent) {
        await new Promise(connected => {
          const timer = setTimeout(cancel, 120000);
          const ready = () => { clearTimeout(timer); connected(); };
          chat = require("./voice-chat.cjs").createChat({ signal, cancel, connected: ready, allowed: canChat });
          signal.addEventListener("abort", ready, { once: true });
          panel.update("Aguardando agente", "Envie esta frase no chat do agente",
            "Inicie a conversa por voz do Pata com o código " + chat.code + " usando voice_turn.");
        });
        if (signal.aborted) return;
        question = "Agente conectado";
        answer = "Diga o que você quer fazer.";
      }
      await streamVoice({ signal, phrases: livePhrases, dictation: useAgent,
        onSilent() { speak = false; changed(); answer += "\nVoz do Windows indisponível."; },
        onReady() {
          if (!signal.aborted) panel.update("Ouvindo", question, answer);
        },
        async onCommand(phrase) {
          if (signal.aborted) return;
          const command = phrase?.toLowerCase().replace(/[.?!]+$/, "");
          if (command === "encerrar voz") return cancel();
          if (command === "parar tudo") return stop();
          if (useAgent && phrase) {
            question = phrase;
            panel.update("Agente trabalhando…", question, "Aguardando resposta. Para interromper, feche o painel.");
            answer = await chat.ask(phrase);
            if (signal.aborted) return;
            panel.update("Resposta", question, answer, true);
            if (speak) return answer;
            return;
          }
          if (!livePhrases.includes(phrase)) {
            question = "Não entendi";
            answer = useAgent ? "Pode repetir o pedido?" : "Repita um comando de voz.";
            return;
          }
          panel.update("Executando…", phrase, "Aguarde um instante.");
          question = phrase;
          answer = await runLiveCommand(phrase, commandHooks(generation));
        },
      });
    } catch (error) {
      if (!signal.aborted) {
        cancel();
        dialog.showErrorBox("Voz ao vivo", error.message);
      }
    } finally { cancel(); }
  }

  function items() {
    const configured = !!prefs.mode;
    const toggle = (key, label, enabled = configured) => ({
      label, enabled, type: "checkbox", checked: prefs[key], click: () => save({ [key]: !prefs[key] }),
    });
    return [
      ...(windows ? [{ label: live ? "Encerrar voz ao vivo" : "Voz ao vivo · comandos locais",
        enabled: !listening || !!live, click: () => toggleLive() },
        { label: canChat() ? "Conversa com IA · enviar transcrições" : "Conversa com IA · exige Livre e controle local",
          enabled: canChat() && !listening, click: () => toggleLive(true) },
        { label: "Ler respostas da IA em voz alta", type: "checkbox", checked: speak,
          click: () => { speak = !speak; changed(); } }] : []),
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
        info("Áreas fixas de cada imagem enviada"), info("Não acompanham janelas ou senhas"),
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
      { label: !windows ? "Voz local · só Windows" : listening && !live ? "Ouvindo… · Cancelar escuta" : "Ouvir um comando · microfone local",
        enabled: windows && !live, click: voice },
      { label: "Diagnóstico local", click: () => execute("Diagnóstico") },
    ];
  }
  return { hooks, continuous, enabled, status, items, modeName, listening: () => !!listening,
    init(broker, shortcut) { control = broker; registered = shortcut; watch(); },
    close() { watcher?.close(); cancelVoice(); feedback.close(); },
  };
}
module.exports = { createControls };
