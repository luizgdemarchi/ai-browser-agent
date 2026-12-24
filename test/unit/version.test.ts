import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const read = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const { version } = read("desktop/package.json");

it.each([
  "package.json", "package-lock.json", "desktop/package-lock.json",
  "integrations/texugueiro/.claude-plugin/plugin.json",
  "integrations/texugueiro/.codex-plugin/plugin.json",
  "integrations/texugueiro-ssh/.claude-plugin/plugin.json",
])("%s has the version of the application", file => {
  const manifest = read(file);
  expect(manifest.version, `${file} must be ${version}; bump every manifest together`).toBe(version);
  if (manifest.packages) expect(manifest.packages[""].version).toBe(version);
});
