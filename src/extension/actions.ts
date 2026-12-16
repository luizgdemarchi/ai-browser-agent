// The MCP tools, as run inside the extension.
import { isBlocked } from "../shared/blocklist.js";
import { isErrorCode, ToolError, type BrowserToolName, type CommandContext } from "../shared/protocol.js";
import { normalizeUrl } from "../shared/url.js";
import * as cdp from "./cdp.js";
import type { PageSnapshot, ReaderApi } from "./reader.js";
import { getSettings } from "./state.js";

import {
  checkCaptureActivation, checkOwned, consumeCapture, finishCaptureGrant, listOwned, offerCapture, ownedMetadata,
  ownTab, requireOwned, resumeOwned, selectOwned, setSnapshot, type OwnedTab,
} from "./ownership.js";

const LOAD_TIMEOUT_MS = 30_000;

type Args = Record<string, unknown>;

export interface ToolOutcome {
  data: unknown;
  /** Short description of the target, for the popup's "last action". */
  target: string;
}

const UNSUPPORTED = [
  /^chrome:/i,
  /^chrome-extension:/i,
  /^chrome-untrusted:/i,
  /^devtools:/i,
  /^edge:/i,
  /^view-source:/i,
  /^https:\/\/chrome\.google\.com\/webstore/i,
  /^https:\/\/chromewebstore\.google\.com/i,
];

async function enabledSettings() {
  const settings = await getSettings();
  if (!settings.enabled) throw new ToolError("EXTENSION_OFF", "The extension was turned off. An action already sent may have occurred.");
  return settings;
}

async function checkUrl(url: string | undefined): Promise<void> {
  validateUrl(url, (await enabledSettings()).blocklist);
}

function validateUrl(url: string | undefined, blocklist: string[]): void {
  if (!url) return;
  if (UNSUPPORTED.some((re) => re.test(url))) {
    throw new ToolError(
      "UNSUPPORTED_PAGE",
      "Chrome does not let extensions act on this page (browser pages, extension pages, Chrome Web Store).",
    );
  }
  if (isBlocked(url, blocklist)) {
    throw new ToolError(
      "DOMAIN_BLOCKED",
      `${new URL(url).hostname} is on the user's blocklist. Do not try to use this site; ask the user instead.`,
    );
  }
}

interface Action {
  ctx: CommandContext;
  tab: OwnedTab;
  guard: () => Promise<chrome.tabs.Tab>;
}

function action(ctx: CommandContext, tab: OwnedTab): Action {
  const guard = async () => {
    const current = await checkOwned(ctx, tab);
    const { blocklist } = await enabledSettings();
    const latest = await checkOwned(ctx, tab);
    validateUrl(latest.url, blocklist);
    validateUrl(latest.pendingUrl, blocklist);
    if (current.url !== latest.url || current.pendingUrl !== latest.pendingUrl) {
      throw new ToolError("UNSUPPORTED_PAGE", "The destination changed during the action. Read the page again.");
    }
    return latest;
  };
  return { ctx, tab, guard };
}

async function landed(ctx: CommandContext, tab: OwnedTab) {
  const current = await checkOwned(ctx, tab);
  try {
    await checkUrl(current.url);
    await checkUrl(current.pendingUrl);
  } catch (error) {
    if (error instanceof ToolError && error.code === "DOMAIN_BLOCKED") {
      const { blocklist } = await enabledSettings();
      const latest = await checkOwned(ctx, tab);
      if ([latest.url, latest.pendingUrl].some(url => url && isBlocked(url, blocklist))) {
        await chrome.tabs.update(tab.nativeId, { url: "about:blank" }).catch(() => {});
      }
    }
    throw error;
  }
  return current;
}

async function ensureReader({ guard, tab }: Action) {
  const tabId = tab.nativeId;
  await guard();
  const [probe] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => typeof globalThis.__aiba !== "undefined",
  });
  if (!probe?.documentId) throw new ToolError("UNSUPPORTED_PAGE", "Could not verify the page document.");
  if (!probe.result) {
    await guard();
    await chrome.scripting.executeScript({ target: { tabId, documentIds: [probe.documentId] }, files: ["reader.js"] });
  }
  return probe.documentId;
}

type ReaderResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

async function reader<K extends keyof ReaderApi>(
  op: Action,
  name: K,
  ...args: Parameters<ReaderApi[K]>
): Promise<ReturnType<ReaderApi[K]>> {
  try {
    const { ctx, tab, guard } = op;
    const documentId = name === "collect" ? await ensureReader(op) : tab.documentId;
    if (!documentId) throw new ToolError("ELEMENT_NOT_FOUND", "Call read_page on this tab first.");
    await guard();
    const [res] = await chrome.scripting.executeScript({
      target: { tabId: tab.nativeId, documentIds: [documentId] },
      func: (fn: string, fnArgs: unknown[]) => {
        try {
          const api = globalThis.__aiba as unknown as Record<string, (...a: unknown[]) => unknown>;
          return { ok: true, value: api[fn](...fnArgs) };
        } catch (e) {
          const err = e as { code?: string; detail?: string; message?: string };
          return { ok: false, code: err.code ?? "", message: err.detail ?? String(err.message ?? e) };
        }
      },
      args: [name, args as unknown[]],
    });
    const out = res?.result as ReaderResult<ReturnType<ReaderApi[K]>> | undefined;
    if (!out) throw new ToolError("UNSUPPORTED_PAGE", "Could not run in this page.");
    if (out.ok) {
      if (name === "collect") await setSnapshot(ctx, tab, documentId);
      return out.value;
    }
    if (isErrorCode(out.code)) throw new ToolError(out.code, out.message);
    throw new ToolError("UNSUPPORTED_PAGE", out.message);
  } catch (error) {
    throw cdp.mapChromeError(error);
  }
}

/** Resolves when the tab finishes loading after `start`. With `alreadyStarted`, also resolves if it already has. */
function waitForLoad(tabId: number, start: () => Promise<unknown>, alreadyStarted = false): Promise<chrome.tabs.Tab> {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      fn();
    };
    const onUpdated = (id: number, info: chrome.tabs.OnUpdatedInfo, tab: chrome.tabs.Tab) => {
      if (id === tabId && info.status === "complete") finish(() => resolve(tab));
    };
    const onRemoved = (id: number) => {
      if (id === tabId) finish(() => reject(new ToolError("TAB_NOT_FOUND", `Tab ${tabId} was closed while loading.`)));
    };
    const timer = setTimeout(
      () => finish(() => reject(new ToolError("TIMEOUT", `The page did not finish loading in ${LOAD_TIMEOUT_MS / 1000} s.`))),
      LOAD_TIMEOUT_MS,
    );
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    start()
      .then(async () => {
        if (!alreadyStarted) return;
        const current = await chrome.tabs.get(tabId);
        if (current.status === "complete") finish(() => resolve(current));
      })
      .catch((error) => finish(() => reject(cdp.mapChromeError(error))));
  });
}

/** The URL to open, with https:// added when missing. */
function targetUrl(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  const url = normalizeUrl(String(value));
  if (!url) throw new ToolError("UNSUPPORTED_PAGE", `"${String(value)}" is not a URL. Example: https://example.com.`);
  return url;
}

function requireIndex(args: Args, key = "index"): number {
  const value = args[key];
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ToolError("ELEMENT_NOT_FOUND", `"${key}" must be an element number from read_page.`);
  }
  return value;
}

async function clickIndex(op: Action, index: number): Promise<void> {
  const { x, y } = await reader(op, "locate", index);
  await cdp.click(op.tab.nativeId, op.guard, x, y);
}

async function typeInto(op: Action, index: number, text: string, clear: boolean, submit: boolean): Promise<void> {
  if (clear) {
    await reader(op, "focusAndSelect", index);
    await cdp.pressKey(op.tab.nativeId, op.guard, "Backspace");
  } else {
    await reader(op, "focusEnd", index);
  }
  if (text) await cdp.insertText(op.tab.nativeId, op.guard, text);
  if (submit) await cdp.pressKey(op.tab.nativeId, op.guard, "Enter");
}

