import { afterEach, expect, it, vi } from "vitest";

vi.mock("../../src/extension/actions.js", () => ({ runTool: vi.fn() }));
vi.mock("../../src/extension/cdp.js", () => ({ detachAll: vi.fn() }));

const ctx = { profileId: "aaaa1111-2222-4333-8444-555555555555", sessionId: "a", selectionId: "first" };
const other = { ...ctx, sessionId: "b" };
const created = (id: number) => ({ id, active: false } as chrome.tabs.Tab);

async function start(store: Record<string, unknown> = {}) {
  vi.resetModules();
  const event = () => ({ addListener: vi.fn() });
  const noop = async () => {};
  const tabs = {
    get: vi.fn(async (id: number) => created(id)),
    onActivated: event(), onRemoved: event(), onReplaced: event(),
  };
  vi.stubGlobal("chrome", {
    tabs,
    storage: {
      local: { get: async () => ({ profile: { id: ctx.profileId, code: "AAAA1111" }, enabled: true }) },
      session: {
        get: async () => structuredClone(store),
        set: vi.fn(async (patch: object) => { Object.assign(store, structuredClone(patch)); }),
        remove: async (keys: string[]) => { for (const key of keys) delete store[key]; },
      },
    },
    runtime: { onStartup: event(), onInstalled: event(), onMessage: event() },
    offscreen: { hasDocument: async () => true },
    action: { setIcon: noop, setBadgeText: noop, setTitle: noop, setBadgeBackgroundColor: noop, setBadgeTextColor: noop },
  });
  await import("../../src/extension/background.js");
  expect(tabs.onActivated.addListener).toHaveBeenCalledOnce();
  const api = await import("../../src/extension/ownership.js");
  return {
    ...api, store, tabs,
    activate: (tabId: number) => tabs.onActivated.addListener.mock.calls[0][0]({ tabId }),
  };
}

afterEach(() => vi.unstubAllGlobals());

it("revokes stale grants across worker restarts when persisting a pause fails", async () => {
  const a = await start();
  const tab = await a.ownTab(ctx, created(1));
  vi.mocked(chrome.storage.session.set).mockRejectedValueOnce(new Error("quota"));
  a.activate(1);
  a.activate(2);
  await expect(a.requireOwned(ctx, tab.tabId)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
  const b = await start(a.store);
  await expect(b.requireOwned(ctx, tab.tabId)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
  expect(await b.listOwned(ctx)).toEqual([]);
});

it("observes activation from startup, survives exit and worker restart, resumes only when inactive", async () => {
  const a = await start();
  const tab = await a.ownTab(ctx, created(8));
  a.activate(8);
  a.activate(9);
  await expect(a.checkOwned(ctx, tab)).rejects.toMatchObject({ code: "TAB_PAUSED" });
  expect(a.store.pausedCount).toBe(1);
  const b = await start(a.store);
  await expect(b.requireOwned(ctx)).rejects.toMatchObject({ code: "TAB_PAUSED" });
  b.tabs.get.mockResolvedValueOnce({ ...created(8), active: true });
  await expect(b.resumeOwned(ctx, tab.tabId)).rejects.toMatchObject({ code: "TAB_PAUSED" });
  await b.resumeOwned(ctx, tab.tabId);
  expect(b.store.pausedCount).toBe(0);
  expect((await b.requireOwned(ctx)).tabId).toBe(tab.tabId);
  await expect(b.checkOwned(ctx, tab)).rejects.toMatchObject({ code: "TAB_PAUSED" });
});

it("keeps targets private and invalidates old selections", async () => {
  const a = await start();
  const first = await a.ownTab(ctx, created(1));
  await a.ownTab(ctx, created(2));
  expect(first.tabId).not.toBe("1");
  await a.selectOwned(ctx, first.tabId);
  expect((await a.requireOwned(ctx)).nativeId).toBe(1);
  for (const id of [1, "1", "unknown"]) {
    await expect(a.requireOwned(ctx, id)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
  }
  await expect(a.requireOwned(other, first.tabId)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
  const next = { ...ctx, selectionId: "second" };
  await a.queueCommand(next, () => a.listOwned(next));
  expect(await a.listOwned(ctx)).toEqual([]);
  await expect(a.requireOwned(next)).rejects.toMatchObject({ code: "TAB_NOT_FOUND" });
});

it("forgets removed, replaced and missing tabs and fails closed on lost storage", async () => {
  const a = await start();
  const first = await a.ownTab(ctx, created(1));
  await a.ownTab(ctx, created(2));
  await a.ownTab(ctx, created(3));
  a.tabs.onRemoved.addListener.mock.calls[0][0](1);
  a.tabs.onReplaced.addListener.mock.calls[0][0](4, 2);
  a.tabs.get.mockRejectedValueOnce(new Error("closed"));
  expect(await a.listOwned(ctx)).toEqual([]);
  await expect(a.checkOwned(ctx, first)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
  const last = await a.ownTab(ctx, created(5));
  for (const key of Object.keys(a.store)) delete a.store[key];
  await expect(a.checkOwned(ctx, last)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
});

it("invalidates queued resume and content on activation without blocking another session", async () => {
  const a = await start();
  const tab = await a.ownTab(ctx, created(1));
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  const first = a.queueCommand(ctx, () => hold);
  const resume = a.queueCommand(ctx, () => a.resumeOwned(ctx, tab.tabId));
  const effect = vi.fn();
  const action = a.queueCommand(ctx, async () => { await a.requireOwned(ctx); effect(); });
  await a.queueCommand(other, () => a.ownTab(other, created(2)));
  a.activate(1);
  a.activate(99);
  release();
  await first;
  await expect(resume).rejects.toMatchObject({ code: "TAB_PAUSED" });
  await expect(action).rejects.toMatchObject({ code: "TAB_PAUSED" });
  expect(effect).not.toHaveBeenCalled();
  expect((await a.requireOwned(other)).nativeId).toBe(2);
});

it("rejects a replacement during a pending Chrome lookup", async () => {
  const a = await start();
  const tab = await a.ownTab(ctx, created(1));
  a.tabs.get.mockImplementationOnce(async id => {
    a.tabs.onReplaced.addListener.mock.calls[0][0](3, id);
    return created(id);
  });
  await expect(a.checkOwned(ctx, tab)).rejects.toMatchObject({ code: "TAB_NOT_OWNED" });
});

it("does not discard grants in response to a command for another profile", async () => {
  const a = await start();
  const tab = await a.ownTab(ctx, created(1));
  await a.queueCommand({ ...ctx, profileId: crypto.randomUUID() }, async () => {});
  expect((await a.requireOwned(ctx)).tabId).toBe(tab.tabId);
});
