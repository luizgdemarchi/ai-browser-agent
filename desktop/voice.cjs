const { execFile } = require("node:child_process");
const { win32 } = require("node:path");
const { promisify } = require("node:util");
const run = promisify(execFile);

// This constant script runs in Windows PowerShell 5.1. Only a choice index
// or a fixed status crosses the pipe. Defining the functions opens no device.
const script = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
[string[]]$phrases = ConvertFrom-Json -InputObject $env:PATA_VOICE_PHRASES

function New-VoiceGrammar {
    $choices = [System.Speech.Recognition.Choices]::new()
    $choices.Add($phrases)
    $builder = [System.Speech.Recognition.GrammarBuilder]::new()
    $builder.Culture = [Globalization.CultureInfo]::GetCultureInfo('pt-BR')
    $builder.Append($choices)
    return [System.Speech.Recognition.Grammar]::new($builder)
}

function New-VoiceEngine {
    foreach ($info in [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()) {
        if ($info.Culture.Name -eq 'pt-BR') {
            return [System.Speech.Recognition.SpeechRecognitionEngine]::new($info)
        }
    }
}

function Get-VoiceChoice($result) {
    if ($null -ne $result -and $result.Confidence -ge 0.80 -and $result.Confidence -le 1) {
        for ($i = 0; $i -lt $phrases.Length; $i++) {
            if ([StringComparer]::OrdinalIgnoreCase.Equals($phrases[$i], $result.Text)) { return $i }
        }
    }
    return 'unclear'
}

function Invoke-VoiceOnce {
    $engine = New-VoiceEngine
    if ($null -eq $engine) { return 'language' }
    try {
        $engine.LoadGrammar((New-VoiceGrammar))
        $engine.BabbleTimeout = [TimeSpan]::FromSeconds(4)
        try {
            $engine.SetInputToDefaultAudioDevice()
            $result = $engine.Recognize([TimeSpan]::FromSeconds(6))
        } catch { return 'microphone' }
        Get-VoiceChoice $result
    } finally { $engine.Dispose() }
}
`;

const unavailable = "Reconhecimento de voz local indisponível. Use os botões do Assistente.";
let listening = false;

function cancelled() {
  return Object.assign(Error("Escuta cancelada."), { name: "AbortError" });
}

// Called only by the tray's listen button, with its own fixed command list.
// The caller owns cancellation and decides what to do with the selection.
async function listen({ signal, phrases }, {
  platform = process.platform, systemRoot = process.env.SystemRoot, capture = run,
} = {}) {
  if (signal?.aborted) throw cancelled();
  if (listening) throw Error("Já estou ouvindo um comando.");
  if (platform !== "win32") throw Error("A voz local está disponível apenas no Windows.");
  if (!systemRoot || !/^[a-z]:\\/i.test(systemRoot)) throw Error(unavailable);
  if (!Array.isArray(phrases) || !phrases.length || phrases.length > 32) throw Error(unavailable);
  const options = [...phrases];
  if (options.some(p => typeof p !== "string" || p.length > 80 || !/^[\p{L}\d]+(?: [\p{L}\d]+)*$/u.test(p)) ||
      new Set(options.map(p => p.toLowerCase())).size !== options.length) throw Error(unavailable);

  const cwd = win32.join(systemRoot, "System32");
  const program = win32.join(cwd, "WindowsPowerShell", "v1.0", "powershell.exe");
  listening = true;
  let output;
  try {
    const { stdout } = await capture(program, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script + "Invoke-VoiceOnce"], {
      cwd, windowsHide: true, signal, timeout: 12000, maxBuffer: 1024,
      env: { ...process.env, PATA_VOICE_PHRASES: JSON.stringify(options) },
    });
    output = stdout.trim();
  } catch (error) {
    if (signal?.aborted) throw cancelled();
    if (error?.killed) throw Error("O tempo de escuta acabou. Tente novamente.");
    throw Error(unavailable);
  } finally {
    listening = false;
  }
  if (signal?.aborted) throw cancelled();
  if (output === "language") throw Error("O Windows não tem um reconhecedor de voz local em português do Brasil (pt-BR).");
  if (output === "microphone") throw Error("Microfone indisponível. Verifique o dispositivo e a permissão no Windows.");
  if (output === "unclear") throw Error("Não reconheci o comando com segurança. Tente novamente.");
  if (!/^(0|[1-9]\d?)$/.test(output) || Number(output) >= options.length) throw Error(unavailable);
  return options[Number(output)];
}

module.exports = { listen, script };

// Keep the engine warm. Wait for the tray before listening again so a
// confirmation dialog cannot accumulate a queue of spoken actions.
const liveScript = script + String.raw`
$engine = New-VoiceEngine
if ($null -eq $engine) { [Console]::WriteLine('language'); exit }
try {
    $chat = $env:PATA_CHAT -eq '1'
    if ($chat) {
        try { $engine.LoadGrammar([System.Speech.Recognition.DictationGrammar]::new()) }
        catch { [Console]::WriteLine('dictation'); exit }
    } else { $engine.LoadGrammar((New-VoiceGrammar)) }
    $engine.BabbleTimeout = [TimeSpan]::FromSeconds(4)
    $engine.SetInputToDefaultAudioDevice()
    do {
        [Console]::WriteLine('ready')
        $result = $engine.Recognize([TimeSpan]::FromSeconds(6))
        if ($null -eq $result) { [Console]::WriteLine('idle') }
        elseif ($chat -and $result.Confidence -ge 0.80 -and $result.Text.Length -le 1000) {
            [Console]::WriteLine('text:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($result.Text)))
        }
        elseif ($chat) { [Console]::WriteLine('unclear') }
        else { [Console]::WriteLine([string](Get-VoiceChoice $result)) }
        $next = [Console]::ReadLine()
        if ($next -like 'say:*') {
            try {
                $speaker = [System.Speech.Synthesis.SpeechSynthesizer]::new()
                $speaker.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::NotSet, [System.Speech.Synthesis.VoiceAge]::NotSet, 0, [Globalization.CultureInfo]::GetCultureInfo('pt-BR'))
                $speaker.Speak([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($next.Substring(4))))
            } catch { [Console]::WriteLine('silent') }
            finally { if ($speaker) { $speaker.Dispose() } }
            $next = 'next'
        }
    } while ($next -eq 'next')
} catch { [Console]::WriteLine('microphone') }
finally { $engine.Dispose() }
`;

async function streamVoice({ signal, phrases, onReady, onCommand, dictation = false, onSilent }, {
  platform = process.platform, systemRoot = process.env.SystemRoot, launch = require("node:child_process").spawn,
} = {}) {
  if (signal.aborted) return;
  if (listening || platform !== "win32" || !/^[a-z]:\\/i.test(systemRoot)) throw Error(unavailable);
  const cwd = win32.join(systemRoot, "System32");
  const child = launch(win32.join(cwd, "WindowsPowerShell", "v1.0", "powershell.exe"),
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", liveScript], {
      cwd, windowsHide: true, stdio: ["pipe", "pipe", "ignore"],
      env: { ...process.env, PATA_CHAT: dictation ? "1" : "0", PATA_VOICE_PHRASES: JSON.stringify(phrases) },
    });
  listening = true;
  const lines = require("node:readline").createInterface({ input: child.stdout, crlfDelay: Infinity });
  const close = () => { lines.close(); child.kill(); };
  child.on("error", close);
  child.stdin.on("error", close);
  signal.addEventListener("abort", close, { once: true });
  let timer;
  const watch = () => { clearTimeout(timer); timer = setTimeout(close, 15000); };
  try {
    watch();
    for await (const line of lines) {
      if (signal.aborted) return;
      clearTimeout(timer);
      if (line === "ready") { onReady(); watch(); continue; }
      if (line === "silent") { onSilent?.(); watch(); continue; }
      if (line === "dictation") throw Error("O reconhecedor pt-BR do Windows não oferece ditado livre.");
      if (line === "language") throw Error("O Windows não tem um reconhecedor de voz local em português do Brasil (pt-BR).");
      if (line === "microphone") throw Error("Microfone indisponível. Verifique o dispositivo e a permissão no Windows.");
      let spoken;
      if (dictation && /^text:[a-zA-Z0-9+/]{1,5400}={0,2}$/.test(line)) {
        const text = Buffer.from(line.slice(5), "base64").toString("utf8").trim();
        spoken = await onCommand(text && text.length <= 1000 && !/[\p{C}]/u.test(text) ? text : null);
      } else if (line === "unclear") await onCommand(null);
      else if (line !== "idle") {
        if (dictation || !/^(0|[1-9]\d?)$/.test(line) || Number(line) >= phrases.length) throw Error(unavailable);
        await onCommand(phrases[Number(line)]);
      }
      if (signal.aborted) return;
      if (typeof spoken === "string" && spoken) {
        child.stdin.write("say:" + Buffer.from(spoken.slice(0, 400)).toString("base64") + "\n");
        timer = setTimeout(close, 90000);
      } else {
        child.stdin.write("next\n");
        watch();
      }
    }
    if (!signal.aborted) throw Error(unavailable);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", close);
    close();
    listening = false;
  }
}
module.exports.streamVoice = streamVoice;
