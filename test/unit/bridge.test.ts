import { createServer } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket, { WebSocketServer } from "ws";
import { createBridge, type Bridge } from "../../src/server/bridge.js";
import { PROTOCOL_VERSION, ToolError, profileIdentity, type CommandMessage, type ProfileIdentity } from "../../src/shared/protocol.js";

const EXT_ID = "abcdefghijklmnopabcdefghijklmnop";
const TOKEN = "a".repeat(64);
const EXT_ORIGIN = `chrome-extension://${EXT_ID}`;
const A = profileIdentity("aaaaaaaa-1111-4111-9111-111111111111");
const B = profileIdentity("bbbbbbbb-2222-4222-8222-222222222222");
const selectionA = { profileId: A.id, selectionId: "first-selection" };
const selectionB = { profileId: B.id, selectionId: "second-selection" };
const hello = (profile: ProfileIdentity) => ({ type: "hello", version: PROTOCOL_VERSION, role: "extension", token: TOKEN, profile });

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(check: () => boolean | Promise<boolean>, timeoutMs = 5000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(50);
  }
  throw new Error("waitFor timed out");
}

/** Opens a socket and resolves with how it ended: an HTTP status, a close code, or "open". */
function probe(port: number, opts: { origin?: string; hello?: object | null }): Promise<string> {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}`, opts.origin ? { origin: opts.origin } : {});
    ws.on("unexpected-response", (_req, res) => resolve(`http ${res.statusCode}`));
    ws.on("error", () => {});
    ws.on("open", () => {
      if (opts.hello !== null) ws.send(JSON.stringify(opts.hello));
    });
    ws.on("message", (raw) => {
      if (JSON.parse(String(raw)).type === "welcome") {
        resolve("welcome");
        ws.close();
      }
    });
    ws.on("close", (code) => resolve(`close ${code}`));
  });
}

interface FakeExtension {
  stop(): void;
  connected(): boolean;
  commands: CommandMessage[];
  reply(id: string, data: unknown): void;
}

interface FakeOptions {
  profile?: ProfileIdentity;
  silent?: boolean;
  errorCode?: "ELEMENT_COVERED" | "ELEMENT_DISABLED";
}

/** A fake extension that answers every command with { echo: tool } and reconnects every 500 ms. */
function fakeExtension(port: number, opts: FakeOptions = {}): FakeExtension {
  const commands: CommandMessage[] = [];
  let ws: WebSocket | null = null;
  let ready = false;
  let stopped = false;
  const connect = () => {
    if (stopped) return;
    ws = new WebSocket(`ws://127.0.0.1:${port}`, { origin: EXT_ORIGIN });
    ws.on("error", () => {});
    ws.on("open", () => ws!.send(JSON.stringify(hello(opts.profile ?? A))));
    ws.on("message", (raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "welcome") ready = true;
      if (msg.type === "command") commands.push(msg);
      if (msg.type === "command" && !opts.silent) {
        const cmd = msg as CommandMessage;
        const result = opts.errorCode
          ? { type: "result", id: cmd.id, ok: false, error: { code: opts.errorCode, message: "Cannot click" } }
          : { type: "result", id: cmd.id, ok: true, data: { echo: cmd.tool } };
        ws!.send(JSON.stringify(result));
      }
    });
    ws.on("close", () => {
      ready = false;
      setTimeout(connect, 500);
    });
  };
  connect();
  return {
    stop() {
      stopped = true;
      ws?.close();
    },
    connected: () => ready,
    commands,
    reply: (id, data) => ws!.send(JSON.stringify({ type: "result", id, ok: true, data })),
  };
}

