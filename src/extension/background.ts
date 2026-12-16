import { isCommandMessage, ToolError, type CommandMessage } from "../shared/protocol.js";
import { runTool } from "./actions.js";
import { detachAll } from "./cdp.js";
import { observeOwnership, queueCommand } from "./ownership.js";
import { getSettings, initializeProfile, setSession, updateBadge } from "./state.js";

observeOwnership();
const localProfile = initializeProfile();

async function ensureOffscreen(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  try {
    await chrome.offscreen.createDocument({
      url: "offscreen.html",
      reasons: [chrome.offscreen.Reason.WORKERS],
      justification: "Keep the connection to the local MCP server open.",
    });
  } catch (error) {
    if (!/single offscreen/i.test(String((error as Error)?.message))) throw error;
  }
}

type CommandResult = { ok: true; data: unknown } | { ok: false; error: { code: string; message: string } };

async function runCommand(command: CommandMessage): Promise<CommandResult> {
  const { tool, args, profileId, sessionId, selectionId } = command;
  const [profile, { enabled }] = await Promise.all([localProfile, getSettings()]);
  if (profileId !== profile.id) {
    return { ok: false, error: { code: "PROFILE_NOT_FOUND", message: "This command targets another profile." } };
  }
  if (!enabled) {
    return {
      ok: false,
      error: {
        code: "EXTENSION_OFF",
        message: "The user has turned the AI Browser Agent extension off. Ask them to turn it on in the extension popup.",
      },
    };
  }
  try {
    const { data, target } = await runTool(tool, args, { sessionId, profileId, selectionId });
    await setSession({ lastAction: { tool, target, at: Date.now() } });
    return { ok: true, data };
  } catch (error) {
    const e = error instanceof ToolError ? error : new ToolError("UNSUPPORTED_PAGE", String(error));
    return { ok: false, error: { code: e.code, message: e.detail } };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  switch (msg?.type) {
    case "get-settings":
      void Promise.all([getSettings(), localProfile]).then(([{ token, port }, profile]) =>
        sendResponse({ token, port, profile }),
      );
      return true;
    case "connection":
      void setSession({
        connected: !!msg.connected, authFailed: !!msg.authFailed,
        connectionLost: !!msg.connectionLost, incompatible: !!msg.incompatible,
      }).then(updateBadge);
      return;
    case "settings-changed":
      void (async () => {
        const { enabled } = await getSettings();
        if (!enabled) await detachAll();
        await ensureOffscreen();
        await updateBadge();
      })();
      return;
    case "command":
      if (!isCommandMessage(msg)) {
        sendResponse({ ok: false, error: { code: "PROTOCOL_MISMATCH", message: "Invalid browser command." } });
        return;
      }
      void queueCommand(msg, () => runCommand(msg)).then(sendResponse, () =>
        sendResponse({ ok: false, error: { code: "TAB_NOT_OWNED", message: "Unable to verify tab ownership." } }),
      );
      return true;
  }
});

chrome.runtime.onStartup.addListener(() => void ensureOffscreen());
chrome.runtime.onInstalled.addListener(() => void ensureOffscreen());
void ensureOffscreen();
void updateBadge();