async function fillFields(op: Action, fields: Array<{ index: number; value: unknown }>): Promise<void> {
  for (const field of fields) {
    const index = requireIndex(field as Args);
    const { kind, checked } = await reader(op, "kindOf", index);
    if (kind === "select") {
      await reader(op, "selectOption", index, String(field.value));
    } else if (kind === "toggle") {
      const wanted = field.value === true || field.value === "true";
      if (wanted !== checked) await clickIndex(op, index);
    } else {
      await typeInto(op, index, String(field.value ?? ""), true, false);
    }
  }
}

/** Adds the dialogs the action opened (and how they were closed) to its result. */
function withDialogs<T extends object>(tabId: number, data: T): T & { dialogs?: cdp.DialogInfo[] } {
  const opened = cdp.takeDialogs(tabId);
  return opened.length ? { ...data, dialogs: opened } : data;
}

function tabInfo(tab: OwnedTab, current: chrome.tabs.Tab, blocklist: string[]) {
  const blocked = [current.url, current.pendingUrl].find(url => url && isBlocked(url, blocklist));
  return {
    id: tab.tabId, tabId: tab.tabId, target: tab.target, paused: tab.paused,
    title: blocked ? "[bloqueado]" : current.title ?? "",
    url: blocked ? new URL(blocked).origin : current.url ?? current.pendingUrl ?? "",
    active: current.active,
  };
}

async function create(ctx: CommandContext, url = "about:blank"): Promise<ToolOutcome> {
  await checkUrl(url);
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  const normal = windows.find(w => w.type === "normal" && !w.incognito && w.id !== undefined);
  if (!normal) throw new ToolError("TAB_NOT_FOUND", "Open a normal Chrome window in this profile first.");
  await checkUrl(url);
  const created = await chrome.tabs.create({ url, windowId: normal.id, active: false });
  const tab = await ownTab(ctx, created);
  await waitForLoad(tab.nativeId, async () => {}, true);
  return { data: tabInfo(tab, await landed(ctx, tab), (await enabledSettings()).blocklist), target: new URL(url).hostname || "aba nova" };
}

async function capture({ tab, guard }: Action, token: unknown): Promise<ToolOutcome> {
  const { nativeId, tabId } = tab;
  const grant = consumeCapture(tab, token);
  const url = (await guard()).url;
  const probe = async () => {
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: nativeId }, func: () => true,
    });
    return frame?.documentId;
  };
  const documentId = await probe();
  const changed = () => new ToolError("UNSUPPORTED_PAGE", "Screenshot destination changed. Start a new background screenshot.");
  if (!url || !documentId || (grant && (grant.documentId !== documentId || grant.url !== url))) throw changed();

  let activated = false;
  const checkDestination = async () => {
    const { blocklist } = await enabledSettings();
    const current = activated ? await checkCaptureActivation(tab) : await guard();
    validateUrl(current.url, blocklist);
    validateUrl(current.pendingUrl, blocklist);
    if (current.url !== url || current.pendingUrl) throw changed();
  };
  const verify = async () => {
    await checkDestination();
    if (await probe() !== documentId) throw changed();
    await checkDestination();
  };
  if (grant) {
    await verify();
    // tabs.update cannot condition activation on documentId. Keep the final
    // document check and synchronous event invalidation adjacent to dispatch.
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: nativeId, documentIds: [grant.documentId] }, func: () => true,
    });
    if (!finishCaptureGrant(grant) || frame?.documentId !== grant.documentId) throw changed();
    await chrome.tabs.update(nativeId, { active: true });
    activated = true;
    await verify();
  }
  try {
    const data = await cdp.screenshot(nativeId, verify);
    await verify();
    return { data: { tabId, data, mimeType: "image/png", activated }, target: `aba ${tabId}` };
  } catch (error) {
    if (!(error instanceof cdp.CaptureUnavailable)) throw error;
    await verify();
    if (activated) throw new ToolError("UNSUPPORTED_PAGE", "Capture failed. The activated tab remains paused.");
    const focusToken = offerCapture(tab, documentId, url);
    throw new ToolError("FOCUS_REQUIRED",
      `Background screenshot unavailable for ${new URL(url).origin} in profile ${tab.profileId}, tabId=${tabId}. ` +
      "Ask for explicit permission to activate it for one screenshot. It will stay visible and paused. " +
      `Stop if declined. Only after approval retry with focusToken=${focusToken}`);
  }
}

