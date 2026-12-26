import { EventEmitter } from "node:events";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error The command dispatcher ships directly in the Electron bundle.
import { phrases, runCommand, runLiveCommand } from "../../desktop/commands.cjs";

function fixture() {
  const hooks = {
    stop: vi.fn(), diagnose: vi.fn(() => "Relatório local"), status: vi.fn(() => "Pausado"),
    mode: vi.fn(() => "free"), allowed: vi.fn(() => true),
    dialog: { showMessageBox: vi.fn(async () => ({ response: 1 })) },
  };
  const child = Object.assign(new EventEmitter(), { unref: vi.fn() });
  const launch = vi.fn(() => {
    queueMicrotask(() => child.emit("spawn"));
    return child;
  });
  const runtime = { platform: "win32", systemRoot: "C:\\Windows", launch, exists: vi.fn(() => true) };
  return { hooks, runtime, child, run: (input: unknown) => runCommand(input, hooks, runtime) };
}

afterEach(() => { vi.useRealTimers(); });

it("keeps a fixed menu and runs pause, diagnosis and status locally in every mode", async () => {
  expect(Object.isFrozen(phrases)).toBe(true);
  expect(phrases).toEqual(["Parar tudo", "Diagnóstico", "Estado do acesso", "Que horas são",
    "Que dia é hoje", "Abrir calculadora"]);
  const { run, hooks, runtime } = fixture();
  hooks.allowed.mockReturnValue(false);
  hooks.mode.mockReturnValue("assistant");
  expect(await run(" PARAR   TUDO! ")).toContain("pausados");
  expect(await run("diagnostico.")).toBe("Relatório local");
  expect(await run("Estado do acesso")).toBe("Pausado");
  for (const callback of [hooks.stop, hooks.diagnose, hooks.status]) expect(callback.mock.calls).toEqual([[]]);
  expect(hooks.allowed).not.toHaveBeenCalled();
  expect(hooks.mode).not.toHaveBeenCalled();
  expect(hooks.dialog.showMessageBox).not.toHaveBeenCalled();
  expect(runtime.launch).not.toHaveBeenCalled();
});

it("uses the local clock and Brazilian Portuguese for time and date", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(2026, 11, 22, 16, 7));
  const { run } = fixture();
  expect(await run("que horas são?")).toBe("16:07");
  expect(await run("Que dia é hoje?")).toContain("22 de dezembro de 2026");
});

it("never interprets free text, policy changes, embedded commands or objects", async () => {
  const { run, hooks, runtime } = fixture();
  for (const input of [null, false, 1, ["Parar tudo"], { toString: () => "Abrir calculadora" },
    "Liberar acesso", "Mudar para Livre", "Enviar texto privado", "Parar tudo e abrir calculadora",
    "Abrir calculadora && dir", "Abrir calculadora\0", "abrir\ncalculadora", "__proto__", "constructor",
    "x".repeat(1000)]) {
    expect(await run(input)).toBe("Comando não reconhecido.");
  }
  for (const callback of [hooks.stop, hooks.diagnose, hooks.status, hooks.allowed, hooks.mode,
    hooks.dialog.showMessageBox, runtime.launch]) expect(callback).not.toHaveBeenCalled();
});

it.each(["protected", "assistant", "unknown", "free"])("blocks without both permissions in %s", async mode => {
  const { hooks, run, runtime } = fixture();
  hooks.mode.mockReturnValue(mode);
  hooks.allowed.mockReturnValue(mode !== "free");
  expect(await run("Abrir calculadora")).toContain("exige");
  expect(hooks.dialog.showMessageBox).not.toHaveBeenCalled();
  expect(runtime.launch).not.toHaveBeenCalled();
});

it.each(["mode", "access"])("rechecks %s after local confirmation", async changed => {
  const { hooks, run, runtime } = fixture();
  hooks.dialog.showMessageBox.mockImplementation(async () => {
    if (changed === "mode") hooks.mode.mockReturnValue("protected");
    else hooks.allowed.mockReturnValue(false);
    return { response: 1 };
  });
  expect(await run("Abrir calculadora")).toContain("exige");
  expect(hooks.dialog.showMessageBox).toHaveBeenCalledOnce();
  expect(runtime.launch).not.toHaveBeenCalled();
});

