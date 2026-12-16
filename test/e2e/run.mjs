import { holdRead, prepare, waitUntil, workerOf } from "./profiles.mjs";
// End-to-end test: real Chrome (Chrome for Testing) + the built extension + real MCP servers
// over stdio. Uses port 18765 and a temporary AI_BROWSER_HOME so it never touches the
// user's real token or port.
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { createReadStream, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const EXT_DIR = join(ROOT, "dist/extension");
const SERVER = join(ROOT, "dist/server/index.js");
const FIXTURES = join(ROOT, "test/e2e/fixtures");
const TMP = mkdtempSync(join(ROOT, ".e2e-tmp-"));
const HOME = join(TMP, "home");
const WS_PORT = 18765;
const HTTP_PORT = 18080;
const BASE = `http://127.0.0.1:${HTTP_PORT}`;
const EXT_ID = readFileSync(join(ROOT, "src/shared/extension-id.ts"), "utf8").match(/"([a-p]{32})"/)[1];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failed = 0;

async function step(name, fn) {
  try {
    await fn();
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: ${error?.stack ?? error}`);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

function text(result) {
  return result.content?.find((c) => c.type === "text")?.text ?? "";
}

async function call(client, name, args = {}) {
  return client.callTool({ name, arguments: args }, undefined, { timeout: 60_000 });
}

async function ok(client, name, args = {}) {
  const result = await call(client, name, args);
  if (result.isError) throw new Error(`${name} failed: ${text(result)}`);
  return result;
}

async function json(client, name, args = {}) {
  return JSON.parse(text(await ok(client, name, args)));
}

/** Retries until the tool succeeds or the time runs out. Returns the elapsed ms. */
async function succeedsWithin(client, name, ms) {
  const start = Date.now();
  let last = "";
  while (Date.now() - start < ms) {
    const result = await call(client, name).catch((e) => ({ isError: true, content: [{ type: "text", text: String(e) }] }));
    if (!result.isError) return Date.now() - start;
    last = text(result);
    await sleep(500);
  }
  throw new Error(`${name} did not succeed in ${ms} ms. Last error: ${last}`);
}

async function startClient(label) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [SERVER],
    env: { ...process.env, AI_BROWSER_PORT: String(WS_PORT), AI_BROWSER_HOME: HOME },
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d) => process.stderr.write(`[server ${label}] ${d}`));
  const client = new Client({ name: `e2e-${label}`, version: "0.0.0" });
  await client.connect(transport);
  return client;
}

function serveFixtures() {
  const types = { ".html": "text/html; charset=utf-8" };
  const server = createServer((req, res) => {
    // /redirect sends the browser to the same server under the name "localhost".
    if (req.url === "/redirect") {
      return res.writeHead(302, { location: `http://localhost:${HTTP_PORT}/other.html` }).end();
    }
    const file = join(FIXTURES, new URL(req.url, BASE).pathname.replace(/^\/+/, ""));
    if (!file.startsWith(FIXTURES)) return res.writeHead(403).end();
    res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" });
    createReadStream(file)
      .on("error", () => res.end())
      .pipe(res);
  });
  return new Promise((r) => server.listen(HTTP_PORT, "127.0.0.1", () => r(server)));
}

function findIndex(page, label) {
  const el = page.elements.find((e) => e.label === label);
  assert(el, `element "${label}" not found in ${JSON.stringify(page.elements.map((e) => e.label))}`);
  return el.index;
}

async function pair(browser, token) {
  await workerOf(browser, EXT_ID);
  const [ui] = await browser.pages();
  await ui.goto(`chrome-extension://${EXT_ID}/options.html`);
  await ui.$eval("#port", (el) => (el.value = ""));
  await ui.type("#port", String(WS_PORT));
  await ui.type("#token", token);
  await ui.click("#save-token");
  await ui.goto(`chrome-extension://${EXT_ID}/popup.html`);
  await ui.waitForSelector("#toggle");
  if ((await ui.$eval("#toggle", (el) => el.getAttribute("aria-pressed"))) !== "true") await ui.click("#toggle");
  await ui.waitForFunction(() => document.querySelector("#toggle").getAttribute("aria-pressed") === "true");
  await ui.waitForFunction(() => document.querySelector("#connection").textContent === "Conectado", {
    timeout: 10_000,
  });
  const code = await ui.$eval("#profile-code", el => el.textContent);
  assert(/^[a-f0-9]{8}$/i.test(code), "invalid popup code " + code);
  return { ui, code };
}