async function execute(tool: BrowserToolName, args: Args, ctx: CommandContext): Promise<ToolOutcome> {
  if (tool === "list_tabs") {
    const rows = await Promise.all((await listOwned(ctx)).map(tab => ownedMetadata(ctx, tab)));
    const { blocklist } = await enabledSettings();
    const data = rows.map(({ tab, actual }) => tabInfo(tab, actual, blocklist));
    return { data, target: `${data.length} abas` };
  }
  if (tool === "new_tab") return create(ctx, targetUrl(args.url));
  if (tool === "resume_tab" || tool === "switch_tab") {
    await enabledSettings();
    const tab = await (tool === "resume_tab" ? resumeOwned : selectOwned)(ctx, args.tabId);
    return { data: tabInfo(tab, await checkOwned(ctx, tab), (await enabledSettings()).blocklist), target: `aba ${tab.tabId}` };
  }
  if ((tool === "close_tab" || tool === "screenshot") && typeof args.tabId !== "string") {
    throw new ToolError("TAB_NOT_OWNED", "Provide a tabId from list_tabs.");
  }
  let tab: OwnedTab;
  try {
    tab = await requireOwned(ctx, args.tabId);
  } catch (error) {
    if (tool === "navigate" && args.tabId === undefined && args.url !== undefined &&
        error instanceof ToolError && error.code === "TAB_NOT_FOUND" && !(await listOwned(ctx)).length) {
      return create(ctx, targetUrl(args.url));
    }
    throw error;
  }
  const op = action(ctx, tab);
  const { nativeId, tabId } = tab;
  if (tool === "close_tab") {
    await enabledSettings();
    await checkOwned(ctx, tab);
    await chrome.tabs.remove(nativeId);
    return { data: { closed: tabId }, target: `aba ${tabId}` };
  }
  if (tool === "screenshot") return capture(op, args.focusToken);
  if (tool === "read_page") {
    const page: PageSnapshot = await reader(op, "collect");
    await op.guard();
    return { data: { tabId, ...page }, target: new URL(page.url || "about:blank").hostname };
  }

  cdp.takeDialogs(nativeId);
  return cdp.asAgent(nativeId, op.guard, async () => {
    if (tool === "navigate") {
      const url = targetUrl(args.url);
      const direction = args.action;
      await checkUrl(url);
      await setSnapshot(ctx, tab);
      await op.guard();
      await waitForLoad(nativeId, () => {
        if (url) return chrome.tabs.update(nativeId, { url });
        if (direction === "back") return chrome.tabs.goBack(nativeId);
        if (direction === "forward") return chrome.tabs.goForward(nativeId);
        return chrome.tabs.reload(nativeId);
      });
      const info = tabInfo(tab, await landed(ctx, tab), (await enabledSettings()).blocklist);
      return { data: withDialogs(nativeId, info), target: url ?? String(direction ?? "reload") };
    }
    if (tool === "fill_form") {
      const fields = args.fields as Array<{ index: number; value: unknown }>;
      await fillFields(op, fields);
      await op.guard();
      return { data: withDialogs(nativeId, { filled: fields.map(f => f.index), tabId }), target: `${fields.length} campos` };
    }
    const index = requireIndex(args);
    if (tool === "click") await clickIndex(op, index);
    else await typeInto(op, index, String(args.text ?? ""), args.clear !== false, args.submit === true);
    await op.guard();
    const data = tool === "click" ? { clicked: index, tabId } : { typed: index, tabId };
    return { data: withDialogs(nativeId, data), target: `#${index}` };
  });
}

export async function runTool(tool: BrowserToolName, args: Args, ctx: CommandContext): Promise<ToolOutcome> {
  try {
    return await execute(tool, args, ctx);
  } catch (error) {
    throw cdp.mapChromeError(error);
  }
}