it("requires a fresh explicit confirmation and makes cancel the default", async () => {
  const { hooks, run, runtime } = fixture();
  await run("Abrir calculadora");
  hooks.dialog.showMessageBox.mockResolvedValue({ response: 0 });
  expect(await run("Abrir calculadora")).toContain("cancelada");
  expect(hooks.dialog.showMessageBox).toHaveBeenCalledTimes(2);
  expect(hooks.dialog.showMessageBox).toHaveBeenCalledWith(expect.objectContaining({
    defaultId: 0, cancelId: 0, buttons: ["Cancelar", "Abrir"], message: expect.stringContaining("calculadora"),
  }));
  expect(runtime.launch).toHaveBeenCalledOnce();
});

it.each([
  ["win32", "C:\\Windows\\System32\\calc.exe", []],
  ["darwin", "/usr/bin/open", ["/System/Applications/Calculator.app"]],
  ["linux", "/usr/bin/kcalc", []],
] as const)("starts only the fixed calculator on %s without a shell", async (platform, program, args) => {
  const { run, hooks, runtime, child } = fixture();
  runtime.platform = platform;
  runtime.exists.mockReturnValueOnce(false);
  expect(await run("  ABRIR  CALCULADORA. ")).toContain("solicitada");
  expect(hooks.mode).toHaveBeenCalledTimes(2);
  expect(hooks.allowed).toHaveBeenCalledTimes(2);
  expect(runtime.launch).toHaveBeenCalledWith(program, args, { shell: false, stdio: "ignore" });
  expect(child.unref).toHaveBeenCalledOnce();
});

it("never falls back to PATH or a user-supplied location", async () => {
  const { run, runtime, hooks } = fixture();
  runtime.systemRoot = "..\\Windows";
  runtime.exists.mockReturnValue(false);
  for (const platform of ["win32", "linux", "unknown"]) {
    runtime.platform = platform;
    expect(await run("Abrir calculadora")).toContain("indisponível");
  }
  expect(runtime.launch).not.toHaveBeenCalled();
  expect(hooks.dialog.showMessageBox).not.toHaveBeenCalled();
});

it.each(["mode", "permission", "dialog", "spawn", "error"])("fails closed on %s failure", async failure => {
  const { run, hooks, runtime, child } = fixture();
  const fail = () => { throw Error("private-detail"); };
  if (failure === "mode") hooks.mode.mockImplementation(fail);
  if (failure === "permission") hooks.allowed.mockImplementation(fail);
  if (failure === "dialog") hooks.dialog.showMessageBox.mockRejectedValue(Error("private-detail"));
  if (failure === "spawn") runtime.launch.mockImplementation(fail);
  if (failure === "error") runtime.launch.mockImplementation(() => {
    queueMicrotask(() => child.emit("error", Error("private-detail")));
    return child;
  });
  expect(await run("Abrir calculadora")).toBe("Não foi possível executar o comando local.");
  if (failure !== "spawn" && failure !== "error") expect(runtime.launch).not.toHaveBeenCalled();
});

it("opens only fixed Windows apps in an authorized live session", async () => {
  const { hooks, runtime } = fixture();
  const run = (phrase: string) => runLiveCommand(phrase, hooks, runtime);
  hooks.allowed.mockReturnValue(false);
  await run("Abrir bloco de notas");
  hooks.allowed.mockReturnValue(true);
  hooks.mode.mockReturnValue("assistant");
  await run("Abrir calculadora");
  hooks.mode.mockReturnValue("free");
  await run("Abrir bloco de notas & dir");
  expect(runtime.launch).not.toHaveBeenCalled();
  await run("Abrir bloco de notas");
  expect(runtime.launch).toHaveBeenCalledExactlyOnceWith("C:\\Windows\\System32\\notepad.exe", [], { shell: false, stdio: "ignore" });
  expect(hooks.dialog.showMessageBox).not.toHaveBeenCalled();
});
