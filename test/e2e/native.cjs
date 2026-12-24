// Operates real Windows applications through the packaged tray and its relay.
// "Without interfering" means that the focused window, the real pointer and the
// clipboard are the same before and after each background action.
const { spawn } = require("node:child_process");
const { existsSync, readFileSync, rmSync, mkdirSync, mkdtempSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const { join, resolve } = require("node:path");
const { createInterface } = require("node:readline");
const { open, delay, assert } = require("./session.cjs");

const report = [];
const failedChecks = [];
let failures = 0;
async function check(name, run, { optional = false } = {}) {
  const started = Date.now();
  let line;
  try { line = "OK · " + name + " · " + ((await run()) ?? ""); }
  catch (error) {
    if (!optional) { failures++; failedChecks.push(name + " (" + String(error.message).split(/\r?\n/)[0].slice(0, 75) + ")"); }
    line = (optional ? "LIMITE · " : "FALHA · ") + name + " · " + String(error.message).replace(/\s+/g, " ").slice(0, 500);
  }
  line += " (" + ((Date.now() - started) / 1000).toFixed(1) + "s)";
  report.push(line);
  console.log(line);
}
async function until(read, seconds = 8) {
  for (let i = 0; i < seconds * 10; i++) {
    const value = await read();
    if (value) return value;
    await delay(100);
  }
}
const powershell = (script, ...args) => spawn("powershell.exe",
  ["-NoLogo", "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", resolve("test/e2e/windows", script), ...args],
  { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
const processes = [];

function observer() {
  const child = powershell("state.ps1");
  processes.push(child);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return async (command = "read") => {
    child.stdin.write(command + "\n");
    const { value } = await lines.next();
    assert.ok(value, "O observador do Windows parou");
    return JSON.parse(value);
  };
}
async function form(title, x, y) {
  const log = join(tmpdir(), "pata-" + title.replace(/\W/g, "") + ".log");
  rmSync(log, { force: true });
  processes.push(powershell("target.ps1", "-Log", log, "-Title", title, "-X", String(x), "-Y", String(y)));
  const read = () => existsSync(log) ? readFileSync(log, "utf8").trim().split(/\r?\n/) : [];
  const line = await until(() => read().find(item => item.startsWith("janela=")), 40);
  assert.ok(line, title + " não abriu");
  return { id: Number(line.slice(7)), events: read, has: text => until(() => read().some(item => item.startsWith(text))) };
}

async function main() {
  const session = await open({ auto: true });
  const { call } = session;
  const state = observer();
  async function cover(id) {
    // Startup windows on hosted machines can briefly take focus back.
    const ready = await until(async () => {
      // The Windows 11 ARM runner sometimes starts with Search open.
      if (await state("owner") === "SearchHost") await state("dismissSearch");
      await state("front " + id);
      await delay(300);
      return (await state()).focus === id;
    }, 4);
    if (!ready) throw Error("Foco indisponível em " + report.length + " · " + await state("owner") + " · " + JSON.stringify(await state()));
  }
  const fail = shot => { if (shot.code) throw Error(shot.text); return shot; };
  const control = (shot, pattern) => {
    const match = shot.text.split("\n").map(line => /\[(\d+)\]\s+(.*)/.exec(line)).find(item => item && pattern.test(item[2]));
    if (!match) throw Error("Controle ausente: " + pattern + " em " + shot.text.slice(0, 1500));
    return Number(match[1]);
  };
  // Runs one background action and proves that the person kept everything.
  async function quietly(action) {
    const before = await state();
    const result = fail(await action());
    assert.deepEqual(await state(), before, "A ação interferiu no foco, no mouse ou na área de transferência");
    return result;
  }
  try {
    const target = await form("Pata Alvo", 60, 60), person = await form("Pessoa", 40, 40);
    await cover(person.id);
    await state("point 700 600");
    const start = await state();
    let shot;

    await check("a janela da pessoa cobre o alvo e tem o foco", async () => assert.equal(start.focus, person.id));
    await check("lista monitores e janelas", async () => {
      const displays = fail(await call("list_displays")), windows = fail(await call("list_windows"));
      assert.match(windows.text, new RegExp("\\[" + target.id + "\\].*Pata Alvo"));
      assert.match(windows.text, /Pessoa.*na frente/);
      return displays.text.replaceAll("\n", " | ");
    });
    await check("captura uma janela coberta com os controles", async () => {
      // The form can paint before its accessibility provider is ready.
      const ready = await until(async () => {
        shot = await quietly(() => call("screenshot", { window: target.id }));
        return /Contar/.test(shot.text) && /Nome/.test(shot.text);
      }, 1);
      assert.ok(ready, "Controles da janela indisponíveis · " + shot.text.slice(0, 300));
      assert.ok(shot.image?.data.length > 2000);
      control(shot, /Contar/);
      return shot.text.split("\n")[0];
    });
    const background = [
      ["clica em um controle", () => call("click", { view: shot.view, element: control(shot, /Contar/) }), "clique=1"],
      ["digita em um campo", () => call("type_text", { view: shot.view, element: control(shot, /Nome/), text: "Olá, mundo" }), "nome=Olá, mundo"],
      ["troca o valor de um campo", () => call("set_value", { view: shot.view, element: control(shot, /Nome/), value: "Ada" }), "nome=Ada"],
      ["rola uma lista", () => call("scroll", { view: shot.view, element: control(shot, /Lista/), direction: "down", amount: 5 }), "topo="],
      ["clica em um ponto coberto", () => call("click", { view: shot.view, x: 380, y: 250 }), "baixo="],
      ["pressiona Enter em um campo", () => call("press_keys", { view: shot.view, element: control(shot, /Nome/), keys: ["enter"] }), "enter"],
      ["arrasta", () => call("drag", { view: shot.view, from_x: 330, from_y: 200, to_x: 420, to_y: 300 }), "cima="],
    ];
    for (const [name, action, event] of background) await check("segundo plano · " + name, async () => {
      const count = target.events().length;
      try { shot = await quietly(action); }
      catch (error) {
        shot = fail(await call("screenshot", { window: target.id }));
        throw error;
      }
      assert.ok(await until(() => target.events().slice(count).some(item => item.startsWith(event))), "Sem efeito no aplicativo");
      return target.events().slice(count).slice(0, 3).join(", ");
    });
    await check("menu, atalho e tecla sem alvo avisam que exigem primeiro plano", async () => {
      const count = target.events().length;
      for (const [name, args] of [["menu", { path: ["Arquivo", "Registrar"] }], ["press_keys", { keys: ["ctrl", "a"] }]])
        assert.equal((await call(name, { view: shot.view, ...args })).code, "FOREGROUND_REQUIRED", name);
      assert.deepEqual(await state(), start);
      assert.deepEqual(target.events().slice(count), []);
    });

    await check("primeiro plano exige pedido explícito e move o mouse real", async () => {
      const screen = fail(await call("screenshot", { display: 1 }));
      const refused = await call("click", { view: screen.view, x: 10, y: 10 });
      assert.equal(refused.code, "FOREGROUND_REQUIRED");
      fail(await call("focus_window", { window: target.id }));
      assert.equal((await state()).focus, target.id);
      const now = fail(await call("screenshot", { display: 1 }));
      const [, width, height] = /imagem de (\d+)×(\d+)/.exec(now.text).map(Number);
      const count = target.events().length;
      const native = /monitor 1 · (\d+)×(\d+)/.exec((await call("list_displays")).text).slice(1).map(Number);
      const point = { x: 440, y: 330 }; // Inside the blue area of the target.
      fail(await call("click", { view: now.view, x: Math.round(point.x * width / native[0]), y: Math.round(point.y * height / native[1]), foreground: true }));
      assert.ok(await until(() => target.events().slice(count).some(item => item.startsWith("baixo="))), "O clique não chegou");
      const pointer = await state();
      assert.ok(Math.abs(pointer.x - point.x) <= 2 && Math.abs(pointer.y - point.y) <= 2, "Mouse em " + pointer.x + "," + pointer.y);
      return target.events().slice(count).join(", ");
    });
    await check("primeiro plano · teclado, menu e arraste", async () => {
      shot = fail(await call("screenshot", { window: target.id }));
      const count = target.events().length;
      shot = fail(await call("click", { view: shot.view, element: control(shot, /Nome/), foreground: true }));
      shot = fail(await call("press_keys", { view: shot.view, keys: ["home"], foreground: true }));
      shot = fail(await call("press_keys", { view: shot.view, keys: ["shift", "end"], foreground: true }));
      shot = fail(await call("type_text", { view: shot.view, text: "primeiro plano", foreground: true }));
      assert.ok(await until(() => target.events().slice(count).includes("nome=primeiro plano")), target.events().slice(count).join(", "));
      shot = fail(await call("menu", { view: shot.view, path: ["Arquivo", "Registrar"], foreground: true }));
      assert.ok(await until(() => target.events().slice(count).includes("menu")), "Menu sem efeito");
      shot = fail(await call("drag", { view: shot.view, from_x: 330, from_y: 200, to_x: 420, to_y: 300, foreground: true }));
      const down = await until(() => target.events().slice(count).find(item => item.startsWith("baixo=")));
      const up = await until(() => target.events().slice(count).find(item => item.startsWith("cima=")));
      assert.ok(down && up && down.slice(6) !== up.slice(5), down + " " + up);
      return down + " → " + up;
    });
    await check("janela minimizada é informada", async () => {
      await state("minimize " + target.id);
      assert.equal((await call("screenshot", { window: target.id })).code, "WINDOW_MINIMIZED");
    });
    await cover(person.id);

    await check("Bloco de Notas em segundo plano", async () => {
      let note = await quietly(() => call("open_app", { name: "Notepad" }));
      const text = "pata " + Date.now();
      note = await quietly(() => call("type_text", { view: note.view, element: control(note, /^(Edit|Document)/), text }));
      const seen = fail(await call("screenshot", { window: Number(/janela (\d+)/.exec(note.text)[1]) }));
      assert.ok(seen.text.includes(text), "Texto não apareceu: " + seen.text.slice(0, 600));
      return seen.text.split("\n")[1];
    });
    await check("Explorador de Arquivos em segundo plano", async () => {
      const root = mkdtempSync(join(tmpdir(), "PataExplorer-"));
      const name = "PataDestino";
      mkdirSync(join(root, name));
      spawn("explorer.exe", [root], { stdio: "ignore" });
      const findWindow = async title => (await call("list_windows")).text.split("\n")
        .find(line => line.includes(title) && /explorer/i.test(line));
      const first = await until(() => findWindow(root.split("\\").pop()), 20);
      assert.ok(first, "Explorador não abriu a pasta de teste");
      const id = Number(/\[(\d+)\]/.exec(first)[1]);
      await cover(person.id);
      // Explorer loads the contents independently from the title bar.
      let folder;
      const item = /^(ListItem|DataItem).*PataDestino/;
      const loaded = await until(async () => {
        folder = await quietly(() => call("screenshot", { window: id, wait_ms: 500 }));
        return /\[\d+\]\s+(ListItem|DataItem).*PataDestino/.test(folder.text);
      }, 2);
      assert.ok(loaded, "Conteúdo ausente · " + (folder.text.split("\n").find(line => line.includes(name)) ?? folder.text.split("\n")[1]));
      const element = control(folder, item);
      await quietly(() => call("click", { view: folder.view, element, count: 2 }));
      const last = await until(() => findWindow(name));
      assert.ok(last, "O Explorador não entrou na subpasta");
      assert.equal((await state()).focus, person.id);
      return first + " → " + last;
    });
    await check("terminal", async () => {
      const file = join(tmpdir(), "pata-terminal.txt");
      rmSync(file, { force: true });
      const names = ["cmd", "Terminal"];
      let note = "";
      for (const name of names) {
        let shell = fail(await call("open_app", { name })), mode = "segundo plano";
        const id = Number(/janela (\d+)/.exec(shell.text)?.[1]);
        await delay(2500);
        shell = fail(await call("screenshot", { window: id }));
        const send = async (tool, args) => {
          let sent = await call(tool, { view: shell.view, ...args });
          if (sent.code === "FOREGROUND_REQUIRED") {
            mode = "primeiro plano, após aviso claro";
            sent = await call(tool, { view: shell.view, ...args, foreground: true });
          }
          return sent;
        };
        const typed = await send("type_text", { text: 'cmd /c "echo pata> ' + file + '"' });
        if (typed.code === "TEXT_NOT_SUPPORTED") { note = "console clássico recusado com aviso claro; "; continue; }
        shell = fail(typed);
        fail(await send("press_keys", { keys: ["enter"] }));
        assert.ok(await until(() => existsSync(file)), name + " não executou o comando: " + shell.text.slice(0, 600));
        return note + name + " · " + mode;
      }
      throw Error(note + "nenhum terminal aceitou texto");
    });
    await cover(person.id);
    await check("Calculadora", async () => {
      let calc = await quietly(() => call("open_app", { name: "Calculator" }));
      const id = Number(/janela (\d+)/.exec(calc.text)[1]);
      for (const key of [/(Six|"6")/, /(Multiply by|Multiply|"\*")/, /(Seven|"7")/, /(Equals|"=")/]) {
        if (!key.test(calc.text)) calc = fail(await call("screenshot", { window: id }));
        calc = await quietly(() => call("click", { view: calc.view, element: control(calc, key) }));
      }
      assert.match(calc.text, /\b42\b/);
      return "6 × 7 = 42";
    });

    const visits = [];
    const page = `<!doctype html><title>Pata Teste</title><label>Nome <input id=n></label><button onclick="fetch('/clique?n='+encodeURIComponent(n.value));document.title='Clicado'">Enviar</button>
      <div style="height:3000px"></div>`;
    const server = createServer((request, response) => { visits.push(request.url); response.end(page); }).listen(0, "127.0.0.1");
    await new Promise(done => server.once("listening", done));
    await check("navegador sem extensão", async () => {
      let tab = await quietly(() => call("open_app", { url: "http://127.0.0.1:" + server.address().port + "/" }));
      const opened = tab.text.split("\n")[0];
      const line = await until(async () => (await call("list_windows")).text.split("\n").find(item => item.includes("Pata Teste")), 40);
      assert.ok(line, "Página não abriu: " + tab.text.slice(0, 300));
      const id = Number(/\[(\d+)\]/.exec(line)[1]);
      tab = fail(await call("screenshot", { window: id, wait_ms: 1500 }));
      let mode = "segundo plano";
      const step = async (name, args) => {
        let next = await call(name, { view: tab.view, ...args });
        if (next.code === "FOREGROUND_REQUIRED") {
          mode = "com primeiro plano, após aviso claro";
          next = await call(name, { view: tab.view, ...args, foreground: true });
        }
        tab = fail(next);
      };
      const find = pattern => until(async () => {
        tab = fail(await call("screenshot", { window: id }));
        try { return control(tab, pattern); } catch { return 0; }
      }, 10).then(found => {
        assert.ok(found, "Página sem o controle " + pattern + ": " + tab.text.slice(tab.text.indexOf("Document"), tab.text.indexOf("Document") + 700));
        return found;
      });
      const typed = await call("type_text", { element: await find(/^Edit.*Nome/), view: tab.view, text: "x" });
      assert.equal(typed.code, "FOREGROUND_REQUIRED", typed.text.slice(0, 300));
      await step("set_value", { element: await find(/^Edit.*Nome/), value: "Ada" });
      await step("click", { element: await find(/Button.*Enviar/) });
      assert.ok(await until(() => visits.includes("/clique?n=Ada")), "Pedidos: " + visits.join(" ") + " · " + tab.text.slice(0, 500));
      return mode + " · " + line.slice(0, 80) + " · " + opened;
    });
    server.close();

    await check("encerrar a conexão encerra o motor", async () => {
      await session.close();
      const list = await new Promise(done => {
        const child = spawn("tasklist.exe", ["/FI", "IMAGENAME eq cua-driver.exe", "/NH"]);
        let text = "";
        child.stdout.on("data", part => { text += part; });
        child.on("close", () => done(text));
      });
      assert.doesNotMatch(list, /cua-driver\.exe/);
    });
  } finally {
    await session.close().catch(() => {});
    for (const child of processes) child.kill();
  }
}
main().catch(error => {
  failures++;
  failedChecks.push(String(error.message).replace(/\s+/g, " ").slice(0, 160));
  report.push("FALHA · " + error.stack);
  console.log(error);
}).then(() => {
  // Annotations stay readable next to the run. Keep each one under the limit.
  for (let i = 0; i < report.length; i += 7)
    console.log("::" + (failures ? "error" : "notice") + " title=Controle nativo · " + process.arch + " · " + (i / 7 + 1) + "::" +
      report.slice(i, i + 7).join("\n").replaceAll("%", "%25").replaceAll("\r", "").replaceAll("\n", "%0A"));
  if (process.env.GITHUB_OUTPUT && failedChecks.length)
    require("node:fs").appendFileSync(process.env.GITHUB_OUTPUT, "failed=" + failedChecks.join(", ") + "\n");
  process.exit(failures ? 1 : 0);
});
