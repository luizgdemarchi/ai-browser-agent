import assert from "node:assert/strict";

// An extension page outlives worker restarts and records even transient switches.
export async function observe(browser, id) {
  const monitor = await browser.newPage();
  await monitor.goto(`chrome-extension://${id}/options.html`);
  await monitor.evaluate(() => {
    window.events = [];
    chrome.tabs.onActivated.addListener(({ tabId }) => window.events.push(["tab", tabId]));
    chrome.windows.onFocusChanged.addListener(id => window.events.push(["window", id]));
  });
  const native = url => monitor.evaluate(async url => (await chrome.tabs.query({})).find(t => t.url === url).id, url);
  async function check(expected = []) {
    const events = await monitor.evaluate(async () => {
      await chrome.tabs.query({});
      return window.events.splice(0);
    });
    assert.deepEqual(events, expected, "unexpected activation or focus change " + JSON.stringify(events));
  }
  async function activate(page) {
    const id = await native(page.url());
    await page.bringToFront();
    await monitor.waitForFunction(id => window.events.some(([kind, n]) => kind === "tab" && n === id), { timeout: 10000, polling: 100 }, id);
    await check([["tab", id]]);
  }
  return { native, check, activate };
}

export async function prepare(browser, extensionId, base, account) {
  await browser.defaultBrowserContext().setCookie({ url: base, name: "account", value: account });
  const personal = [];
  for (const n of [1, 2]) {
    const page = await browser.newPage();
    const url = base + "/form.html?personal=" + n;
    await page.goto(url);
    const value = account + "-personal-" + n;
    await page.$eval("#nome", (el, value) => el.value = value, value);
    personal.push({ page, url, value });
  }
  console.log(account, "prepared personal tabs");
  const watch = await observe(browser, extensionId);
  await watch.activate(personal[0].page);
  async function verify() {
    await watch.check();
    for (const { page, url, value } of personal) {
      assert.equal(page.url(), url);
      assert.equal(await page.$eval("#nome", el => el.value), value);
    }
  }
  return { browser, account, personal, watch, verify };
}

export async function workerOf(browser, id) {
  const target = await browser.waitForTarget(
    t => t.type() === "service_worker" && t.url().startsWith(`chrome-extension://${id}/`),
    { timeout: 15000 },
  );
  return target.worker();
}

// Hold a read inside the real session queue. A second onMessage listener observes
// delivery after the production listener has enqueued the next action.
export async function holdRead(worker) {
  await worker.evaluate(() => {
    const original = chrome.scripting.executeScript;
    globalThis.held = false;
    globalThis.queued = false;
    const listen = msg => {
      if (msg.type === "command" && msg.tool === "type") globalThis.queued = true;
    };
    chrome.runtime.onMessage.addListener(listen);
    chrome.scripting.executeScript = async (...args) => {
      chrome.scripting.executeScript = original;
      await new Promise(resolve => {
        globalThis.release = () => {
          chrome.runtime.onMessage.removeListener(listen);
          resolve();
        };
        globalThis.held = true;
      });
      return original.apply(chrome.scripting, args);
    };
  });
}

export async function waitUntil(predicate, label) {
  const until = Date.now() + 10000;
  do {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  } while (Date.now() < until);
  throw new Error("Timed out waiting for " + label);
}
