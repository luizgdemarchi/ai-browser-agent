import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { basename } from "node:path";
import { expect, it, vi } from "vitest";

const { openPanel } = createRequire(import.meta.url)("../../desktop/live-panel.cjs");

it.each([true, false])("loads the local voice panel and scopes stop to its window (dark=%s)", async dark => {
  const stop = vi.fn();
  const cancel = vi.fn();
  const ipc = new EventEmitter();
  const loadURL = vi.fn(async (_url: string) => {});
  class BrowserWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { ipc, executeJavaScript: vi.fn(async () => {}) });
    constructor({ webPreferences }: { webPreferences: { preload: string } }) {
      super();
      expect(webPreferences).toMatchObject({ sandbox: true, contextIsolation: true, nodeIntegration: false });
      expect(basename(webPreferences.preload)).toBe("panel-preload.cjs");
    }
    loadURL = loadURL;
    setMenu() {}
    setContentProtection() {}
    showInactive() {}
  }
  const screen = { getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 390, height: 600 } }) };
  await openPanel({ BrowserWindow, screen, nativeTheme: { shouldUseDarkColors: dark } },
    ["Diagnóstico"], cancel, stop, process.cwd());
  const html = decodeURIComponent(loadURL.mock.calls[0][0]);
  expect(html).toContain(`data-tema="${dark ? "escuro" : "claro"}"`);
  expect(html).toContain("data:font/woff2;base64,");
  expect(html).toContain("Parar tudo");
  expect(stop).not.toHaveBeenCalled();
  ipc.emit("pata:stop");
  expect(stop).toHaveBeenCalledOnce();
  expect(cancel).not.toHaveBeenCalled();
});
