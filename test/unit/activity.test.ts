import { execFileSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, expect, it, vi } from "vitest";
// @ts-expect-error Tray code runs directly in Electron.
import { startActivity } from "../../desktop/activity.cjs";
// @ts-expect-error The Windows helper ships inside the CommonJS bundle.
import { compile } from "../../desktop/activity-windows.cjs";

function fixture() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), kill: vi.fn(),
  });
  const launch = vi.fn(() => child);
  const pause = vi.fn(), status = vi.fn();
  const start = (platform = "win32") => startActivity({ pause, status }, {
    platform, launch, systemRoot: "C:\\Windows",
  });
  return { child, launch, pause, status, start };
}

afterEach(() => { vi.useRealTimers(); });

it("does not observe until explicitly started and activated, and drops late signals after close", () => {
  const { child, launch, pause, status, start } = fixture();
  expect(launch).not.toHaveBeenCalled();
  const control = start();
  expect(launch).toHaveBeenCalledWith("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", compile + "[LocalActivity]::Run()"],
    { cwd: "C:\\Windows\\System32", windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
  control.noteAction();
  expect(child.stdin.read()).toBeNull();
  child.stdout.write("rea");
  expect(status).toHaveBeenLastCalledWith(expect.stringContaining("iniciando"));
  child.stdout.write("dy\r\nalive\r\n");
  expect(status).toHaveBeenLastCalledWith(expect.stringContaining("ativos"));
  control.noteAction();
  control.noteAction();
  expect(child.stdin.read().toString()).toBe("aa");
  child.stdout.write("pause\r\nstop\r\n");
  expect(pause.mock.calls).toEqual([["Atividade humana"], ["Esc duplo"]]);
  control.close();
  control.close();
  control.noteAction();
  child.stdout.write("stop\r\n");
  child.emit("exit", 0);
  expect(pause).toHaveBeenCalledTimes(2);
  expect(status).toHaveBeenCalledTimes(2);
  expect(child.kill).toHaveBeenCalledOnce();
  expect(child.stdin.writableEnded).toBe(true);
});

it.each(["linux", "darwin"])("reports unavailable without starting a child on %s", platform => {
  const { launch, status, pause, start } = fixture();
  const control = start(platform);
  control.noteAction();
  control.close();
  expect(launch).not.toHaveBeenCalled();
  expect(pause).not.toHaveBeenCalled();
  expect(status).toHaveBeenCalledWith(expect.stringContaining("indisponíveis"));
});

it.each(["launch", "error", "input", "output", "exit", "early", "unknown"])("handles %s failure once without exposing details", failure => {
  const { child, launch, pause, status, start } = fixture();
  const error = new Error("private-detail");
  if (failure === "launch") launch.mockImplementation(() => { throw error; });
  const control = start();
  if (failure === "error") child.emit("error", error);
  if (failure === "input") child.stdin.emit("error", error);
  if (failure === "output") child.stdout.emit("error", error);
  if (failure === "exit") child.emit("exit", 1);
  if (failure === "early") child.stdout.write("stop\n");
  if (failure === "unknown") child.stdout.write("ready\nprivate-detail\n");
  child.stdout.write("ready\nstop\n");
  control.close();
  expect(status).toHaveBeenLastCalledWith(expect.stringContaining("indisponíveis"));
  expect(JSON.stringify(status.mock.calls)).not.toContain("private-detail");
  expect(pause).not.toHaveBeenCalled();
  expect(child.kill).toHaveBeenCalledTimes(failure === "launch" ? 0 : 1);
});

it("expires hung startup and a stalled message pump, and renews on heartbeat", () => {
  vi.useFakeTimers();
  const hung = fixture(), active = fixture();
  hung.start();
  vi.advanceTimersByTime(15000);
  expect(hung.child.kill).toHaveBeenCalledOnce();
  active.start();
  active.child.stdout.write("ready\n");
  vi.advanceTimersByTime(4000);
  active.child.stdout.write("alive\n");
  vi.advanceTimersByTime(4000);
  expect(active.child.kill).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect(active.child.kill).toHaveBeenCalledOnce();
  expect(active.status).toHaveBeenLastCalledWith(expect.stringContaining("indisponíveis"));
});

// Exercise the actual compiled filter with synthetic flags. This test never
// installs a hook or observes the user's session, even on a Windows runner.
it.runIf(process.platform === "win32")("filters injected input, expired windows and held or interrupted Esc", () => {
  const program = join(process.env.SystemRoot!, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const result = execFileSync(program, ["-NoProfile", "-NonInteractive", "-Command", compile + String.raw`
$filter = New-Object ActivityFilter
$filter.Mouse(0, 1)
$filter.Arm(10)
$filter.Mouse(1, 11)
$filter.Mouse(2, 12)
$filter.Keyboard(0x10, $false, 13)
$filter.Keyboard(0x02, $false, 14)
$filter.Keyboard(0x80, $false, 15)
"mouse"
$filter.Mouse(0, 16)
$filter.Mouse(0, 17)
$filter.Arm(20)
$filter.Keyboard(0, $false, 3020)
$filter.Arm(3030)
$filter.Arm(6029)
"keyboard"
$filter.Keyboard(0, $false, 6031)
$filter.Keyboard(0x10, $true, 6100)
$filter.Keyboard(0, $true, 6200)
$filter.Keyboard(0, $true, 6201)
$filter.Keyboard(0x90, $true, 6300)
$filter.Keyboard(0, $true, 6400)
$filter.Keyboard(0x80, $true, 6401)
$filter.Keyboard(0, $false, 6500)
$filter.Keyboard(0, $true, 6600)
$filter.Keyboard(0x80, $true, 6601)
$filter.Keyboard(0, $true, 7201)
$filter.Keyboard(0x80, $true, 7202)
"double"
$filter.Keyboard(0, $true, 7801)
`], { encoding: "utf8", timeout: 15000, windowsHide: true });
  expect(result.trim().split(/\s+/)).toEqual(["mouse", "pause", "keyboard", "pause", "double", "stop"]);
}, 20000);
