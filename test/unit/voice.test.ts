import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import { execFile, execFileSync, type ExecFileOptions } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
// @ts-expect-error Tray modules ship as CommonJS in Electron.
import { listen, script, streamVoice } from "../../desktop/voice.cjs";
// @ts-expect-error Test the actual list passed by the tray.
import { phrases } from "../../desktop/commands.cjs";

const windows = { platform: "win32", systemRoot: "C:\\Windows" };

it("uses one hidden local process and returns only the matching original option", async () => {
  const options = [...phrases];
  const controller = new AbortController();
  const capture = vi.fn(async () => ({ stdout: "1\r\n" }));
  const result = listen({ signal: controller.signal, phrases: options }, { ...windows, capture });
  options[1] = "outra frase";
  await expect(result).resolves.toBe("Diagnóstico");
  expect(capture).toHaveBeenCalledExactlyOnceWith(
    "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script + "Invoke-VoiceOnce"],
    expect.objectContaining({
      cwd: "C:\\Windows\\System32", windowsHide: true, signal: controller.signal, timeout: 12000, maxBuffer: 1024,
      env: expect.objectContaining({ PATA_VOICE_PHRASES: JSON.stringify(phrases) }),
    }),
  );
  expect(script).not.toMatch(/DictationGrammar|RecognizeAsync|WriteToWaveStream|Invoke-WebRequest|Diagnóstico/);
});

it("does not launch without a supported system, a valid vocabulary and an active request", async () => {
  const capture = vi.fn();
  const runtime = { ...windows, capture };
  for (const platform of ["linux", "darwin"]) {
    await expect(listen({ phrases }, { ...runtime, platform })).rejects.toThrow("Windows");
  }
  await expect(listen({ phrases }, { ...runtime, systemRoot: "relative" })).rejects.toThrow("indisponível");
  for (const invalid of [null, [], [""], [3], ["Parar", "parar"], ["a\nb"], ["a; echo"], ["a".repeat(81)]]) {
    await expect(listen({ phrases: invalid }, runtime)).rejects.toThrow("indisponível");
  }
  await expect(listen({ phrases, signal: AbortSignal.abort() }, runtime)).rejects.toMatchObject({ name: "AbortError" });
  expect(capture).not.toHaveBeenCalled();
});

it("refuses overlap and ignores a result racing with cancellation", async () => {
  const controller = new AbortController();
  const capture = vi.fn(async () => ({ stdout: "0" }));
  const runtime = { ...windows, capture };
  const pending = listen({ phrases, signal: controller.signal }, runtime);
  const concurrent = listen({ phrases }, runtime);
  controller.abort();
  await expect(concurrent).rejects.toThrow("ouvindo");
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(capture).toHaveBeenCalledOnce();
  await expect(listen({ phrases }, runtime)).resolves.toBe("Parar tudo");
});

it.each(["abort", "timeout"])("terminates a real stalled child on %s without opening a microphone", async reason => {
  const controller = new AbortController();
  const capture = (_program: string, _args: string[], options: ExecFileOptions) => {
    const child = promisify(execFile)(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
      ...options, cwd: process.cwd(), timeout: reason === "timeout" ? 100 : 3000,
    });
    if (reason === "abort") child.child.once("spawn", () => controller.abort());
    return child;
  };
  const pending = listen({ phrases, signal: controller.signal }, { ...windows, capture });
  await expect(pending).rejects.toThrow(reason === "abort" ? "cancelada" : "tempo de escuta");
});

it.each([
  ["language", "pt-BR"], ["microphone", "Microfone"], ["unclear", "segurança"],
  ["", "indisponível"], ["99", "indisponível"], ["-1", "indisponível"], ["01", "indisponível"],
  ["0\n1", "indisponível"], ["Parar tudo", "indisponível"], ["0\nprivate-text", "indisponível"],
])("handles status or malformed response %j safely", async (stdout, message) => {
  await expect(listen({ phrases }, { ...windows, capture: async () => ({ stdout }) })).rejects.toThrow(message);
});

it("discards child process diagnostics", async () => {
  const capture = async () => { throw Error("private-path"); };
  await expect(listen({ phrases }, { ...windows, capture })).rejects.toThrow(/^Reconhecimento de voz local indisponível\. Use os botões do Assistente\.$/);
});

