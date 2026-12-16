import { describe, expect, it } from "vitest";
import { z } from "zod";
import { createHandlers } from "../../src/server/tools.js";
import { TOOL_NAMES, ToolError } from "../../src/shared/protocol.js";

describe("MCP tool handlers", () => {
  it("requires opaque tab handles for resume and capture and preserves focus consent", () => {
    const handlers = createHandlers(async () => null);
    for (const name of ["screenshot", "resume_tab", "switch_tab", "close_tab"] as const) {
      const schema = z.object(handlers[name].schema);
      expect(schema.safeParse({ tabId: 1 }).success).toBe(false);
      expect(schema.safeParse({}).success).toBe(false);
      expect(schema.parse({ tabId: "opaque" })).toEqual({ tabId: "opaque" });
    }
    const consent = { tabId: "opaque", focusToken: "once" };
    expect(z.object(handlers.screenshot.schema).parse(consent)).toEqual(consent);
  });

  it("covers every tool", () => {
    expect(Object.keys(createHandlers(async () => null)).sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("returns screenshots as MCP image content", async () => {
    const handlers = createHandlers(async () => ({ tabId: 1, data: "iVBORw0K", mimeType: "image/png" }));
    const result = await handlers.screenshot.run({});
    expect(result.content).toEqual([{ type: "image", data: "iVBORw0K", mimeType: "image/png" }]);
    expect(result.isError).toBeFalsy();
  });

  it("returns other results as JSON text", async () => {
    const handlers = createHandlers(async (tool) => ({ echo: tool }));
    const result = await handlers.list_tabs.run({});
    expect(result.content).toEqual([{ type: "text", text: JSON.stringify({ echo: "list_tabs" }, null, 2) }]);
  });

  it("turns ToolError into an MCP error with the code prefix", async () => {
    const handlers = createHandlers(async () => {
      throw new ToolError("DOMAIN_BLOCKED", "bb.com.br is blocked.");
    });
    const result = await handlers.read_page.run({});
    expect(result).toEqual({ isError: true, content: [{ type: "text", text: "[DOMAIN_BLOCKED] bb.com.br is blocked." }] });
  });

  it("refuses navigate with both url and action", async () => {
    let called = false;
    const handlers = createHandlers(async () => {
      called = true;
      return null;
    });
    const result = await handlers.navigate.run({ url: "https://x.com", action: "back" });
    expect(result.isError).toBe(true);
    expect(called).toBe(false);
  });
  it("gives navigate argument errors a fixed code", async () => {
    const handlers = createHandlers(async () => null);
    const result = await handlers.navigate.run({});
    expect(result.isError).toBe(true);
    expect((result.content[0] as { text: string }).text).toMatch(/^\[[A-Z_]+\] /);
  });
});

it("reports the pause alongside an approved capture", async () => {
  const handlers = createHandlers(async () => ({ activated: true, data: "png" }));
  const result = await handlers.screenshot.run({ tabId: "opaque", focusToken: "once" });
  expect(result.content[1]).toMatchObject({ type: "text", text: expect.stringMatching(/paused/i) });
});
