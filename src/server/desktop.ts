import { execFile } from "node:child_process";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

const point = { x: z.number().int().nonnegative(), y: z.number().int().nonnegative() };
export const action = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("click"), ...point, button: z.enum(["left", "right", "middle"]).default("left"), count: z.int().min(1).max(2).default(1) }),
  z.object({ kind: z.literal("move"), ...point }),
  z.object({ kind: z.literal("scroll"), ...point, steps: z.int().min(-30).max(30) }),
  z.object({ kind: z.literal("type"), text: z.string().min(1).max(2000).regex(/^[^\x00-\x1f\x7f]+$/) }),
  z.object({ kind: z.literal("keys"), keys: z.array(z.string().regex(/^[a-z0-9_]{1,16}$/)).min(1).max(5) }),
]);

// Keep the helper inside the standalone plugin. User input travels only via stdin.
const helper = String.raw`
import sys, json, io, base64, contextlib
if sys.platform == "win32":
    import ctypes
    ctypes.windll.user32.SetProcessDPIAware()
from PIL import ImageGrab
a = json.load(sys.stdin)
kind = a["kind"]
if kind == "screen":
    image = ImageGrab.grab()
    if sys.platform == "darwin":
        import Quartz
        display = Quartz.CGMainDisplayID()
        image = image.resize((Quartz.CGDisplayPixelsWide(display), Quartz.CGDisplayPixelsHigh(display)))
    out = io.BytesIO()
    image.convert("RGB").save(out, "JPEG", quality=85)
    print(base64.b64encode(out.getvalue()).decode())
elif kind in ("click", "move", "scroll"):
    from pynput.mouse import Controller, Button
    mouse = Controller()
    mouse.position = (a["x"], a["y"])
    if kind == "click":
        mouse.click(Button[a["button"]], a["count"])
    elif kind == "scroll":
        mouse.scroll(0, a["steps"])
else:
    from pynput.keyboard import Controller, Key
    keyboard = Controller()
    if kind == "type":
        keyboard.type(a["text"])
    else:
        keys = [k if len(k) == 1 else Key[k] for k in a["keys"]]
        with contextlib.ExitStack() as stack:
            for key in keys:
                stack.enter_context(keyboard.pressed(key))
`;

export function runDesktop(input: z.output<typeof action> | { kind: "screen" }): Promise<CallToolResult> {
  const python = process.env.AI_BROWSER_PYTHON || (process.platform === "win32" ? "python" : "python3");
  return new Promise((resolve) => {
    const child = execFile(python, ["-X", "utf8", "-c", helper], {
      timeout: 15000, maxBuffer: 16 * 1024 * 1024, windowsHide: true,
    }, (error, stdout, stderr) => {
      if (error) {
        const reason = stderr.match(/ModuleNotFoundError: No module named '[\w.]+'/)?.[0]
          ?? "Check Python, Pillow, pynput, key names and graphical session permissions.";
        resolve({ isError: true, content: [{ type: "text", text: "Desktop failed. " + reason + " Check the screen before retrying." }] });
      } else {
        resolve({ content: [input.kind === "screen"
          ? { type: "image", mimeType: "image/jpeg", data: stdout.trim() }
          : { type: "text", text: "Input sent. Check desktop_screen for the result." }] });
      }
    });
    child.stdin?.on("error", () => {}); // Early interpreter exit is reported above.
    child.stdin?.end(JSON.stringify(input));
  });
}

export function registerDesktop(server: McpServer, run = runDesktop) {
  if (process.env.AI_BROWSER_DESKTOP === "0") return;
  let busy = false;
  async function execute(input: Parameters<typeof runDesktop>[0]): Promise<CallToolResult> {
    if (busy) return { isError: true, content: [{ type: "text", text: "Desktop busy." }] };
    busy = true;
    try { return await run(input); } finally { busy = false; }
  }
  server.registerTool("desktop_screen", {
    description: "Capture the whole primary desktop, including private windows. Independent of Chrome profile and extension permissions.",
    inputSchema: {},
  }, () => execute({ kind: "screen" }));
  server.registerTool("desktop_input", {
    description: "Control the real desktop. Verify focus and account first. Use screenshot pixels, positive scroll up, or keys like ['alt','tab'], ['cmd','space'], ['enter']. Never bypass browser restrictions.",
    inputSchema: { action },
  }, ({ action }) => execute(action));
}