// Exercise the Windows grammar even on runners without a Brazilian speech
// engine. If one exists, emulate input with the microphone explicitly disabled.
it.runIf(process.platform === "win32")("builds the native grammar and rejects low confidence or unknown phrases", () => {
  const program = join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = execFileSync(program, ["-NoProfile", "-NonInteractive", "-Command", script + String.raw`
$grammar = New-VoiceGrammar
Get-VoiceChoice $null
Get-VoiceChoice ([pscustomobject]@{ Confidence = 0.79; Text = $phrases[1] })
Get-VoiceChoice ([pscustomobject]@{ Confidence = 0.80; Text = $phrases[1].ToLowerInvariant() })
Get-VoiceChoice ([pscustomobject]@{ Confidence = 1.00; Text = 'fora da lista' })
$engine = New-VoiceEngine
if ($null -ne $engine) {
    try {
        $engine.SetInputToNull()
        $engine.LoadGrammar($grammar)
        if ($null -eq $engine.EmulateRecognize($phrases[0])) { throw 'expected match' }
        if ($null -ne $engine.EmulateRecognize('fora da lista')) { throw 'unexpected match' }
    } finally { $engine.Dispose() }
}
`], {
    encoding: "utf8", timeout: 15000, windowsHide: true,
    env: { ...process.env, PATA_VOICE_PHRASES: JSON.stringify(phrases) },
  });
  expect(result.trim().split(/\s+/)).toEqual(["unclear", "unclear", "1", "unclear"]);
}, 20000);

it("reuses one recognizer across silence and commands and stops before accepting more", async () => {
  const controller = new AbortController();
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn() });
  const launch = vi.fn(() => child);
  const onReady = vi.fn();
  const onCommand = vi.fn((phrase: string) => {
    if (phrase === "Parar tudo") controller.abort();
  });
  const session = streamVoice({ signal: controller.signal, phrases, onReady, onCommand }, { ...windows, launch });
  stdout.write("ready\r\nidle\r\nready\r\n1\r\nready\r\n0\r\n2\r\n");
  await session;
  expect(launch).toHaveBeenCalledOnce();
  expect(onReady).toHaveBeenCalledTimes(3);
  expect(onCommand.mock.calls).toEqual([["Diagnóstico"], ["Parar tudo"]]);
  expect(stdin.read().toString()).toBe("next\nnext\n");
  expect(child.kill).toHaveBeenCalled();
});

// @ts-expect-error Native tray module.
import { createChat } from "../../desktop/voice-chat.cjs";

it("binds a conversation to one connection, matches replies and releases pending calls", async () => {
  const session = new AbortController();
  const connected = vi.fn();
  const chat = createChat({ signal: session.signal, connected, allowed: () => true, cancel: () => session.abort() });
  const owner = {};
  const exchange = (args: object = {}, who = owner) => chat.exchange({ code: chat.code, ...args }, who, new AbortController().signal);
  expect(exchange({ code: "wrong" }).error).toBe("VOICE_OFF");
  expect(connected).not.toHaveBeenCalled();
  const first = exchange();
  expect(exchange({}, {}).error).toBe("VOICE_OFF");
  const response = chat.ask("Abra o navegador");
  expect(JSON.parse((await first).notes[0])).toEqual({ turn: 1, transcript: "Abra o navegador" });
  expect(exchange({ turn: 2, reply: "fora de ordem" }).error).toBe("VOICE_OFF");
  const next = exchange({ turn: 1, reply: "Aberto" });
  expect(await response).toBe("Aberto");
  chat.disconnect(owner);
  expect((await next).error).toBe("VOICE_OFF");
  expect(connected).toHaveBeenCalledOnce();
});

it("decodes dictated text and transmits speech as data only", async () => {
  const session = new AbortController();
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const child = Object.assign(new EventEmitter(), { stdin, stdout, kill: vi.fn() });
  const onCommand = vi.fn(() => "Já abri.");
  const text = "Abra a página";
  const pending = streamVoice({ signal: session.signal, phrases, dictation: true, onCommand,
    onReady: () => session.abort() }, { ...windows, launch: () => child });
  stdout.write("text:" + Buffer.from(text).toString("base64") + "\nready\n");
  await pending;
  expect(onCommand).toHaveBeenCalledWith(text);
  expect(stdin.read().toString()).toBe("say:" + Buffer.from("Já abri.").toString("base64") + "\n");
});
