import { join } from "node:path";
import { expect, it } from "vitest";
// @ts-expect-error standalone installer without type declarations
import { target, verify, configuration } from "../../scripts/setup-desktop.mjs";

it.each([
  ["win32", "windows", "zip"],
  ["darwin", "darwin", "tar.gz"],
  ["linux", "linux", "tar.gz"],
])("selects both native packages for %s", (platform, os, extension) => {
  for (const [cpu, label] of [["x64", "x86_64"], ["arm64", "arm64"]]) {
    const pkg = target(platform, cpu);
    expect(pkg.name).toContain(`-${os}-${label}-cli.${extension}`);
    expect(pkg.sha256).toMatch(/^[a-f0-9]{64}$/);
    const folder = pkg.name.slice(0, -extension.length - 1);
    const paths = {
      windows: join(folder, "cua-driver.exe"),
      darwin: join(folder, "CuaDriver.app", "Contents", "MacOS", "cua-driver"),
      linux: "cua-driver",
    };
    expect(pkg.executable).toBe(paths[os as keyof typeof paths]);
  }
});

it("rejects unknown CPUs and tampered archives", () => {
  expect(() => target("win32", "ia32")).toThrow();
  expect(() => verify(Buffer.from("bad"), target("linux", "x64").sha256)).toThrow(/SHA-256/);
});

it("keeps native input separate from paired browser profiles", () => {
  const servers = configuration("/test folder/cua-driver").mcpServers;
  expect(servers["ai-desktop"]).toEqual({ command: "/test folder/cua-driver", args: ["mcp"] });
  expect(servers["ai-browser"].env.AI_BROWSER_DESKTOP).toBe("0");
});
