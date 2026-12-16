// WebSocket bridge between MCP servers and the extension.
// The first server to bind the port is the owner: the extension connects to it, and any
// other server connects to it as a relay and forwards its commands. When the owner goes
// away, a relay takes the port over.
import { randomUUID, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import WebSocket, { WebSocketServer } from "ws";
import {
  CLOSE_INCOMPATIBLE,
  CLOSE_UNAUTHORIZED,
  PROTOCOL_VERSION,
  UPDATE_REQUIRED,
  isCommandMessage,
  isErrorCode,
  isHelloMessage,
  isListProfilesMessage,
  isProfileIdentity,
  isWelcomeMessage,
  profileIdentity,
  ToolError,
  type BrowserToolName,
  type CommandContext,
  type CommandMessage,
  type ListProfilesMessage,
  type ProfileIdentity,
  type ResultMessage,
  type Role,
  type ToolName,
} from "../shared/protocol.js";

export interface BridgeOptions {
  port: number;
  token: string;
  extensionId: string;
  helloTimeoutMs?: number;
  commandTimeoutMs?: number;
  log?: (message: string) => void;
}

type Selection = Pick<CommandContext, "profileId" | "selectionId">;

export interface Bridge {
  readonly role: "owner" | "relay" | "idle";
  start(): Promise<void>;
  listProfiles(): Promise<ProfileIdentity[]>;
  sendTo(selection: Selection, tool: BrowserToolName, args: Record<string, unknown>): Promise<unknown>;
  send(tool: ToolName, args: Record<string, unknown>): Promise<unknown>;
  close(): Promise<void>;
}

interface Pending {
  resolve(data: unknown): void;
  reject(error: ToolError): void;
  timer: NodeJS.Timeout;
  /** The socket the command went out on. */
  socket: WebSocket;
  /** If forwarded by the owner, the socket that requested the command. */
  relay?: WebSocket;
}

const RELAY_RETRY_MS = 300;
const REFUSED_RETRY_MS = 2000;
const HANDSHAKE_TIMEOUT_MS = 3000;
/** Largest frame accepted before authentication; a hello is far smaller. */
const MAX_HELLO_BYTES = 4096;

function tokensMatch(given: unknown, expected: string): boolean {
  if (typeof given !== "string") return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function parse(raw: WebSocket.RawData): Record<string, unknown> | null {
  try {
    const value = JSON.parse(String(raw));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

function rawLength(raw: WebSocket.RawData): number {
  if (Array.isArray(raw)) return raw.reduce((n, b) => n + b.length, 0);
  return raw instanceof ArrayBuffer ? raw.byteLength : raw.length;
}

function toError(result: Extract<ResultMessage, { ok: false }>): ToolError {
  const code = isErrorCode(result.error?.code) ? result.error.code : "TIMEOUT";
  return new ToolError(code, String(result.error?.message ?? "Unknown error."));
}

export function createBridge(options: BridgeOptions): Bridge {
  const { port, token, extensionId } = options;
  const helloTimeoutMs = options.helloTimeoutMs ?? 3000;
  const commandTimeoutMs = options.commandTimeoutMs ?? 35_000;
  const log = options.log ?? ((m: string) => process.stderr.write(`[ai-browser] ${m}\n`));
  const extensionOrigin = `chrome-extension://${extensionId}`;
  // The stdio process keeps its identity through owner changes and relay reconnects.
  const sessionId = randomUUID();
  let selection: Selection | undefined;

  let role: Bridge["role"] = "idle";
  let closed = false;

  // Owner state.
  let http: Server | null = null;
  let wss: WebSocketServer | null = null;
  const extensions = new Map<string, WebSocket>();
  let legacyExtension = false;

  // Relay state.
  let upstream: WebSocket | null = null;
  let upstreamReady = false;
  let connecting: Promise<void> | null = null;
  /** Set while the owner keeps refusing our token. */
  let tokenRefused = false;
  let legacyOwner = false;
  /** Relay socket still in its handshake. */
  let dialing: WebSocket | null = null;

  // Commands sent by this server, in either role.
  const pending = new Map<string, Pending>();

  function failPending(error: ToolError, socket?: WebSocket): void {
    for (const [id, p] of pending) {
      if (socket && p.socket !== socket && p.relay !== socket) continue;
      clearTimeout(p.timer);
      p.reject(error);
      pending.delete(id);
    }
  }

  function settle(socket: WebSocket, msg: Record<string, unknown>): void {
    if (msg.type !== "result" || typeof msg.id !== "string" || typeof msg.ok !== "boolean") return;
    const p = pending.get(msg.id);
    if (!p || p.socket !== socket) return;
    const result = msg as unknown as ResultMessage;
    clearTimeout(p.timer);
    pending.delete(msg.id);
    if (result.ok) p.resolve(result.data);
    else p.reject(toError(result));
  }

  // ---------- Owner ----------

  function expectedRole(req: IncomingMessage): Role | null {
    const origin = req.headers.origin;
    if (origin === undefined) return "relay";
    if (origin === extensionOrigin) return "extension";
    return null;
  }

  function mismatch(): ToolError {
    return new ToolError("PROTOCOL_MISMATCH", UPDATE_REQUIRED);
  }

  function profiles(): ProfileIdentity[] {
    if (!extensions.size && legacyExtension) throw mismatch();
    return Array.from(extensions.keys(), profileIdentity);
  }

  function ambiguous(): ToolError {
    return new ToolError("PROFILE_AMBIGUOUS", "Several profiles share a code. Disconnect the duplicate before continuing.");
  }

  function destination(id: string): WebSocket {
    const socket = extensions.get(id);
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new ToolError("PROFILE_NOT_FOUND", "The selected profile is disconnected. Reconnect it or explicitly select another.");
    }
    const { code } = profileIdentity(id);
    if (profiles().some((p) => p.id !== id && p.code === code)) throw ambiguous();
    return socket;
  }

  function sendResult(socket: WebSocket, id: string, outcome: ToolError | { data: unknown }): void {
    if (socket.readyState !== WebSocket.OPEN) return;
    const message: ResultMessage =
      outcome instanceof ToolError
        ? { type: "result", id, ok: false, error: { code: outcome.code, message: outcome.detail } }
        : { type: "result", id, ok: true, data: outcome.data };
    socket.send(JSON.stringify(message));
  }

  async function onRelayMessage(relay: WebSocket, msg: Record<string, unknown>): Promise<void> {
    if (msg.type !== "command" || typeof msg.id !== "string") return;
    try {
      if (isListProfilesMessage(msg)) return sendResult(relay, msg.id, { data: profiles() });
      if (!isCommandMessage(msg)) throw mismatch();
      // Relays can reuse IDs. Only the owner generates IDs visible to extensions.
      const data = await request(destination(msg.profileId), { ...msg, id: randomUUID() }, relay);
      sendResult(relay, msg.id, { data });
    } catch (error) {
      sendResult(relay, msg.id, error instanceof ToolError ? error : notConnected());
    }
  }

  function onConnection(socket: WebSocket, req: IncomingMessage): void {
    const expected = expectedRole(req);
    let authed: Role | null = null;
    let profileId: string | undefined;
    const helloTimer = setTimeout(() => socket.close(CLOSE_UNAUTHORIZED, "hello timeout"), helloTimeoutMs);

    socket.on("message", (raw) => {
      if (socket.readyState !== WebSocket.OPEN) return;
      if (!authed && rawLength(raw) > MAX_HELLO_BYTES) {
        clearTimeout(helloTimer);
        socket.close(CLOSE_UNAUTHORIZED, "unauthorized");
        return;
      }
      const msg = parse(raw);
      if (!msg) return;
      if (!authed) {
        clearTimeout(helloTimer);
        if (msg.type !== "hello" || msg.role !== expected || !tokensMatch(msg.token, token)) {
          socket.close(CLOSE_UNAUTHORIZED, "unauthorized");
          return;
        }
        if (msg.version !== PROTOCOL_VERSION) {
          if (expected === "extension") legacyExtension = true;
          socket.close(CLOSE_INCOMPATIBLE, UPDATE_REQUIRED);
          return;
        }
        if (!isHelloMessage(msg)) {
          socket.close(CLOSE_UNAUTHORIZED, "unauthorized");
          return;
        }
        if (msg.role === "extension") {
          const { id, code } = msg.profile;
          if (extensions.has(id)) {
            socket.close(1008, "Profile already connected.");
            return;
          }
          legacyExtension = false;
          for (const [otherId, other] of extensions) {
            if (profileIdentity(otherId).code === code) failPending(ambiguous(), other);
          }
          profileId = id;
          extensions.set(id, socket);
          log("extension connected");
        }
        authed = msg.role;
        socket.send(JSON.stringify({ type: "welcome", version: PROTOCOL_VERSION }));
        return;
      }
      if (authed === "extension") settle(socket, msg);
      else void onRelayMessage(socket, msg);
    });

    socket.on("close", () => {
      clearTimeout(helloTimer);
      if (profileId && extensions.get(profileId) === socket) {
        extensions.delete(profileId);
        log("extension disconnected");
      }
      failPending(new ToolError("NOT_CONNECTED", "Connection lost. The action may already have occurred."), socket);
    });
    socket.on("error", () => {});
  }

  function tryOwn(): Promise<boolean> {
    return new Promise((resolve) => {
      const server = createServer((_req, res) => {
        res.writeHead(426).end();
      });
      const onError = (err: NodeJS.ErrnoException) => {
        server.close();
        if (err.code !== "EADDRINUSE") log(`could not listen on 127.0.0.1:${port}: ${err.message}`);
        resolve(false);
      };
      server.once("error", onError);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", onError);
        if (closed) {
          server.close();
          resolve(false);
          return;
        }
        http = server;
        wss = new WebSocketServer({
          server,
          maxPayload: 64 * 1024 * 1024,
          verifyClient: (info, cb) => {
            if (expectedRole(info.req)) cb(true);
            else cb(false, 403, "Forbidden");
          },
        });
        wss.on("connection", onConnection);
        role = "owner";
        log(`listening on 127.0.0.1:${port} (owner)`);
        resolve(true);
      });
    });
  }

  // ---------- Relay ----------

  function connectRelay(): Promise<boolean> {
    return new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        maxPayload: 64 * 1024 * 1024,
        handshakeTimeout: HANDSHAKE_TIMEOUT_MS,
      });
      dialing = ws;
      let settled = false;
      const welcomeTimer = setTimeout(() => ws.terminate(), HANDSHAKE_TIMEOUT_MS * 2);
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(welcomeTimer);
        if (dialing === ws) dialing = null;
        resolve(ok);
      };
      ws.on("open", () => ws.send(JSON.stringify({ type: "hello", role: "relay", version: PROTOCOL_VERSION, token })));
      ws.on("message", (raw) => {
        const msg = parse(raw);
        if (!msg || ws.readyState !== WebSocket.OPEN) return;
        if (msg.type === "welcome") {
          if (!isWelcomeMessage(msg)) {
            legacyOwner = true;
            ws.close(CLOSE_INCOMPATIBLE, UPDATE_REQUIRED);
            return;
          }
          tokenRefused = false;
          legacyOwner = false;
          upstream = ws;
          upstreamReady = true;
          role = "relay";
          log(`connected to the server on 127.0.0.1:${port} (relay)`);
          finish(true);
          return;
        }
        if (upstream === ws) settle(ws, msg);
      });
      ws.on("close", (code) => {
        if (code === CLOSE_INCOMPATIBLE) legacyOwner = true;
        if (code === CLOSE_UNAUTHORIZED) {
          if (!tokenRefused) log("the server on this port refused our token (different AI_BROWSER_HOME?)");
          tokenRefused = true;
        }
        if (upstream === ws) {
          upstream = null;
          upstreamReady = false;
          role = "idle";
          failPending(new ToolError("NOT_CONNECTED", "Lost the server connection. The action may already have occurred."), ws);
          if (!closed) void ensureConnected();
        }
        finish(false);
      });
      ws.on("error", () => {});
    });
  }

  /** Becomes owner if the port is free, else relay. Retries until one works or the bridge closes. */
  function ensureConnected(): Promise<void> {
    if (role === "owner" || (role === "relay" && upstreamReady)) return Promise.resolve();
    if (connecting) return connecting;
    connecting = (async () => {
      while (!closed) {
        if (await tryOwn()) {
          legacyOwner = false;
          tokenRefused = false;
          break;
        }
        if (closed) break;
        if (await connectRelay()) break;
        if (!closed) await new Promise((r) => setTimeout(r, tokenRefused || legacyOwner ? REFUSED_RETRY_MS : RELAY_RETRY_MS));
      }
    })().finally(() => {
      connecting = null;
    });
    return connecting;
  }

  // ---------- Commands ----------

  function notConnected(): ToolError {
    return new ToolError(
      "NOT_CONNECTED",
      "The browser extension is not connected. Open Chrome, check that the AI Browser Agent extension is installed and paired (see README).",
    );
  }

  function timeoutError(tool: string): ToolError {
    return new ToolError("TIMEOUT", `The browser did not answer ${tool} in ${Math.round(commandTimeoutMs / 1000)} s.`);
  }

  /** ensureConnected, but gives up with NOT_CONNECTED after `ms`. */
  async function connectedWithin(ms: number): Promise<void> {
    const refusedError = () =>
      new ToolError(
        "NOT_CONNECTED",
        `Another AI Browser Agent server owns port ${port} and refused this server's token. Make both use the same AI_BROWSER_HOME.`,
      );
    let timer: NodeJS.Timeout | undefined;
    let watcher: NodeJS.Timeout | undefined;
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        if (legacyOwner) return reject(mismatch());
        reject(
          tokenRefused
            ? refusedError()
            : new ToolError(
                "NOT_CONNECTED",
                `Could not reach or start the AI Browser Agent server on 127.0.0.1:${port}. Another program may be using the port; set AI_BROWSER_PORT.`,
              ),
        );
      }, ms);
      // A refused token will not fix itself while we wait: fail now.
      watcher = setInterval(() => {
        if (legacyOwner) reject(mismatch());
        if (tokenRefused) reject(refusedError());
      }, 100);
    });
    try {
      await Promise.race([ensureConnected(), deadline]);
    } finally {
      clearTimeout(timer);
      clearInterval(watcher);
    }
  }

  function request(target: WebSocket, command: CommandMessage | ListProfilesMessage, relay?: WebSocket): Promise<unknown> {
    if (target.readyState !== WebSocket.OPEN) throw notConnected();
    const { id, tool } = command;
    const message = JSON.stringify(command);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(timeoutError(tool));
      }, commandTimeoutMs + (role === "relay" ? 1000 : 0));
      pending.set(id, { resolve, reject, timer, socket: target, relay });
      target.send(message);
    });
  }

  async function listProfiles(): Promise<ProfileIdentity[]> {
    await connectedWithin(commandTimeoutMs);
    if (role === "owner") return profiles();
    if (!upstream) throw notConnected();
    const result = await request(upstream, { type: "command", id: randomUUID(), sessionId, tool: "list_profiles", args: {} });
    if (!Array.isArray(result) || !result.every(isProfileIdentity)) throw mismatch();
    return result;
  }

  async function sendTo(selection: Selection, tool: BrowserToolName, args: Record<string, unknown>): Promise<unknown> {
    const { profileId, selectionId } = selection;
    const command = { type: "command", id: randomUUID(), sessionId, profileId, selectionId, tool, args };
    if (!isCommandMessage(command)) throw mismatch();
    await connectedWithin(commandTimeoutMs);
    const target = role === "owner" ? destination(profileId) : upstream;
    if (!target) throw notConnected();
    return request(target, command);
  }

  // Resolve destinations in call order. Never wait for an in-flight browser action to finish.
  let selecting = Promise.resolve();
  async function choose(code?: string): Promise<Selection> {
    if (code === undefined && selection) return selection;
    const available = await listProfiles();
    const matches = code === undefined ? available : available.filter((profile) => profile.code === code);
    if (!matches.length) {
      if (code === undefined) throw notConnected();
      throw new ToolError("PROFILE_NOT_FOUND", "No connected profile matches this code. Call list_profiles.");
    }
    if (matches.length > 1) {
      if (code !== undefined || new Set(matches.map((p) => p.code)).size === 1) throw ambiguous();
      throw new ToolError("PROFILE_REQUIRED", "Call list_profiles and ask which code to use with select_profile.");
    }
    const profileId = matches[0]!.id;
    if (selection?.profileId !== profileId) selection = { profileId, selectionId: randomUUID() };
    return selection;
  }

  async function send(tool: ToolName, args: Record<string, unknown>): Promise<unknown> {
    if (tool === "list_profiles") return (await listProfiles()).map(({ code }) => ({ code }));
    const code = tool === "select_profile" ? String(args.code ?? "").trim().toUpperCase() : undefined;
    const destination = selecting.then(() => choose(code));
    selecting = destination.then(() => {}, () => {});
    const pinned = await destination;
    if (tool === "select_profile") return { code: profileIdentity(pinned.profileId).code };
    return sendTo(pinned, tool, args);
  }

  return {
    get role() {
      return role;
    },
    start: ensureConnected,
    listProfiles,
    sendTo,
    send,
    async close() {
      closed = true;
      failPending(new ToolError("NOT_CONNECTED", "The MCP server is shutting down."));
      dialing?.terminate();
      dialing = null;
      upstream?.close();
      upstream = null;
      upstreamReady = false;
      if (wss) {
        for (const client of wss.clients) client.terminate();
        await new Promise<void>((r) => wss!.close(() => r()));
      }
      if (http) await new Promise<void>((r) => http!.close(() => r()));
      wss = null;
      http = null;
      extensions.clear();
      role = "idle";
    },
  };
}
