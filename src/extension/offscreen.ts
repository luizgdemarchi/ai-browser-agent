// Holds the WebSocket to the local MCP server. The offscreen document is not suspended
// like the service worker, so the link survives; each command wakes the worker up.
import {
  CLOSE_INCOMPATIBLE, CLOSE_UNAUTHORIZED, isCommandMessage, isWelcomeMessage,
  PROTOCOL_VERSION, UPDATE_REQUIRED, type ProfileIdentity,
} from "../shared/protocol.js";

const FIRST_RETRY_MS = 1000;
const RETRY_MS = 2000;

let socket: WebSocket | null = null;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let generation = 0;

function report(connected: boolean, closeCode?: number): void {
  chrome.runtime.sendMessage({
    type: "connection", connected, connectionLost: closeCode !== undefined,
    authFailed: closeCode === CLOSE_UNAUTHORIZED, incompatible: closeCode === CLOSE_INCOMPATIBLE,
  }).catch(() => {});
}

function scheduleRetry(delay: number): void {
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = setTimeout(() => void connect(), delay);
}

async function connect(): Promise<void> {
  const myGeneration = ++generation;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  if (socket) {
    socket.onclose = null;
    socket.close();
    socket = null;
  }

  let settings: { token: string; port: number; profile: ProfileIdentity };
  try {
    settings = await chrome.runtime.sendMessage({ type: "get-settings" });
  } catch {
    // The service worker may be restarting; try again soon.
    if (myGeneration === generation) scheduleRetry(FIRST_RETRY_MS);
    return;
  }
  if (myGeneration !== generation) return;
  const { token, port, profile } = settings;
  if (!token) {
    report(false);
    scheduleRetry(RETRY_MS);
    return;
  }

  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  socket = ws;
  let welcomed = false;

  ws.onopen = () => ws.send(JSON.stringify({
    type: "hello", role: "extension", version: PROTOCOL_VERSION, token, profile,
  }));
  ws.onmessage = async (event) => {
    if (socket !== ws || ws.readyState !== WebSocket.OPEN) return;
    let msg: unknown;
    try {
      msg = JSON.parse(String(event.data));
    } catch {
      ws.close(CLOSE_INCOMPATIBLE, UPDATE_REQUIRED);
      return;
    }
    if (!welcomed && isWelcomeMessage(msg)) {
      welcomed = true;
      report(true);
      return;
    }
    if (!welcomed || !isCommandMessage(msg)) {
      ws.close(CLOSE_INCOMPATIBLE, UPDATE_REQUIRED);
      return;
    }
    let result: unknown;
    try {
      result = await chrome.runtime.sendMessage(msg);
    } catch (error) {
      result = { ok: false, error: { code: "NOT_CONNECTED", message: `Extension error: ${String(error)}` } };
    }
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "result", id: msg.id, ...(result as object) }));
  };
  ws.onclose = (event) => {
    if (socket !== ws) return;
    socket = null;
    report(false, event.code);
    // 1 s after losing a working link, then every 2 s.
    scheduleRetry(welcomed ? FIRST_RETRY_MS : RETRY_MS);
  };
}

chrome.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "settings-changed") {
    report(false);
    void connect();
  }
});

void connect();
