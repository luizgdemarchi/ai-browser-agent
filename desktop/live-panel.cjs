const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Pata · Voz ao vivo</title>
<style>
body{margin:18px;background:#121920;color:#f4f7fa;font:14px/1.45 system-ui}
header{display:flex;align-items:center;justify-content:space-between;color:#91e8cd;font-weight:600}
small{color:#b3c2cd;font-size:12px}
details{margin:10px 0;color:#b3c2cd}summary{cursor:pointer}article{white-space:pre-wrap;margin:8px 0}main{max-height:120px;overflow:auto}section{background:#202c37;border-radius:14px;padding:14px;margin:14px 0;max-height:145px;overflow:auto}
strong{color:#ffc675}p{white-space:pre-wrap;margin:5px 0 0;font-size:16px}
footer{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0 12px}
span{padding:3px 8px;border:1px solid #42505d;border-radius:12px;font-size:12px}
</style>
<header><div id="state">Preparando microfone…</div><small>LOCAL · PT-BR</small></header>
<section><strong id="question">Voz ao vivo</strong><p id="answer">Aguarde o sinal para falar.</p></section>
<details hidden><summary>Últimas respostas</summary><main></main></details>
<small id="hint">Aplicativos abrem sem confirmação no modo Livre autorizado</small><footer></footer>
<small id="exit">Feche a janela ou diga “Encerrar voz” para desligar.</small></html>`;

async function openPanel({ BrowserWindow, screen }, phrases, cancel) {
  const { x, y, width, height } = screen.getPrimaryDisplay().workArea;
  const win = new BrowserWindow({
    width: 414, height: Math.min(440, height), x: x + Math.max(0, width - 434), y: y + Math.max(0, height - 460),
    show: false, alwaysOnTop: true, minimizable: false, maximizable: false, backgroundColor: "#121920",
    autoHideMenuBar: true, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true },
  });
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
      document.getElementById("hint").textContent = "A transcrição vai para o agente pareado. O microfone aguarda a resposta antes de voltar a ouvir.";
      document.getElementById("exit").textContent = "Fechar a janela também pausa o controle local.";
    }
    for (const phrase of phrases) {
      const tag = document.createElement("span");
      tag.textContent = phrase;
      document.querySelector("footer").append(tag);
    }`);
    win.showInactive();
    return { close, update(state, question, answer, remember = false) {
      if (win.isDestroyed()) return;
      win.webContents.executeJavaScript(`Object.entries(${JSON.stringify({ state, question, answer })}).forEach(([id,text])=>{
        const el = document.getElementById(id);
        el.textContent = text;
        el.parentElement.scrollTop = 0;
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
