import { ToolError, type CommandContext } from "../shared/protocol.js";
import { setSession } from "./state.js";

/** Internal only. Only tabId may be sent over the bridge. */
export interface OwnedTab extends CommandContext {
  tabId: string;
  nativeId: number;
  paused: boolean;
  generation: number;
  target: boolean;
  documentId?: string;
  popup?: boolean;
}

function matches(tab: OwnedTab, ctx: CommandContext) {
  return tab.sessionId === ctx.sessionId && tab.profileId === ctx.profileId && tab.selectionId === ctx.selectionId;
}

function missing(): never {
  throw new ToolError("TAB_NOT_OWNED", "The tab is not owned by this session. Open a new tab.");
}

function paused(popup = false): never {
  if (popup) throw new ToolError("TAB_PAUSED", "The site opened a popup or tab. An action already sent may have occurred. Check the site before requesting resume_tab.");
  throw new ToolError("TAB_PAUSED", "Tab paused. An action already sent may have occurred. Leave the tab and explicitly request resume_tab.");
}

// Serialize only storage transactions across sessions. Never hold this lock during a tool.
let storageTail = Promise.resolve();
let storageFailed = false;
function transaction<T>(edit: (rows: OwnedTab[]) => T): Promise<T> {
  const result = storageTail.then(async () => {
    if (storageFailed) missing();
    const { ownership } = await chrome.storage.session.get("ownership");
    const rows: OwnedTab[] = Array.isArray(ownership) ? ownership : [];
    const before = JSON.stringify(rows);
    const value = edit(rows);
    if (before !== JSON.stringify(rows)) {
      await setSession({ ownership: rows, pausedCount: rows.filter(t => t.paused).length });
    }
    return value;
  });
  storageTail = result.then(() => {}, async error => {
    if (error instanceof ToolError) return;
    // A worker restart loses the in-memory guard. Drop grants even if set hit quota.
    storageFailed = true;
    await chrome.storage.session.remove(["ownership", "pausedCount"]).catch(console.error);
  });
  return result;
}

let sequence = 0;
const activations = new Map<number, number>();
const removing = new Set<number>();
const started = new Map<string, number>();
const queues = new Map<string, Promise<void>>();

// Deliberately ephemeral. A worker restart requires a fresh conversation.
interface CaptureGrant {
  tab: OwnedTab;
  token?: string;
  documentId: string;
  url: string;
}
const captureGrants = new Map<string, CaptureGrant>();

export function offerCapture(tab: OwnedTab, documentId: string, url: string) {
  const token = crypto.randomUUID();
  captureGrants.set(tab.sessionId, { tab, token, documentId, url });
  return token;
}

export function consumeCapture(tab: OwnedTab, token: unknown) {
  const grant = captureGrants.get(tab.sessionId);
  if (token === undefined) {
    captureGrants.delete(tab.sessionId);
    return;
  }
  if (!grant || grant.token !== token || !matches(grant.tab, tab) ||
      grant.tab.tabId !== tab.tabId || grant.tab.nativeId !== tab.nativeId ||
      grant.tab.generation !== tab.generation) {
    captureGrants.delete(tab.sessionId);
    throw new ToolError("FOCUS_REQUIRED", "Invalid or expired focusToken. Start a new background screenshot.");
  }
  // Burn the token immediately but keep tracking invalidations until dispatch.
  delete grant.token;
  return grant;
}

function revokeCapture(id: number) {
  for (const [session, grant] of captureGrants) {
    if (grant.tab.nativeId === id) captureGrants.delete(session);
  }
}

export function finishCaptureGrant(grant: CaptureGrant) {
  const session = grant.tab.sessionId;
  if (captureGrants.get(session) !== grant) return false;
  return captureGrants.delete(session);
}

/** Only the approved screenshot can run through the single activation pause. */
export async function checkCaptureActivation(tab: OwnedTab) {
  const latest = await transaction(rows => find(rows, tab, tab.tabId));
  if (latest.nativeId !== tab.nativeId) missing();
  const { actual, tab: current } = await ownedMetadata(tab, latest);
  if (!actual.active || !current.paused || current.popup || current.generation !== tab.generation + 1) {
    paused(current.popup);
  }
  return actual;
}

async function forget(id: number) {
  revokeCapture(id);
  removing.add(id);
  activations.delete(id);
  try {
    await transaction(rows => {
      const index = rows.findIndex(t => t.nativeId === id);
      if (index >= 0) rows.splice(index, 1);
    });
  } finally {
    removing.delete(id);
  }
}

function activate(id: number, popup = false) {
  revokeCapture(id);
  activations.set(id, ++sequence);
  return transaction(rows => {
    const tab = rows.find(t => t.nativeId === id);
    if (tab) {
      tab.paused = true;
      if (popup) tab.popup = true;
      tab.generation++;
    }
  });
}

export function reportPopup(id: number) {
  void activate(id, true).catch(console.error);
}

export function observeOwnership() {
  chrome.tabs.onUpdated?.addListener((id, change) => {
    if (change.status === "loading" || change.url !== undefined) revokeCapture(id);
  });
  chrome.tabs.onCreated?.addListener(tab => {
    if (tab.openerTabId !== undefined) reportPopup(tab.openerTabId);
  });
  chrome.tabs.onActivated.addListener(({ tabId }) => { void activate(tabId); });
  chrome.tabs.onRemoved.addListener(id => { void forget(id).catch(console.error); });
  chrome.tabs.onReplaced.addListener((_added, removed) => { void forget(removed).catch(console.error); });
}

