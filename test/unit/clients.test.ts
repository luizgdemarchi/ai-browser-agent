import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
// @ts-expect-error Plain Electron module.
import { clients } from "../../desktop/clients.cjs";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "pata-clients-")); writeFileSync(join(root, "relay.cjs"), "code"); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("runs the relay with the installed application, so Windows and macOS need no Node.js", () => {
  const [claude, codex, other] = clients({ root, resources: root, platform: "win32", program: "C:\\Apps\\Pata\\pata-desktop.exe" });
  const start = `-- "C:\\Apps\\Pata\\pata-desktop.exe" "${join(root, "relay.cjs")}" desktop`;
  expect(claude.text).toBe("claude mcp add --env ELECTRON_RUN_AS_NODE=1 --scope user pata-desktop " + start);
  expect(codex.text).toBe("codex mcp add --env ELECTRON_RUN_AS_NODE=1 pata-desktop " + start);
  expect(JSON.parse(other.text).mcpServers["pata-desktop"]).toEqual({ command: "C:\\Apps\\Pata\\pata-desktop.exe",
    args: [join(root, "relay.cjs"), "desktop"], env: { ELECTRON_RUN_AS_NODE: "1" } });
});

it("copies the relay out of an AppImage, whose own path changes at every start", () => {
  const data = mkdtempSync(join(tmpdir(), "it's "));
  try {
    const [claude] = clients({ root: data, resources: root, platform: "linux" });
    expect(claude.text).toBe(`claude mcp add --scope user pata-desktop -- node '${join(data, "relay.cjs").replace("'", "'\\''")}' desktop`);
    expect(claude.detail).toContain("Node.js");
    expect(readFileSync(join(data, "relay.cjs"), "utf8")).toBe("code");
  } finally { rmSync(data, { recursive: true, force: true }); }
});
