import { expect, it } from "vitest";
// @ts-expect-error Plain Electron module.
import { tools, instructions, validate } from "../../desktop/tools.cjs";

type Tool = { name: string, description: string, inputSchema: { properties: Record<string, { description?: string }>, required: string[] } };

it("describes every tool and parameter without combinators that some clients reject", () => {
  expect(new Set(tools.map((tool: Tool) => tool.name)).size).toBe(tools.length);
  for (const { name, description, inputSchema } of tools as Tool[]) {
    expect(name).toMatch(/^[a-z_]+$/);
    expect(description.length).toBeGreaterThan(20);
    for (const key of inputSchema.required) expect(inputSchema.properties).toHaveProperty(key);
    for (const property of Object.values(inputSchema.properties)) expect(property.description).toBeTruthy();
    expect(JSON.stringify(inputSchema)).not.toMatch(/oneOf|anyOf|allOf|\$ref/);
  }
});

it("mentions only tools and parameters that exist", () => {
  const known = new Set(["view", ...tools.flatMap((tool: Tool) => [tool.name, ...Object.keys(tool.inputSchema.properties)])]);
  const words = [instructions, ...tools.map((tool: Tool) => tool.description)].join("\n").match(/\b[a-z]+_[a-z_]+\b/g) ?? [];
  for (const word of words) expect(known, word).toContain(word);
});

it.each([
  ["list_windows", {}], ["list_windows", { app: "chrome" }], ["list_displays", {}],
  ["screenshot", {}], ["screenshot", { window: 7, query: "Salvar|Save", wait_ms: 500 }], ["screenshot", { display: 2 }],
  ["open_app", { name: "Calculadora" }], ["open_app", { url: "https://example.com/a?b=1" }],
  ["click", { view: 1, element: 0 }], ["click", { view: 1, x: 0, y: 5, button: "right", count: 2, modifiers: ["ctrl"], foreground: true }],
  ["type_text", { view: 1, text: "olá\nmundo" }], ["set_value", { view: 1, element: 3, value: "" }],
  ["press_keys", { view: 1, keys: ["ctrl", "s"] }], ["scroll", { view: 1, direction: "down" }],
  ["drag", { view: 1, from_x: 0, from_y: 0, to_x: 9, to_y: 9 }], ["menu", { view: 1, path: ["Arquivo", "Salvar"] }],
  ["hover", { view: 1, x: 1, y: 1, foreground: true }], ["focus_window", { window: 5 }],
])("accepts %s %j", (name, args) => expect(validate(name, args)).toBeUndefined());

it.each([
  ["computer", {}], ["get_window_state", {}], ["__proto__", {}], [undefined, {}],
  ["screenshot", null], ["screenshot", []], ["screenshot", { window: 1, display: 1 }], ["screenshot", { path: "/tmp/a" }],
  ["screenshot", { display: 1, query: "a" }], ["screenshot", { window: 0 }], ["screenshot", { window: 1.5 }], ["screenshot", { wait_ms: 60000 }],
  ["open_app", {}], ["open_app", { name: "a", url: "https://a.com" }], ["open_app", { name: "C:\\Windows\\cmd.exe" }],
  ["open_app", { name: "a\u0000b" }], ["open_app", { url: "file:///etc/passwd" }], ["open_app", { url: "javascript:alert(1)" }],
  ["open_app", { url: "https://user:pass@example.com" }],
  ["click", { view: 1 }], ["click", { view: 1, x: 3 }], ["click", { view: 1, element: 1, x: 1, y: 1 }], ["click", { element: 1 }],
  ["click", { view: 1, element: 1, count: 4 }], ["click", { view: 1, element: 1, button: "back" }], ["click", { view: 1, x: -1, y: 0 }],
  ["type_text", { view: 1, text: "" }], ["type_text", { view: 1, text: "a".repeat(10001) }],
  ["press_keys", { view: 1, keys: [] }], ["press_keys", { view: 1, keys: "ctrl+s" }], ["menu", { view: 1, path: [""] }],
  ["scroll", { view: 1, direction: "sideways" }], ["set_value", { view: 1, value: "x" }], ["focus_window", {}],
])("rejects %s %j", (name, args) => expect(validate(name as string, args)).toMatch(/inválida|desconhecida/));

it("never echoes the rejected content", () => {
  const reason = validate("click", { view: 1, element: 1, ["senha123"]: "segredo" });
  expect(reason).toContain("parâmetro desconhecido");
  expect(reason).not.toMatch(/senha123|segredo/);
});
