const { readFileSync } = require("node:fs");
const { join } = require("node:path");

function panelHtml(resources, dark) {
  const read = path => readFileSync(join(resources, "marca", path));
  const icon = name => read("logo/" + name + ".svg").toString().replace("<svg ", '<svg aria-hidden="true" ');
  return `<!doctype html><html lang="pt-BR" data-tema="${dark ? "escuro" : "claro"}"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; font-src data:; style-src 'unsafe-inline'">
<title>Pata · Voz ao vivo</title>
<style>
${read("tokens.css")}
@font-face{font-family:Barlow;src:url(data:font/woff2;base64,${read("fontes/BarlowCondensed-Bold.woff2").toString("base64")});font-weight:700}
body{margin:0;background:var(--cor-fundo);color:var(--cor-texto);font:var(--tipo-tamanho-2)/1.45 var(--tipo-familia-texto);height:100vh;display:flex;flex-direction:column;overflow-wrap:anywhere}
header,h1,button{display:flex;align-items:center;gap:var(--espaco-2)}
header{padding:var(--espaco-3) var(--espaco-4);border-bottom:1px solid var(--cor-borda)}
header small{margin-left:auto}
svg{width:var(--espaco-5);vertical-align:middle;flex:none}
header svg{width:var(--espaco-6)}
small,summary,#question{color:var(--cor-texto-suave)}
h1{font:700 var(--espaco-6)/1.15 var(--tipo-familia-titulo);margin:var(--espaco-3) var(--espaco-4)}
.content{overflow:auto;flex:1;padding:0 var(--espaco-4)}
section{background:var(--cor-superficie-1);padding:var(--espaco-3);border-radius:var(--raio-g);margin-bottom:var(--espaco-2)}
p,article{white-space:pre-wrap;margin:var(--espaco-1) 0;font-size:var(--tipo-tamanho-3)}
article{padding-block:var(--espaco-2);border-top:1px solid var(--cor-borda)}
small{display:block;margin-block:var(--espaco-1)}
#examples{margin-top:var(--espaco-2)}
summary,button{min-height:44px;cursor:pointer}
summary{line-height:44px}
button{justify-content:center;background:var(--cor-acao);color:var(--cor-acao-texto);border:0;border-radius:var(--raio-m);font:inherit;font-weight:700;margin:var(--espaco-3) var(--espaco-4)}
button svg{width:var(--espaco-4)}
button:hover{background:var(--cor-texto);color:var(--cor-fundo)}
button:active{transform:scale(.99)}
:focus-visible{outline:3px solid var(--cor-foco);outline-offset:-3px}
@media(prefers-reduced-motion:reduce){button:active{transform:none}}
</style>
<header>${icon("app")} Pata · Voz ao vivo<small>LOCAL · PT-BR</small></header>
<h1 aria-live="polite"><span id="symbol">${icon("ouvir")}</span><span id="state">Preparando microfone…</span></h1>
<div class="content" tabindex="0" role="region" aria-label="Conversa">
<section><div id="question">Voz ao vivo</div><p id="answer" aria-live="polite">Aguarde o sinal para falar.</p></section>
<details hidden><summary>${icon("historico")} Últimas respostas</summary><main></main></details>
<small id="access"></small>
<small id="hint"></small>
<small id="exit">Feche a janela ou diga “Encerrar voz” para desligar.</small>
<div id="examples" hidden>Experimente dizer “Que horas são” ou “Estado do acesso”.
<details><summary>Todos os comandos de voz</summary><ul></ul></details></div></div>
<button type="button">${icon("parar")} Parar tudo</button>
<template id="mic">${icon("ouvir")}</template><template id="action">${icon("executar")}</template>
<template id="chat">${icon("conversa")}</template><template id="speech">${icon("falar")}</template></html>`;
}

async function openPanel({ BrowserWindow, screen, nativeTheme }, phrases, cancel, stop, resources, access) {
  const dark = nativeTheme.shouldUseDarkColors;
  const html = panelHtml(resources, dark);
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    width: Math.min(414, width), height: Math.min(540, height), x: x + Math.max(0, width - 434), y: y + Math.max(0, height - 560),
    show: false, alwaysOnTop: true, minimizable: false, maximizable: false, icon: join(resources, "icons", "icon-128.png"),
    autoHideMenuBar: true, webPreferences: { preload: join(__dirname, "panel-preload.cjs"), sandbox: true, nodeIntegration: false, contextIsolation: true },
  });
  win.webContents.ipc.on("pata:stop", stop);
  win.setMenu(null);
  win.setContentProtection(true);
  win.once("closed", cancel);
  win.on("hide", cancel);
  win.webContents.once("render-process-gone", cancel);
  const close = () => { if (!win.isDestroyed()) win.destroy(); };
  try {
    await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
    await win.webContents.executeJavaScript(`const phrases = ${JSON.stringify(phrases)};
    if (!phrases.length) {
      document.querySelector("header small").textContent = "AGENTE · PT-BR";
      document.getElementById("hint").textContent = "O agente recebe a transcrição. Durante a execução, a escuta fica pausada.";
      document.getElementById("exit").textContent = "Fechar a janela também pausa o controle local.";
    } else document.getElementById("examples").hidden = false;
    for (const phrase of phrases) {
      const tag = document.createElement("li");
      tag.textContent = phrase;
      document.querySelector("ul").append(tag);
    }`);
    win.showInactive();
    return { close, update(state, question, answer, remember = false) {
      if (win.isDestroyed()) return;
      win.webContents.executeJavaScript(`document.getElementById("access").textContent = ${JSON.stringify(access())};
      document.getElementById("symbol").replaceChildren(
        document.getElementById(${JSON.stringify(state === "Ouvindo" ? "mic" : state === "Resposta" ? "speech" :
          state === "Aguardando agente" ? "chat" : "action")}).content.cloneNode(true));
      Object.entries(${JSON.stringify({ state, question, answer })}).forEach(([id,text])=>{
        const el = document.getElementById(id);
        el.textContent = text;
        if (id === "question" && el.dataset.previous !== text) {
          el.dataset.previous = text;
          el.closest(".content").scrollTop = 0;
        }
      });
      if (${remember}) {
        const item = document.createElement("article");
        item.textContent = document.getElementById("question").textContent + "\\n" + document.getElementById("answer").textContent;
        const history = document.querySelector("main");
        history.prepend(item);
        if (history.children.length > 8) history.lastChild.remove();
        document.querySelector("details").hidden = false;
      }`).catch(cancel);
    } };
  } catch (error) { win.removeListener("closed", cancel); close(); throw error; }
}
module.exports = { openPanel };
