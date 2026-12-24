// Downloads the pinned native driver, checks its SHA-256 and stages it in
// desktop/driver for electron-builder. The installers carry it. Nobody else
// needs to run this script.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { machine, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const version = "0.85.0";
const packages = JSON.parse(readFileSync(new URL("./desktop-packages.json", import.meta.url), "utf8"));

export function target(platform, cpu) {
  if (!["win32", "darwin", "linux"].includes(platform) || !["arm64", "x64"].includes(cpu)) {
    throw new Error(`Plataforma sem pacote nativo: ${platform}/${cpu}`);
  }
  const win = platform === "win32";
  const name = `cua-driver-rs-${version}-${win ? "windows" : platform}-${cpu === "x64" ? "x86_64" : cpu}-cli.${win ? "zip" : "tar.gz"}`;
  if (!packages[name]) throw new Error("Pacote sem hash de referência.");
  const folder = name.replace(/\.(zip|tar\.gz)$/, "");
  const executable = win ? join(folder, "cua-driver.exe")
    : platform === "darwin" ? join(folder, "CuaDriver.app", "Contents", "MacOS", "cua-driver")
    : "cua-driver";
  return { name, sha256: packages[name], executable };
}

export function verify(bytes, expected) {
  if (createHash("sha256").update(bytes).digest("hex") !== expected) {
    throw new Error("SHA-256 divergente. Instalação interrompida antes de extrair.");
  }
}

async function setup() {
  const cross = process.platform === "darwin" && process.env.PATA_CROSS_MAC_ARM64 === "true";
  const cpu = cross ? "arm64" : machine().toLowerCase();
  const { name, sha256, executable } = target(process.platform,
    ["aarch64", "arm64"].includes(cpu) ? "arm64" : ["amd64", "x86_64"].includes(cpu) ? "x64" : cpu);
  console.log("Pacote selecionado:", name);
  if (process.argv.includes("--check")) return;
  const stage = fileURLToPath(new URL("../desktop/driver", import.meta.url));
  if (existsSync(stage)) throw new Error("desktop/driver já existe. Remova a pasta para preparar outra versão.");
  const url = `https://github.com/trycua/cua/releases/download/cua-driver-rs-v${version}/${name}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!response.ok) throw new Error(`Download falhou (HTTP ${response.status})`);
  const bytes = Buffer.from(await response.arrayBuffer());
  verify(bytes, sha256);
  const dir = mkdtempSync(join(tmpdir(), "pata-driver-"));
  try {
    const archive = join(dir, name);
    writeFileSync(archive, bytes);
    execFileSync("tar", ["-xf", name], { cwd: dir });
    const driver = join(dir, executable);
    if (!existsSync(driver)) throw new Error("Executável ausente no pacote.");
    if (process.platform !== "win32") chmodSync(driver, 0o755);
    if (cross) execFileSync("lipo", [driver, "-verify_arch", "arm64"]);
    else execFileSync(driver, ["--version"], { timeout: 15000, stdio: "inherit" });
    cpSync(dir, stage, { recursive: true, verbatimSymlinks: true, filter: file => file !== archive });
    writeFileSync(join(stage, "entry.txt"), executable);
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  setup().catch(error => { console.error(error.message); process.exitCode = 1; });
}
