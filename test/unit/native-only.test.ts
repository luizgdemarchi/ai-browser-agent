import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { expect, it } from "vitest";

const { tools } = createRequire(import.meta.url)("../../desktop/tools.cjs");
const names = new Set<string>(tools.map((tool: { name: string }) => tool.name));
const skills = ["integrations/texugueiro/skills/pata/SKILL.md", "integrations/texugueiro-ssh/skills/pata-remoto/SKILL.md"];
const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8" })
  .split("\n").filter(file => file && existsSync(file));

it("ships no browser extension, extension server or manual runtime dependency", () => {
  // Past cycle notes stay as a record. Everything else must be native only.
  const product = files.filter(file => /^(desktop|integrations|scripts|\.claude-plugin|\.github|test\/e2e|package)/.test(file) && !/\.(png|svg)$|package-lock\.json$/.test(file));
  const forbidden = /chrome\.(runtime|debugger|tabs|storage|scripting)|manifest_version|puppeteer|websocket|ai-browser|AI_BROWSER|local\/chrome|remote\/chrome|pynput|pillow|python3?\b/i;
  // The release notes tell people what to uninstall.
  expect(product.filter(file => file !== ".github/workflows/community.yml" && forbidden.test(readFileSync(file, "utf8")))).toEqual([]);
  expect(files.filter(file => /^(src|plugin|skills)\/|(^|\/)manifest\.json$|\.py$/.test(file))).toEqual([]);
});

it.each(skills)("%s only teaches tools, parameters and codes that exist", file => {
  const text = readFileSync(file, "utf8");
  const parameters = new Set(tools.flatMap((tool: { inputSchema: { properties: object } }) => Object.keys(tool.inputSchema.properties)));
  const source = files.filter(name => /^desktop\/[^/]+\.cjs$/.test(name)).map(name => readFileSync(name, "utf8")).join("\n");
  for (const [, word] of text.matchAll(/`([a-z][a-z_]*)`/g))
    expect(names.has(word) || parameters.has(word), word).toBe(true);
  for (const [, code] of text.matchAll(/`\[?([A-Z][A-Z_]+)\]?`/g)) expect(source, code).toContain('"' + code + '"');
  expect(text).toMatch(/^---\nname: [a-z-]+\ndescription: .{40,1024}\n---\n/);
});

it("links only to files and headings that exist in the documentation", () => {
  const slug = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s/g, "-");
  for (const file of ["README.md", "docs/pata.md", "docs/pareamento.md"]) {
    const folder = file.includes("/") ? "docs/" : "";
    for (const [, link] of readFileSync(file, "utf8").matchAll(/\]\((?!https?:)([^)]+)\)/g)) {
      const [path, heading] = link.split("#");
      const target = path ? (folder + path).replace("docs/../", "") : file;
      expect(existsSync(target), file + " → " + link).toBe(true);
      if (heading) expect([...readFileSync(target, "utf8").matchAll(/^#+ (.+)$/gm)].map(([, title]) => slug(title)), link).toContain(heading);
    }
  }
});
