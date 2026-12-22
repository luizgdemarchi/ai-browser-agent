// Compiled in the Windows PowerShell child. No native addon or unpacked file
// is required. The input hooks never do I/O, translate characters or read
// pointer positions. Only a pause decision crosses the local pipe.
const source = String.raw`
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;

public sealed class ActivityFilter {
    long until;
    long firstEscape = -1000;
    bool held;

    public void Arm(long now) {
        Interlocked.Exchange(ref until, now + 3000);
    }

    string Human(long now) {
        if (now >= Interlocked.Read(ref until)) return null;
        Interlocked.Exchange(ref until, 0);
        return "pause";
    }

    public string Mouse(int flags, long now) {
        // LLMHF_INJECTED | LLMHF_LOWER_IL_INJECTED
        return (flags & 0x03) == 0 ? Human(now) : null;
    }

    public string Keyboard(int flags, bool escape, long now) {
        // LLKHF_INJECTED | LLKHF_LOWER_IL_INJECTED
        if ((flags & 0x12) != 0) return null;
        if ((flags & 0x80) != 0) { // LLKHF_UP
            if (escape) held = false;
            return null;
        }
        if (!escape) firstEscape = -1000;
        else {
            if (held) return null;
            held = true;
            if (now - firstEscape <= 600) {
                firstEscape = -1000;
                Interlocked.Exchange(ref until, 0);
                return "stop";
            }
            firstEscape = now;
        }
        return Human(now);
    }
}

public static class LocalActivity {
    delegate IntPtr Hook(int code, IntPtr message, IntPtr data);
    [DllImport("user32.dll", ExactSpelling = true)]
    static extern IntPtr SetWindowsHookExW(int type, Hook callback, IntPtr module, uint thread);
    [DllImport("user32.dll")]
    static extern bool UnhookWindowsHookEx(IntPtr hook);
    [DllImport("user32.dll")]
    static extern IntPtr CallNextHookEx(IntPtr hook, int code, IntPtr message, IntPtr data);
    [DllImport("kernel32.dll", ExactSpelling = true)]
    static extern IntPtr GetModuleHandleW(IntPtr name);

    static readonly Stopwatch clock = Stopwatch.StartNew();
    static readonly ActivityFilter filter = new ActivityFilter();
    static readonly Hook keyboard = Keyboard, mouse = Mouse;
    static volatile bool closed;
    static string pending;

    // The first fields of KBDLLHOOKSTRUCT and MSLLHOOKSTRUCT have fixed
    // DWORD offsets on both x64 and ARM64. Always forward, including Esc.
    static IntPtr Keyboard(int code, IntPtr message, IntPtr data) {
        if (code == 0)
            pending = filter.Keyboard(Marshal.ReadInt32(data, 8),
                Marshal.ReadInt32(data) == 0x1B, clock.ElapsedMilliseconds) ?? pending;
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    static IntPtr Mouse(int code, IntPtr message, IntPtr data) {
        if (code == 0 && pending == null)
            pending = filter.Mouse(Marshal.ReadInt32(data, 12), clock.ElapsedMilliseconds);
        return CallNextHookEx(IntPtr.Zero, code, message, data);
    }

    // EOF also stops observation if the tray process crashes.
    static void Listen() {
        try {
            using (var input = Console.OpenStandardInput())
                while (input.ReadByte() == 'a') filter.Arm(clock.ElapsedMilliseconds);
        } catch (System.IO.IOException) {
        } finally { closed = true; }
    }

    public static void Run() {
        var module = GetModuleHandleW(IntPtr.Zero);
        var k = SetWindowsHookExW(13, keyboard, module, 0);
        if (k == IntPtr.Zero) return;
        var m = IntPtr.Zero;
        try {
            m = SetWindowsHookExW(14, mouse, module, 0);
            if (m == IntPtr.Zero) return;
            new Thread(Listen) { IsBackground = true }.Start();
            long heartbeat = 0;
            using (var timer = new System.Windows.Forms.Timer { Interval = 16 }) {
                timer.Tick += delegate {
                    if (closed) { Application.ExitThread(); return; }
                    if (clock.ElapsedMilliseconds >= heartbeat) {
                        Console.WriteLine(heartbeat == 0 ? "ready" : "alive");
                        heartbeat = clock.ElapsedMilliseconds + 1000;
                    }
                    if (pending != null) {
                        Console.WriteLine(pending);
                        pending = null;
                    }
                };
                timer.Start();
                Application.Run();
            }
        } finally {
            if (m != IntPtr.Zero) UnhookWindowsHookEx(m);
            UnhookWindowsHookEx(k);
        }
    }
}
`;

const compile = "$ErrorActionPreference = 'Stop'\nAdd-Type -ReferencedAssemblies System.dll,System.Windows.Forms.dll -TypeDefinition @'\n" +
  source + "\n'@\n";
module.exports = { compile };
