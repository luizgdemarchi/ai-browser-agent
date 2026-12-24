# Answers one line per request with what the person would notice: the focused
# window, the real pointer and the clipboard sequence number.
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices;
public static class Session {
  [StructLayout(LayoutKind.Sequential)] struct Position { public int x, y; }
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Position point);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern uint GetClipboardSequenceNumber();
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  public static void Init() { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
  public static string Read() {
    Position p; GetCursorPos(out p);
    return "{\"focus\":" + GetForegroundWindow().ToInt64() + ",\"x\":" + p.x + ",\"y\":" + p.y + ",\"clipboard\":" + GetClipboardSequenceNumber() + "}";
  }
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  public static string Owner() {
    uint pid;
    GetWindowThreadProcessId(GetForegroundWindow(), out pid);
    try { return System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; }
    catch { return "unknown"; }
  }
  public static void DismissSearch() {
    if (Owner() != "SearchHost") return;
    keybd_event(0x1B, 0, 0, UIntPtr.Zero);
    keybd_event(0x1B, 0, 2, UIntPtr.Zero);
  }
  public static void Front(long window) {
    keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero);
    SetForegroundWindow(new IntPtr(window));
  }
  public static void MoveTo(int x, int y) { SetCursorPos(x, y); }
  public static void Minimize(long window) { ShowWindow(new IntPtr(window), 6); }
}
'@
[Session]::Init()
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $part = $line.Split(' ')
  if ($part[0] -eq 'owner') {
    [Console]::Out.WriteLine((ConvertTo-Json -InputObject ([Session]::Owner()) -Compress))
    [Console]::Out.Flush()
    continue
  }
  switch ($part[0]) {
    'dismissSearch' { [Session]::DismissSearch(); Start-Sleep -Milliseconds 500 }
    'front' { [Session]::Front([long]$part[1]); Start-Sleep -Milliseconds 300 }
    'point' { [Session]::MoveTo([int]$part[1], [int]$part[2]) }
    'minimize' { [Session]::Minimize([long]$part[1]); Start-Sleep -Milliseconds 500 }
  }
  [Console]::Out.WriteLine([Session]::Read()); [Console]::Out.Flush()
}
