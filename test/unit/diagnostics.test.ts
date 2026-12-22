import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
// @ts-expect-error The diagnostics module ships directly in the Electron bundle.
import { diagnose } from "../../desktop/diagnostics.cjs";

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), "pata-private-")); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

function context() {
  return { root, resources: root, mode: "protected", registered: true,
    activityStatus: "Pausa automática e Esc duplo · ativos",
    control: { paired: (source: string) => source === "local", pending: () => "private-code",
      allowed: (key: string) => key === "local/desktop" },
    electron: { systemPreferences: { getMediaAccessStatus: vi.fn(() => "granted"),
      isTrustedAccessibilityClient: vi.fn(() => true) } } };
}

it("reports installed components, session, both clients and existing macOS permissions without prompts", () => {
  mkdirSync(join(root, "driver"));
  mkdirSync(join(root, "plugin"));
  writeFileSync(join(root, "driver", "entry.txt"), "driver-bin");
  writeFileSync(join(root, "driver", "driver-bin"), "", { mode: 0o700 });
  writeFileSync(join(root, "plugin", "server.mjs"), "");
  writeFileSync(join(root, "session.json"), "private-endpoint");
  const input = context();
  const report = diagnose(input, { platform: "darwin" });
  for (const part of ["driver e plugin presentes", "sessão legível", "Local · pareado · desktop liberado, Chrome pausado",
    "SSH · pedido pendente", "Tela: permitida", "aplicativo: permitida", "Command+Shift+F12", "Protegido"])
    expect(report).toContain(part);
  expect(input.electron.systemPreferences.isTrustedAccessibilityClient).toHaveBeenCalledWith(false);
  expect(input.electron.systemPreferences.getMediaAccessStatus).toHaveBeenCalledWith("screen");
  expect(report).not.toMatch(/private-/);
});

it("explains missing components, denied permissions and shortcut failure without echoing private data", () => {
  const input = context();
  input.electron.systemPreferences.getMediaAccessStatus.mockReturnValue("denied");
  input.electron.systemPreferences.isTrustedAccessibilityClient.mockImplementation(() => { throw Error(root); });
  const report = diagnose({ ...input, registered: false, activityStatus: root, mode: root,
    control: { paired: () => false, pending: () => undefined } }, { platform: "darwin" });
  for (const part of ["reinstale", "driver, plugin", "permissões da pasta", "bloqueada", "Acessibilidade",
    "sem pareamento", "desktop a confirmar", "Use Parar tudo"])
    expect(report).toContain(part);
  expect(report).not.toContain(root);
});

it.each([
  ["linux", { WAYLAND_DISPLAY: "private-socket" }, "Wayland"],
  ["linux", { DISPLAY: ":0" }, "X11"],
  ["linux", {}, "sessão gráfica não identificada"],
  ["win32", {}, "UAC"],
])("reports platform limitations for %s", (platform, env, detail) => {
  const report = diagnose(context(), { platform, env });
  expect(report).toContain(detail);
  expect(report).not.toContain("private-");
});