async function reject(client, name, args, code) {
  const result = await call(client, name, args);
  assert(result.isError && text(result).startsWith("[" + code + "]"), name + " expected " + code + ", got " + text(result));
}

async function main() {
  mkdirSync(HOME, { recursive: true });
  const http = await serveFixtures();
  const browsers = [];
  const clients = [];
  async function launch(label) {
    const browser = await puppeteer.launch({
      headless: true, pipe: true, protocolTimeout: 60000,
      args: ["--disable-gpu", "--renderer-process-limit=3", "--disable-backgrounding-occluded-windows"], enableExtensions: [EXT_DIR], userDataDir: join(TMP, label),
    });
    browsers.push(browser);
    return browser;
  }
  try {
    const a = await startClient("A");
    clients.push(a);
    const b = await startClient("B");
    clients.push(b);
    const token = readFileSync(join(HOME, "token"), "utf8").trim();
    const browser = await launch("A");
    const second = await launch("B");
    const { ui, code } = await pair(browser, token);
    const { ui: uiB, code: codeB } = await pair(second, token);
    const codes = async () => (await json(a, "list_profiles")).map(p => p.code).sort().join();
    const expected = [code, codeB].sort().join();
    assert(code !== codeB && await codes() === expected, "popup codes differ from MCP profiles");
    await reject(a, "list_tabs", {}, "PROFILE_REQUIRED");
    await Promise.all([ok(a, "select_profile", { code }), ok(b, "select_profile", { code: codeB })]);
    console.log("PASS pair through UI, distinct popup codes, selection and relay");

    await step("popup has no horizontal scroll", async () => {
      // Measure at the popup's own width (300 px), as Chrome sizes the real popup to it.
      const previous = ui.viewport();
      await ui.setViewport({ width: 300, height: 600 });
      try {
        const { scrollWidth, clientWidth } = await ui.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        assert(scrollWidth <= clientWidth, `popup scrollWidth ${scrollWidth} > clientWidth ${clientWidth}`);
      } finally {
        if (previous) await ui.setViewport(previous);
      }
    });

    await step("options fit 320 px", async () => {
      const previous = ui.viewport();
      await ui.setViewport({ width: 320, height: 800 });
      try {
        await ui.goto(`chrome-extension://${EXT_ID}/options.html`);
        const width = await ui.evaluate(() => document.documentElement.scrollWidth);
        assert(width <= 320, `options scrollWidth at 320 px is ${width}`);
      } finally {
        if (previous) await ui.setViewport(previous);
      }
    });

    await step("token show/hide", async () => {
      await ui.goto(`chrome-extension://${EXT_ID}/options.html`);
      const type = () => ui.$eval("#token", (el) => el.type);
      assert((await type()) === "password", `token starts as ${await type()}`);
      await ui.click("#toggle-token");
      assert((await type()) === "text", `after Mostrar the token is ${await type()}`);
      await ui.click("#toggle-token");
      assert((await type()) === "password", `after Ocultar the token is ${await type()}`);
    });

    const [one, two] = await Promise.all([
      prepare(browser, EXT_ID, BASE, "Alice"),
      prepare(second, EXT_ID, BASE, "Bruno"),
    ]);
    console.log("PASS personal tabs and observers ready");
    const verify = () => Promise.all([one.verify(), two.verify()]);
    async function exercise(profile, client) {
      const { watch, personal, account } = profile;
      const external = String(await watch.native(personal[0].url));
      await reject(client, "read_page", { tabId: external }, "TAB_NOT_OWNED");
      await reject(client, "close_tab", { tabId: external }, "TAB_NOT_OWNED");
      const url = BASE + "/form.html";
      const { id: tabId } = await json(client, "navigate", { url: BASE + "/other.html" });
      console.log(account, "created", tabId);
      const next = await json(client, "navigate", { url });
      assert(next.id === tabId && !next.active, "navigate changed target or activated it");
      const form = await (await profile.browser.waitForTarget(t => t.url() === url)).page();
      const other = await json(client, "new_tab", { url: BASE + "/other.html" });
      const tabs = await json(client, "list_tabs");
      assert(tabs.length === 2 && tabs.every(t => !t.active && [tabId, other.id].includes(t.id)), "external tab listed");
      await ok(client, "switch_tab", { tabId });
      console.log(account, "switching personal tabs");
      await watch.activate(personal[1].page);
      const page = await json(client, "read_page");
      assert(page.tabId === tabId && page.title === "Formulário de teste", "logical target changed");
      assert(page.text.includes("account=" + account), "wrong account " + page.text);
      await ok(client, "fill_form", { fields: [{ index: findIndex(page, "Nome"), value: account }] });
      await ok(client, "click", { index: findIndex(page, "Enviar") });
      await ok(client, "close_tab", { tabId: other.id });
      const marker = async () => {
        const out = await form.$eval("#out", el => el.textContent);
        assert(out.startsWith("Enviado: " + account + " /") && out.endsWith("trusted=true"), "bad marker " + out);
      };
      await marker();
      await profile.verify();
      return { form, tabId, marker };
    }
    const [first, last] = await Promise.all([exercise(one, a), exercise(two, b)]);
    const { form, tabId: formTab } = first;
    await reject(a, "read_page", { tabId: last.tabId }, "TAB_NOT_OWNED");
    await reject(b, "close_tab", { tabId: formTab }, "TAB_NOT_OWNED");
    console.log("PASS concurrent isolated accounts, personal switches, cross-profile IDs");

    await step("disconnect and reconnect one profile", async () => {
      async function setToken(token) {
        await ui.evaluate(async token => {
          await chrome.storage.local.set({ token });
          await chrome.runtime.sendMessage({ type: "settings-changed" }).catch(() => {});
        }, token);
      }
      await setToken("");
      await waitUntil(async () => await codes() === codeB, "profile disconnect");
      await reject(a, "list_tabs", {}, "PROFILE_NOT_FOUND");
      await ok(b, "read_page");
      await setToken(token);
      await waitUntil(async () => await codes() === expected, "same codes after reconnect");
      await ui.goto("chrome-extension://" + EXT_ID + "/popup.html");
      await ui.waitForFunction(code => document.querySelector("#profile-code").textContent === code, {}, code);
      await Promise.all([first.marker(), last.marker(), verify()]);
      const page = await json(a, "read_page");
      assert(page.tabId === formTab && page.text.includes("account=Alice"), "lost account after reconnect");
    });

    await step("C3 fill_form + click + trusted events", async () => {
      const page = await json(a, "read_page", { tabId: formTab });
      await ok(a, "fill_form", {
        tabId: formTab,
        fields: [
          { index: findIndex(page, "Nome"), value: "Ana" },
          { index: findIndex(page, "Email"), value: "ana@x.com" },
          { index: findIndex(page, "Plano"), value: "Pro" },
          { index: findIndex(page, "Aceito os termos"), value: true },
        ],
      });
      await ok(a, "click", { tabId: formTab, index: findIndex(page, "Enviar") });
      await sleep(300);
      const after = await json(a, "read_page", { tabId: formTab });
      const expected = "Enviado: Ana / ana@x.com / pro / true / trusted=true";
      assert(after.text.includes(expected), `page text does not contain "${expected}":\n${after.text}`);
    });

    await step("covered click is rejected and free click works", async () => {
      const page = await json(a, "read_page", { tabId: formTab });
      const result = await call(a, "click", { tabId: formTab, index: findIndex(page, "Coberto") });
      assert(result.isError && text(result).startsWith("[ELEMENT_COVERED]"), `got: ${text(result)}`);
      assert(!(await form.$eval("#covered", (el) => el.dataset.clicked)), "covered button was clicked");
      await ok(a, "click", { tabId: formTab, index: findIndex(page, "Livre") });
      assert((await form.$eval("#free", (el) => el.dataset.clicked)) === "yes", "free button was not clicked");
    });

    await step("dialog opened by a click is dismissed and reported", async () => {
      const page = await json(a, "read_page", { tabId: formTab });
      const result = JSON.parse(text(await ok(a, "click", { tabId: formTab, index: findIndex(page, "Excluir") })));
      await sleep(300);
      const after = await json(a, "read_page", { tabId: formTab });
      const reported = result.dialogs?.[0];
      assert(after.text.includes("Excluir: nao"), `confirm was not dismissed:\n${after.text}`);
      assert(
        reported && reported.type === "confirm" && reported.handled === "dismissed" && reported.message === "Excluir tudo?",
        `dialog not reported in the click result: ${JSON.stringify(result)}`,
      );
    });

    let otherTab;
    await step("C3 new_tab, list_tabs, switch_tab", async () => {
      const created = await json(a, "new_tab", { url: `${BASE}/other.html` });
      otherTab = created.id;
      const tabs = await json(a, "list_tabs");
      assert(tabs.some((t) => t.id === formTab) && tabs.some((t) => t.id === otherTab), "both tabs should be listed");
      const switched = await json(a, "switch_tab", { tabId: formTab });
      assert(switched.target && !switched.active, "logical target must remain inactive");
    });

    await step("C3 screenshot is PNG or requests permission", async () => {
      const result = await call(a, "screenshot", { tabId: formTab });
      if (result.isError) {
        assert(text(result).startsWith("[FOCUS_REQUIRED]"), text(result));
        return;
      }
      const image = result.content.find((c) => c.type === "image");
      assert(image, "no image content");
      const buf = Buffer.from(image.data, "base64");
      assert(buf.length > 0 && buf.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])), "not a PNG");
    });

    await step("C3 close_tab", async () => {
      await ok(a, "close_tab", { tabId: otherTab });
      const tabs = await json(a, "list_tabs");
      assert(!tabs.some((t) => t.id === otherTab), "closed tab still listed");
    });

    await step("forced screenshot failure requests focus without activating", async () => {
      const worker = await workerOf(browser, EXT_ID);
      await worker.evaluate(() => {
        const original = chrome.debugger.sendCommand;
        chrome.debugger.sendCommand = (...args) => {
          if (args[1] === "Page.captureScreenshot") {
            chrome.debugger.sendCommand = original;
            globalThis.forced = true;
            return Promise.reject(new Error("forced capture failure"));
          }
          return original.apply(chrome.debugger, args);
        };
      });
      await reject(a, "screenshot", { tabId: formTab }, "FOCUS_REQUIRED");
      assert(await worker.evaluate(() => globalThis.forced), "capture not attempted");
      await verify();
    });

    await step("pause with queued type, independent relay, explicit resume", async () => {
      const worker = await workerOf(browser, EXT_ID);
      const target = { tabId: formTab };
      const before = await json(a, "read_page", target);
      const args = { ...target, index: findIndex(before, "Nome"), text: "queued" };
      await holdRead(worker);
      const read = call(a, "read_page", target);
      let queued;
      try {
        await waitUntil(() => worker.evaluate(() => globalThis.held), "held read");
        queued = call(a, "type", args);
        await waitUntil(() => worker.evaluate(() => globalThis.queued), "queued action");
        await one.watch.activate(form);
      } finally {
        await worker.evaluate(() => globalThis.release?.());
      }
      for (const result of await Promise.all([read, queued])) {
        assert(result.isError && text(result).startsWith("[TAB_PAUSED]"), "expected pause, got " + text(result));
      }
      await reject(a, "resume_tab", target, "TAB_PAUSED");
      const page = await json(b, "read_page");
      await ok(b, "type", { index: findIndex(page, "Nome"), text: "still working" });
      assert(await last.form.$eval("#nome", el => el.value) === "still working", "other session stopped");
      await one.watch.activate(one.personal[0].page);
      await reject(a, "close_tab", target, "TAB_PAUSED");
      await reject(a, "type", args, "TAB_PAUSED");
      assert(await form.$eval("#nome", el => el.value) === "Ana", "unexpected effect while paused");
      await ok(a, "resume_tab", target);
      const resumed = await json(a, "read_page", target);
      await ok(a, "type", { index: findIndex(resumed, "Nome"), text: "resumed" });
      assert(await form.$eval("#nome", el => el.value) === "resumed", "resume did not work");
      await verify();
    });

    await step("C5 two servers at once", async () => {
      await ok(a, "list_tabs");
      await succeedsWithin(b, "list_tabs", 10_000);
    });

    await step("C6a service worker stopped", async () => {
      const worker = await workerOf(browser, EXT_ID);
      await worker.close();
      const swAlive = () => browser.targets().some((t) => t.type() === "service_worker" && t.url().includes(EXT_ID));
      for (let i = 0; i < 30 && swAlive(); i++) await sleep(100);
      assert(!swAlive(), "the service worker did not stop");
      const ms = await succeedsWithin(a, "list_tabs", 10_000);
      console.log(`  list_tabs answered ${ms} ms after the stop`);
    });

    await step("C6b owner server goes away", async () => {
      await a.close();
      clients.splice(clients.indexOf(a), 1);
      const ms = await succeedsWithin(b, "list_tabs", 10_000);
      console.log(`  list_tabs answered ${ms} ms after the owner closed`);
    });

    await verify();
    await browser.close();
    await two.watch.activate(uiB);
    const tabB = last.tabId;
    await step("C4 redirect into a blocked domain", async () => {
      await uiB.goto(`chrome-extension://${EXT_ID}/options.html`);
      await uiB.type("#new-domain", "localhost");
      await uiB.click("#add-domain");
      await uiB.waitForFunction(() => document.querySelector("#blocklist").textContent.includes("localhost"));
      const result = await call(b, "navigate", { tabId: tabB, url: `${BASE}/redirect` });
      assert(result.isError && text(result).startsWith("[DOMAIN_BLOCKED]"), `got: ${text(result)}`);
      assert(!text(result).includes("Outra aba"), "the blocked page title leaked");
      const tabs = await json(b, "list_tabs");
      const tab = tabs.find((t) => t.id === tabB);
      assert(tab && !tab.url.includes("localhost"), `tab should have left the blocked page, is at ${tab?.url}`);
      await ok(b, "navigate", { tabId: tabB, url: `${BASE}/form.html` });
    });

    await step("C4 blocked domain", async () => {
      await uiB.goto(`chrome-extension://${EXT_ID}/options.html`);
      await uiB.type("#new-domain", "127.0.0.1:18080"); // the port must be ignored
      await uiB.click("#add-domain");
      await uiB.waitForFunction(() => document.querySelector("#blocklist").textContent.includes("127.0.0.1"));
      const result = await call(b, "read_page", { tabId: tabB });
      assert(result.isError && text(result).startsWith("[DOMAIN_BLOCKED]"), `got: ${text(result)}`);
    });

    await step("C4 extension off", async () => {
      await uiB.goto(`chrome-extension://${EXT_ID}/popup.html`);
      await uiB.waitForSelector("#toggle");
      if ((await uiB.$eval("#toggle", (el) => el.getAttribute("aria-pressed"))) === "true") await uiB.click("#toggle");
      await uiB.waitForFunction(() => document.querySelector("#toggle").getAttribute("aria-pressed") === "false");
      const result = await call(b, "list_tabs");
      assert(result.isError && text(result).startsWith("[EXTENSION_OFF]"), `got: ${text(result)}`);
    });
    await two.verify();
    console.log("PASS personal URLs and fields unchanged, zero unexpected activation or focus events");
  } finally {
    for (const c of clients) await c.close().catch(() => {});
    await Promise.all(browsers.map(browser => browser.close().catch(() => {})));
    await new Promise((r) => http.close(r));
    rmSync(TMP, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }

  console.log(failed ? `${failed} step(s) failed` : "all e2e steps passed");
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.log(`FAIL setup: ${error?.stack ?? error}`);
  process.exit(1);
});
