import { afterEach, expect, it, vi } from "vitest";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { action, registerDesktop, runDesktop } from "../../src/server/desktop.js";

afterEach(() => vi.unstubAllEnvs());

it("keeps desktop tools off when disabled", () => {
  vi.stubEnv("AI_BROWSER_DESKTOP", "0");
  const server = new McpServer({ name: "test", version: "1" });
  const register = vi.spyOn(server, "registerTool");
  registerDesktop(server);
  expect(register).not.toHaveBeenCalled();
});

it("validates desktop input before dispatch", () => {
  expect(action.parse({ kind: "click", x: 3, y: 5 })).toMatchObject({ count: 1, button: "left" });
  expect(action.safeParse({ kind: "move", x: -1, y: 0 }).success).toBe(false);
  expect(action.safeParse({ kind: "type", text: "text\n" }).success).toBe(false);
  expect(action.safeParse({ kind: "keys", keys: [] }).success).toBe(false);
});

it("reports a missing interpreter without exposing input", async () => {
  vi.stubEnv("AI_BROWSER_PYTHON", "missing-python-aiba-test");
  const result = await runDesktop({ kind: "type", text: "private-content" });
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).not.toContain("private-content");
});
