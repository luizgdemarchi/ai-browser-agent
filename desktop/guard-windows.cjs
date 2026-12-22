const { execFile } = require("node:child_process");
const { win32 } = require("node:path");
const { promisify } = require("node:util");

// Only bounded, numeric pixel offsets cross into the helper. The script is
// constant. No command line, typed text, title or accessibility tree is read.
const script = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class GuardWindow {
    [StructLayout(LayoutKind.Sequential)]
    public struct Rect { public int left, top, right, bottom; }
    [StructLayout(LayoutKind.Sequential)]
    struct Point { public int x, y; }
    [StructLayout(LayoutKind.Sequential)]
    struct Gui {
        public int size, flags;
        public IntPtr active, focus, capture, menu, move, caret;
        public Rect caretRect;
    }
    [DllImport("user32.dll")] static extern IntPtr SetThreadDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
    [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui gui);
    [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
    [DllImport("user32.dll")] static extern bool ScreenToClient(IntPtr window, ref Point point);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Point point);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flag);
    [DllImport("user32.dll")] static extern short GetAsyncKeyState(int key);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attr, out Rect rect, int size);
    [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint rights, bool inherit, uint pid);
    [DllImport("kernel32.dll")] static extern IntPtr GetCurrentProcess();
    [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode)]
    static extern bool QueryFullProcessImageName(IntPtr p, int flags, StringBuilder name, ref int length);
    [DllImport("kernel32.dll")]
    static extern bool GetProcessTimes(IntPtr p, out long created, out long end, out long kernel, out long user);
    [DllImport("advapi32.dll")] static extern bool OpenProcessToken(IntPtr p, uint rights, out IntPtr token);
    [DllImport("advapi32.dll")]
    static extern bool GetTokenInformation(IntPtr token, int kind, out int value, int size, out int count);

    static void Require(bool ok) { if (!ok) throw new InvalidOperationException(); }
    static void StandardUser(IntPtr process) {
        IntPtr token;
        Require(OpenProcessToken(process, 8, out token)); // TOKEN_QUERY
        try {
            int elevated, length;
            Require(GetTokenInformation(token, 20, out elevated, 4, out length) && length == 4 && elevated == 0);
        } finally { CloseHandle(token); }
    }
    static void CheckChild(IntPtr child, IntPtr window, uint pid) {
        uint owner;
        Require(child != IntPtr.Zero && GetAncestor(child, 2) == window &&
            GetWindowThreadProcessId(child, out owner) != 0 && owner == pid);
    }

    public static object Inspect(int x, int y, int width, int height) {
        Require(SetThreadDpiAwarenessContext(new IntPtr(-4)) != IntPtr.Zero); // per-monitor v2
        StandardUser(GetCurrentProcess());
        IntPtr window = GetForegroundWindow();
        uint pid;
        uint thread = GetWindowThreadProcessId(window, out pid);
        Require(window != IntPtr.Zero && thread != 0 && pid != 0);
        IntPtr process = OpenProcess(0x1000, false, pid); // PROCESS_QUERY_LIMITED_INFORMATION
        Require(process != IntPtr.Zero);
        try {
            StandardUser(process);
            long created, end, kernel, user;
            Require(GetProcessTimes(process, out created, out end, out kernel, out user));
            int length = 32768;
            var name = new StringBuilder(length);
            Require(QueryFullProcessImageName(process, 0, name, ref length));
            var gui = new Gui { size = Marshal.SizeOf(typeof(Gui)) };
            Require(GetGUIThreadInfo(thread, ref gui) && gui.active == window &&
                gui.capture == IntPtr.Zero && gui.menu == IntPtr.Zero && gui.move == IntPtr.Zero);
            CheckChild(gui.focus, window, pid);
            foreach (int key in new int[] { 1, 2, 4, 5, 6, 16, 17, 18, 91, 92 })
                Require(GetAsyncKeyState(key) >= 0);
            Rect outer, visible;
            Require(GetWindowRect(window, out outer));
            Require(DwmGetWindowAttribute(window, 9, out visible, Marshal.SizeOf(typeof(Rect))) == 0);
            long hit = 0;
            if (width > 0) {
                // Never guess the transform of a scaled or cropped screenshot.
                Rect frame = outer;
                if (width != outer.right - outer.left || height != outer.bottom - outer.top) frame = visible;
                Require(width == frame.right - frame.left && height == frame.bottom - frame.top);
                var pt = new Point { x = checked(frame.left + x), y = checked(frame.top + y) };
                IntPtr child = WindowFromPoint(pt);
                CheckChild(child, window, pid);
                hit = child.ToInt64();
                Rect client;
                Require(GetClientRect(window, out client));
                Require(ScreenToClient(window, ref pt) && pt.x >= 0 && pt.y >= 0 &&
                    pt.x < client.right && pt.y < client.bottom);
            }
            Require(GetForegroundWindow() == window);
            return new { exe = name.ToString(), pid, created = created.ToString(),
                hwnd = window.ToInt64(), focus = gui.focus.ToInt64(), outer, visible, hit };
        } finally { CloseHandle(process); }
    }
}
'@
[GuardWindow]::Inspect([int]$env:PATA_X, [int]$env:PATA_Y, [int]$env:PATA_W, [int]$env:PATA_H) | ConvertTo-Json -Compress -Depth 3
`;

async function inspect(point) {
  const root = process.env.SystemRoot;
  if (process.platform !== "win32" || !root || !/^[a-z]:\\/i.test(root)) throw Error();
  const cwd = win32.join(root, "System32");
  const program = win32.join(cwd, "WindowsPowerShell", "v1.0", "powershell.exe");
  const { x = 0, y = 0, width = 0, height = 0 } = point || {};
  const { stdout } = await promisify(execFile)(program, ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], {
    cwd, windowsHide: true, timeout: 10000, maxBuffer: 256 * 1024,
    env: { ...process.env, PATA_X: String(x), PATA_Y: String(y), PATA_W: String(width), PATA_H: String(height) },
  });
  return JSON.parse(stdout);
}
module.exports = { inspect, script };