describe("bridge", () => {
  const cleanups: Array<() => unknown> = [];
  afterEach(async () => {
    for (const fn of cleanups.splice(0).reverse()) await fn();
  });

  async function owner(port: number, extra: Partial<Parameters<typeof createBridge>[0]> = {}): Promise<Bridge> {
    const b = createBridge({ port, token: TOKEN, extensionId: EXT_ID, ...extra });
    cleanups.push(() => b.close());
    await b.start();
    return b;
  }
  function ext(port: number, opts?: FakeOptions): FakeExtension {
    const e = fakeExtension(port, opts);
    cleanups.push(() => e.stop());
    return e;
  }

  it("a. rejects a foreign Origin with 403", async () => {
    const port = await freePort();
    await owner(port);
    expect(await probe(port, { origin: "https://evil.com", hello: { type: "hello", role: "extension", token: TOKEN } })).toBe(
      "http 403",
    );
  });

  it("b. closes an extension with a wrong token with 4401", async () => {
    const port = await freePort();
    await owner(port);
    expect(await probe(port, { origin: EXT_ORIGIN, hello: { type: "hello", role: "extension", token: "b".repeat(64) } })).toBe(
      "close 4401",
    );
  });

  it("c. closes the extension Origin claiming role relay with 4401", async () => {
    const port = await freePort();
    await owner(port);
    expect(await probe(port, { origin: EXT_ORIGIN, hello: { type: "hello", role: "relay", token: TOKEN } })).toBe("close 4401");
  });

  it("d. closes a connection without Origin claiming role extension with 4401", async () => {
    const port = await freePort();
    await owner(port);
    expect(await probe(port, { hello: { type: "hello", role: "extension", token: TOKEN } })).toBe("close 4401");
  });

  it("e. closes a connection that never says hello with 4401", async () => {
    const port = await freePort();
    await owner(port, { helloTimeoutMs: 200 });
    expect(await probe(port, { origin: EXT_ORIGIN, hello: null })).toBe("close 4401");
  });

  it("f. owner forwards commands to the extension", async () => {
    const port = await freePort();
    const b = await owner(port);
    expect(b.role).toBe("owner");
    const e = ext(port);
    await waitFor(() => e.connected());
    expect(await b.send("list_tabs", {})).toEqual({ echo: "list_tabs" });
  });

  it("g. owner without extension rejects with NOT_CONNECTED", async () => {
    const port = await freePort();
    const b = await owner(port);
    const err = (await b.send("list_tabs", {}).catch((e) => e)) as ToolError;
    expect(err).toBeInstanceOf(ToolError);
    expect(err.code).toBe("NOT_CONNECTED");
  });

  it("h. a second bridge on the same port becomes a relay through the owner", async () => {
    const port = await freePort();
    await owner(port);
    const e = ext(port);
    await waitFor(() => e.connected());
    const relay = await owner(port);
    expect(relay.role).toBe("relay");
    expect(await relay.send("read_page", {})).toEqual({ echo: "read_page" });
  });

  it.each(["ELEMENT_COVERED", "ELEMENT_DISABLED"] as const)("preserves %s through the owner and relay", async (code) => {
    const port = await freePort();
    const first = await owner(port);
    const e = ext(port, { errorCode: code });
    await waitFor(() => e.connected());
    const relay = await owner(port);
    for (const bridge of [first, relay]) {
      const error = await bridge.send("click", { index: 1 }).catch((err) => err);
      expect(error).toBeInstanceOf(ToolError);
      if (!(error instanceof ToolError)) throw new Error("Expected ToolError");
      expect(error.code).toBe(code);
      expect(error.detail).toBe("Cannot click");
    }
  });

  it("i. the relay takes over when the owner goes away", async () => {
    const port = await freePort();
    const first = await owner(port);
    const e = ext(port);
    await waitFor(() => e.connected());
    const second = await owner(port);
    expect(second.role).toBe("relay");
    await first.close();
    await waitFor(() => second.role === "owner", 3000);
    await waitFor(() => e.connected(), 3000);
    expect(await second.send("list_tabs", {})).toEqual({ echo: "list_tabs" });
  });

  it("j. a command the extension never answers rejects with TIMEOUT", async () => {
    const port = await freePort();
    const b = await owner(port, { commandTimeoutMs: 300 });
    const e = ext(port, { silent: true });
    await waitFor(() => e.connected());
    const err = (await b.send("list_tabs", {}).catch((x) => x)) as ToolError;
    expect(err).toBeInstanceOf(ToolError);
    expect(err.code).toBe("TIMEOUT");
  });

  it("k. a relay whose token is refused fails the command instead of hanging", async () => {
    const port = await freePort();
    await owner(port);
    const relay = createBridge({ port, token: "b".repeat(64), extensionId: EXT_ID, commandTimeoutMs: 1500, log: () => {} });
    cleanups.push(() => relay.close());
    void relay.start();
    const started = Date.now();
    const err = (await relay.send("list_tabs", {}).catch((e) => e)) as ToolError;
    expect(err).toBeInstanceOf(ToolError);
    expect(err.code).toBe("NOT_CONNECTED");
    expect(err.message).toMatch(/token/i);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("l. a port held by a process that never answers fails the command instead of hanging", async () => {
    const port = await freePort();
    // Accepts and reads, but never answers the WebSocket upgrade.
    const mute = createServer((s) => s.resume());
    await new Promise<void>((r) => mute.listen(port, "127.0.0.1", () => r()));
    cleanups.push(() => new Promise<void>((r) => mute.close(() => r())));
    const b = createBridge({ port, token: TOKEN, extensionId: EXT_ID, commandTimeoutMs: 1500, log: () => {} });
    cleanups.push(() => b.close());
    void b.start();
    const started = Date.now();
    const err = (await b.send("list_tabs", {}).catch((e) => e)) as ToolError;
    expect(err).toBeInstanceOf(ToolError);
    expect(err.code).toBe("NOT_CONNECTED");
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it("m. rejects a simultaneous duplicate UUID without evicting the authenticated socket", async () => {
    const port = await freePort();
    const b = await owner(port, { commandTimeoutMs: 10_000 });
    const first = ext(port, { silent: true });
    await waitFor(() => first.connected());
    const pendingCall = b.send("list_tabs", {}).catch((e) => e);
    await waitFor(() => first.commands.length === 1);
    expect(await probe(port, { origin: EXT_ORIGIN, hello: hello(A) })).toBe("close 1008");
    first.reply(first.commands[0]!.id, "original");
    expect(await pendingCall).toBe("original");
  });

  it("rejects authenticated legacy peers, invalid identities and a legacy upstream", async () => {
    const port = await freePort();
    const first = await owner(port);
    expect(await probe(port, { origin: EXT_ORIGIN, hello: { type: "hello", role: "extension", token: TOKEN } })).toBe("close 4406");
    expect(await probe(port, { hello: { type: "hello", role: "relay", token: TOKEN } })).toBe("close 4406");
    expect(await probe(port, { origin: EXT_ORIGIN, hello: hello({ ...A, code: B.code }) })).toBe("close 4401");
    await expect(first.send("list_tabs", {})).rejects.toMatchObject({ code: "PROTOCOL_MISMATCH", detail: /update both/i });
    await first.close();
    const legacy = new WebSocketServer({ port, host: "127.0.0.1" });
    legacy.on("connection", (ws) => ws.on("message", () => ws.send(JSON.stringify({ type: "welcome" }))));
    cleanups.push(() => new Promise<void>((resolve) => legacy.close(() => resolve())));
    const relay = createBridge({ port, token: TOKEN, extensionId: EXT_ID, commandTimeoutMs: 1500 });
    cleanups.push(() => relay.close());
    await expect(relay.send("list_tabs", {})).rejects.toMatchObject({ code: "PROTOCOL_MISMATCH", detail: /update both/i });
  });

  it("discovers profiles locally and through a relay without exposing extra hello fields", async () => {
    const port = await freePort();
    const first = await owner(port);
    const relay = await owner(port);
    expect(typeof first.listProfiles).toBe("function");
    const profile = { ...A, extra: TOKEN };
    const a = ext(port, { profile });
    const b = ext(port, { profile: B });
    await waitFor(() => a.connected() && b.connected());
    for (const client of [first, relay]) {
      expect(await client.listProfiles()).toEqual(expect.arrayContaining([A, B]));
    }
    expect([...a.commands, ...b.commands]).toEqual([]);
  });

  it("routes two sessions to profiles with the same native tab number, ignoring replies on the wrong socket", async () => {
    const port = await freePort();
    const first = await owner(port);
    const relay = await owner(port);
    expect(typeof relay.sendTo).toBe("function");
    const a = ext(port, { silent: true });
    const b = ext(port, { profile: B, silent: true });
    await waitFor(() => a.connected() && b.connected());
    const direct = first.sendTo(selectionA, "read_page", { tabId: "opaque" });
    const forwarded = relay.sendTo(selectionB, "read_page", { tabId: "opaque" });
    await waitFor(() => a.commands.length === 1 && b.commands.length === 1);
    const ca = a.commands[0]!;
    const cb = b.commands[0]!;
    expect(ca).toMatchObject({ ...selectionA, args: { tabId: "opaque" }, sessionId: expect.any(String) });
    expect(cb).toMatchObject({ ...selectionB, args: { tabId: "opaque" }, sessionId: expect.any(String) });
    expect(ca.sessionId).not.toBe(cb.sessionId);
    a.reply(cb.id, "wrong relay");
    b.reply(ca.id, "wrong direct");
    // A round trip on each connection ensures both forged replies arrived first.
    const barrierA = first.sendTo(selectionA, "list_tabs", {});
    const barrierB = relay.sendTo(selectionB, "list_tabs", {});
    await waitFor(() => a.commands.length === 2 && b.commands.length === 2);
    a.reply(a.commands[1]!.id, "ok");
    b.reply(b.commands[1]!.id, "ok");
    await Promise.all([barrierA, barrierB]);
    a.reply(ca.id, { native: 42, page: "A" });
    b.reply(cb.id, { native: 42, page: "B" });
    expect(await Promise.all([direct, forwarded])).toEqual([{ native: 42, page: "A" }, { native: 42, page: "B" }]);
  });

  it("fails only pending requests to the disconnected socket and never replays on reconnect", async () => {
    const port = await freePort();
    const first = await owner(port);
    const relay = await owner(port);
    expect(typeof relay.sendTo).toBe("function");
    const a = ext(port, { silent: true });
    const b = ext(port, { profile: B, silent: true });
    await waitFor(() => a.connected() && b.connected());
    const dropped = [first, relay].map((client) =>
      expect(client.sendTo(selectionA, "click", { index: 1 })).rejects.toMatchObject({ code: "NOT_CONNECTED" }));
    const unaffected = relay.sendTo(selectionB, "list_tabs", {});
    await waitFor(() => a.commands.length === 2 && b.commands.length === 1);
    a.stop();
    await Promise.all(dropped);
    await expect(relay.sendTo(selectionA, "list_tabs", {})).rejects.toMatchObject({ code: "PROFILE_NOT_FOUND" });
    b.reply(b.commands[0]!.id, "unaffected");
    expect(await unaffected).toBe("unaffected");
    const again = ext(port);
    await waitFor(() => again.connected());
    expect(await relay.sendTo(selectionA, "list_tabs", {})).toEqual({ echo: "list_tabs" });
    expect(again.commands.map((c) => c.tool)).toEqual(["list_tabs"]);
    expect(b.commands).toHaveLength(1);
  });

  it("blocks colliding codes for direct and relayed commands while unrelated profiles work", async () => {
    const port = await freePort();
    const first = await owner(port);
    const relay = await owner(port);
    expect(typeof relay.sendTo).toBe("function");
    const a = ext(port);
    const other = ext(port, { profile: profileIdentity("aaaaaaaa-2222-4222-8222-222222222222") });
    const b = ext(port, { profile: B });
    await waitFor(() => a.connected() && other.connected() && b.connected());
    for (const client of [first, relay]) {
      await expect(client.sendTo(selectionA, "read_page", {})).rejects.toMatchObject({ code: "PROFILE_AMBIGUOUS" });
      expect(await client.sendTo(selectionB, "list_tabs", {})).toEqual({ echo: "list_tabs" });
    }
    expect([...a.commands, ...other.commands]).toEqual([]);
  });

  it("retains session identity and destination through relay promotion", async () => {
    const port = await freePort();
    const first = await owner(port);
    const relay = await owner(port);
    expect(typeof relay.sendTo).toBe("function");
    const a = ext(port);
    const b = ext(port, { profile: B });
    await waitFor(() => a.connected() && b.connected());
    await relay.sendTo(selectionB, "list_tabs", {});
    await first.close();
    await waitFor(async () => relay.role === "owner" && (await relay.listProfiles()).length === 2);
    await relay.sendTo(selectionB, "list_tabs", {});
    expect(b.commands).toHaveLength(2);
    expect(b.commands[1]).toMatchObject({ ...selectionB, sessionId: b.commands[0]!.sessionId });
    expect(a.commands).toEqual([]);
  });

  it("pins the sole profile even after a different profile takes its short code", async () => {
    const port = await freePort();
    const client = await owner(port);
    const a = ext(port);
    await waitFor(a.connected);
    await client.send("list_tabs", {});
    expect(a.commands[0]?.profileId).toBe(A.id);
    a.stop();
    await waitFor(async () => !(await client.listProfiles()).length);
    const replacement = ext(port, { profile: profileIdentity("aaaaaaaa-2222-4222-8222-222222222222") });
    await waitFor(replacement.connected);
    await expect(client.send("list_tabs", {})).rejects.toMatchObject({ code: "PROFILE_NOT_FOUND" });
    expect(replacement.commands).toEqual([]);
  });

  it("selects independently, keeps pending commands pinned and retains the choice after promotion", async () => {
    const port = await freePort();
    const first = await owner(port);
    const relay = await owner(port);
    const a = ext(port, { silent: true });
    const b = ext(port, { profile: B });
    await waitFor(() => a.connected() && b.connected());
    await expect(first.send("list_tabs", {})).rejects.toMatchObject({ code: "PROFILE_REQUIRED" });
    await expect(relay.send("list_profiles", {})).resolves.toEqual(expect.arrayContaining([{ code: A.code }, { code: B.code }]));
    await expect(Promise.all([
      first.send("select_profile", { code: A.code }),
      relay.send("select_profile", { code: B.code }),
    ])).resolves.toEqual([{ code: A.code }, { code: B.code }]);
    const pending = first.send("read_page", {});
    await waitFor(() => a.commands.length === 1);
    await relay.send("list_tabs", {});
    await first.send("select_profile", { code: B.code });
    await first.send("list_tabs", {});
    expect(b.commands[0]!.sessionId).not.toBe(b.commands[1]!.sessionId);
    a.reply(a.commands[0]!.id, "original");
    expect(await pending).toBe("original");
    await first.send("select_profile", { code: A.code });
    const back = first.send("list_tabs", {});
    await waitFor(() => a.commands.length === 2);
    a.reply(a.commands[1]!.id, "back");
    await back;
    expect(a.commands[1]!.selectionId).not.toBe(a.commands[0]!.selectionId);
    await first.close();
    await waitFor(async () => relay.role === "owner" && (await relay.listProfiles()).length === 2);
    await relay.send("list_tabs", {});
    expect(b.commands[2]).toMatchObject({ selectionId: b.commands[0]!.selectionId, sessionId: b.commands[0]!.sessionId });
  });

  it("rejects unknown and ambiguous codes without dispatch", async () => {
    const port = await freePort();
    const client = await owner(port);
    const a = ext(port);
    const other = ext(port, { profile: profileIdentity("aaaaaaaa-2222-4222-8222-222222222222") });
    await waitFor(() => a.connected() && other.connected());
    await expect(client.send("select_profile", { code: B.code })).rejects.toMatchObject({ code: "PROFILE_NOT_FOUND" });
    await expect(client.send("select_profile", { code: A.code })).rejects.toMatchObject({ code: "PROFILE_AMBIGUOUS" });
    expect([...a.commands, ...other.commands]).toEqual([]);
  });

  it("n. closes an unauthenticated connection that sends a large first frame", async () => {
    const port = await freePort();
    await owner(port);
    const result = await new Promise<string>((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      const started = Date.now();
      ws.on("error", () => {});
      ws.on("open", () => ws.send("x".repeat(5000)));
      ws.on("close", (code) => resolve(`${code} ${Date.now() - started < 1000 ? "fast" : "slow"}`));
    });
    expect(result).toBe("4401 fast");
  });

  it("o. once the token is refused, commands fail fast even with a long timeout", async () => {
    const port = await freePort();
    await owner(port);
    const relay = createBridge({ port, token: "c".repeat(64), extensionId: EXT_ID, commandTimeoutMs: 30_000, log: () => {} });
    cleanups.push(() => relay.close());
    void relay.start();
    const started = Date.now();
    const err = (await relay.send("list_tabs", {}).catch((e) => e)) as ToolError;
    expect(err.code).toBe("NOT_CONNECTED");
    expect(err.message).toMatch(/token/i);
    expect(Date.now() - started).toBeLessThan(4000);
  });
});