export function queueCommand<T>(ctx: CommandContext, run: () => Promise<T>): Promise<T> {
  const { sessionId } = ctx;
  const arrival = sequence;
  const result = (queues.get(sessionId) ?? Promise.resolve()).then(async () => {
    started.set(sessionId, arrival);
    try {
      await transaction(rows => {
        for (let i = rows.length - 1; i >= 0; --i) {
          const row = rows[i];
          if (row.sessionId === sessionId && row.profileId === ctx.profileId && row.selectionId !== ctx.selectionId) {
            rows.splice(i, 1);
          }
        }
      });
      return await run();
    } finally {
      started.delete(sessionId);
    }
  });
  const tail = result.then(() => {}, () => {});
  queues.set(sessionId, tail);
  void tail.then(() => { if (queues.get(sessionId) === tail) queues.delete(sessionId); });
  return result;
}

function select(rows: OwnedTab[], ctx: CommandContext, tab: OwnedTab) {
  captureGrants.delete(ctx.sessionId);
  for (const row of rows) if (matches(row, ctx)) row.target = row === tab;
  return tab;
}

/** Call only with the direct result of chrome.tabs.create({active:false}). */
export async function ownTab(ctx: CommandContext, created: chrome.tabs.Tab): Promise<OwnedTab> {
  const nativeId = created.id;
  if (nativeId === undefined || nativeId < 0) missing();
  const tab = await transaction(rows => {
    if (rows.some(row => row.nativeId === nativeId)) missing();
    const record = {
      sessionId: ctx.sessionId, profileId: ctx.profileId, selectionId: ctx.selectionId,
      nativeId, tabId: crypto.randomUUID(), generation: 0, target: true,
      paused: created.active || activations.has(nativeId),
    };
    rows.push(record);
    return select(rows, ctx, record);
  });
  await checkOwned(ctx, tab);
  return tab;
}

async function live(tab: OwnedTab) {
  const found = await chrome.tabs.get(tab.nativeId).catch(() => undefined);
  if (!found || found.id !== tab.nativeId || typeof found.active !== "boolean") {
    await forget(tab.nativeId);
    return;
  }
  if (found.active && !tab.paused) await activate(tab.nativeId);
  return found;
}

function find(rows: OwnedTab[], ctx: CommandContext, tabId: unknown) {
  const row = rows.find(t => matches(t, ctx) && (tabId === undefined ? t.target : t.tabId === tabId));
  if (!row && tabId === undefined) throw new ToolError("TAB_NOT_FOUND", "No target. Open a new tab or select an owned tab.");
  if (!row || typeof row.tabId !== "string" || !Number.isSafeInteger(row.nativeId)
      || !Number.isSafeInteger(row.generation) || typeof row.paused !== "boolean") missing();
  return row;
}

export async function listOwned(ctx: CommandContext) {
  const read = () => transaction(rows => rows.filter(t => matches(t, ctx)));
  for (const tab of await read()) await live(tab);
  return read();
}

/** Paused tabs may be listed, but replacement or revocation invalidates the lookup. */
export async function ownedMetadata(ctx: CommandContext, tab: OwnedTab) {
  const actual = await live(tab);
  const verified = await transaction(rows => find(rows, ctx, tab.tabId));
  if (!actual || removing.has(tab.nativeId) || verified.nativeId !== tab.nativeId) missing();
  return { tab: verified, actual };
}

export async function requireOwned(ctx: CommandContext, tabId?: unknown) {
  const tab = await transaction(rows => find(rows, ctx, tabId));
  await checkOwned(ctx, tab);
  return tab;
}

/** Recheck immediately before each dispatch. Never renew an old generation. */
export async function checkOwned(ctx: CommandContext, tab: OwnedTab): Promise<chrome.tabs.Tab> {
  const arrival = started.get(ctx.sessionId) ?? sequence;
  const current = await transaction(rows => find(rows, ctx, tab.tabId));
  if (current.nativeId !== tab.nativeId) missing();
  const actual = await live(current);
  if (!actual) missing();
  const verified = await transaction(rows => find(rows, ctx, tab.tabId));
  if (removing.has(tab.nativeId) || verified.nativeId !== tab.nativeId) missing();
  if (verified.paused || verified.generation !== tab.generation || actual.active
      || (activations.get(current.nativeId) ?? 0) > arrival) paused(verified.popup);
  return actual;
}

export async function selectOwned(ctx: CommandContext, tabId: unknown) {
  if (typeof tabId !== "string") missing();
  const tab = await requireOwned(ctx, tabId);
  return transaction(rows => {
    const current = find(rows, ctx, tabId);
    if (current.paused || current.generation !== tab.generation) paused();
    return select(rows, ctx, current);
  });
}

export async function resumeOwned(ctx: CommandContext, tabId: unknown) {
  if (typeof tabId !== "string") missing();
  const arrival = started.get(ctx.sessionId) ?? sequence;
  const tab = await transaction(rows => find(rows, ctx, tabId));
  const actual = await live(tab);
  if (!actual) missing();
  if (actual.active) paused();
  return transaction(rows => {
    const current = find(rows, ctx, tabId);
    if (current.generation !== tab.generation || (activations.get(tab.nativeId) ?? 0) > arrival) paused();
    current.paused = false;
    delete current.popup;
    delete current.documentId;
    current.generation++;
    return current;
  });
}


/** Bind the reader's element table to the current selection and document. */
export function setSnapshot(ctx: CommandContext, tab: OwnedTab, documentId?: string) {
  return transaction(rows => {
    const current = find(rows, ctx, tab.tabId);
    if (current.paused || current.generation !== tab.generation) paused(current.popup);
    if (documentId) current.documentId = documentId;
    else delete current.documentId;
  });
}
