// AI Desk computer-use helper: screenshots, mouse and keyboard for the primary screen, driven by one command per line
// on stdin, one reply per line on stdout ("ok ..." or "err ..."). Coordinates are physical screen pixels.
//   size                          -> ok <w> <h>
//   shot <file> <maxWidth>        -> ok <screenW> <screenH> <imageW> <imageH>   (JPEG)
//   cursor                        -> ok <x> <y>
//   move <x> <y>
//   click <x> <y> <left|right|middle> <count>
//   drag <x1> <y1> <x2> <y2>
//   scroll <x> <y> <notchesDown> <notchesRight>
//   type <base64 of UTF-8 text>
//   key <combo, e.g. ctrl+shift+s, enter, alt+tab>
//   fg                            -> ok <pid> <title>   (the foreground window)
//   who <x> <y>                   -> ok <pid> <title>   (the window under a point)
// Argument 1: the process id of AI Desk. AI Desk steps aside: before a screenshot, and before input that would land on
// it, its windows are minimized (AI Desk shows itself again for permission prompts and at the end of the turn). Input
// that would still land on AI Desk is refused, so a model can never press AI Desk's permission buttons for itself.
// Argument 2 (tests only): a process id; input is refused unless it lands on that process's windows.
// Build: csc /nologo /target:exe /out:desk_input.exe /r:System.Drawing.dll /r:System.Windows.Forms.dll desk_input.cs
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

static class DeskInput
{
    [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] static extern bool GetCursorPos(out POINT p);
    [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(POINT p);
    [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll")] static extern int GetSystemMetrics(int index);
    [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);

    [StructLayout(LayoutKind.Sequential)] struct POINT { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr extra; }
    [StructLayout(LayoutKind.Explicit)] struct INPUTUNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
    [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public INPUTUNION u; }

    const uint INPUT_MOUSE = 0, INPUT_KEYBOARD = 1;
    const uint KEYUP = 0x2, UNICODE = 0x4, EXTENDED = 0x1;
    const uint MOVE = 0x1, LDOWN = 0x2, LUP = 0x4, RDOWN = 0x8, RUP = 0x10, MDOWN = 0x20, MUP = 0x40, WHEEL = 0x800, HWHEEL = 0x1000;

    static uint deskPid, onlyPid;
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int max);
    delegate bool EnumProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr hwnd, int cmd);

    static void Main(string[] args)
    {
        try { if (!SetProcessDpiAwarenessContext(new IntPtr(-4))) SetProcessDPIAware(); } catch { SetProcessDPIAware(); }
        if (args.Length > 0) uint.TryParse(args[0], out deskPid);
        if (args.Length > 1) uint.TryParse(args[1], out onlyPid);
        Console.OutputEncoding = new UTF8Encoding(false);
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            string reply;
            try { reply = Run(line.Trim()); } catch (Exception e) { reply = "err " + e.Message.Replace('\n', ' '); }
            Console.WriteLine(reply);
            Console.Out.Flush();
        }
    }

    static string Run(string line)
    {
        if (line.Length == 0) return "err empty";
        string[] a = line.Split(' ');
        switch (a[0])
        {
            case "size": { Rectangle b = Screen.PrimaryScreen.Bounds; return "ok " + b.Width + " " + b.Height; }
            case "shot": { int sp = line.LastIndexOf(' '); return Shot(line.Substring(5, sp - 5), int.Parse(line.Substring(sp + 1))); } // the path may contain spaces
            case "cursor": { POINT p; GetCursorPos(out p); return "ok " + p.X + " " + p.Y; }
            case "who": { POINT p; p.X = int.Parse(a[1]); p.Y = int.Parse(a[2]); IntPtr w = WindowFromPoint(p); StringBuilder sb = new StringBuilder(256); GetWindowText(GetAncestor(w, 2), sb, 256); return "ok " + OwnerPid(w) + " " + sb.ToString(); }
            case "fg": { IntPtr w = GetForegroundWindow(); uint pid; GetWindowThreadProcessId(w, out pid); StringBuilder sb = new StringBuilder(256); GetWindowText(w, sb, 256); return "ok " + pid + " " + sb.ToString().Replace('\n', ' '); }
            case "move": { int x = int.Parse(a[1]), y = int.Parse(a[2]); string g = Guard(x, y); if (g != null) return g; SetCursorPos(x, y); return "ok"; }
            case "click": return Click(int.Parse(a[1]), int.Parse(a[2]), a.Length > 3 ? a[3] : "left", a.Length > 4 ? int.Parse(a[4]) : 1);
            case "drag": return Drag(int.Parse(a[1]), int.Parse(a[2]), int.Parse(a[3]), int.Parse(a[4]));
            case "scroll": return Scroll(int.Parse(a[1]), int.Parse(a[2]), int.Parse(a[3]), a.Length > 4 ? int.Parse(a[4]) : 0);
            case "type": { string g = GuardFocus(); if (g != null) return g; return TypeText(Encoding.UTF8.GetString(Convert.FromBase64String(a[1]))); }
            case "key": { string g = GuardFocus(); if (g != null) return g; return Key(a[1]); }
            default: return "err unknown command " + a[0];
        }
    }

    // ---------- protection: never act on AI Desk itself ----------
    static uint OwnerPid(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero) return 0;
        IntPtr root = GetAncestor(hwnd, 2);
        uint pid; GetWindowThreadProcessId(root != IntPtr.Zero ? root : hwnd, out pid);
        return pid;
    }
    // Minimizes AI Desk's visible windows; true if it had to.
    static bool StepAside()
    {
        if (deskPid == 0) return false;
        List<IntPtr> shown = new List<IntPtr>();
        EnumWindows((h, l) => { uint pid; GetWindowThreadProcessId(h, out pid); if (pid == deskPid && IsWindowVisible(h) && !IsIconic(h)) shown.Add(h); return true; }, IntPtr.Zero);
        foreach (IntPtr h in shown) ShowWindow(h, 6);
        if (shown.Count > 0) Thread.Sleep(400);
        return shown.Count > 0;
    }
    static string Refuse(uint pid, string what)
    {
        if (deskPid != 0 && pid == deskPid) return "err refused: " + what + " is the AI Desk window, which the model cannot control";
        if (onlyPid != 0 && pid != onlyPid) return "err refused: " + what + " is outside the test window (test lock)";
        return null;
    }
    static bool IsDesk(IntPtr hwnd) { return Refuse(OwnerPid(hwnd), "") != null; }
    static string Guard(int x, int y)
    {
        POINT p; p.X = x; p.Y = y;
        uint pid = OwnerPid(WindowFromPoint(p));
        if (deskPid != 0 && pid == deskPid && StepAside()) pid = OwnerPid(WindowFromPoint(p));
        return Refuse(pid, "that point");
    }
    static string GuardFocus()
    {
        uint pid = OwnerPid(GetForegroundWindow());
        if (deskPid != 0 && pid == deskPid && StepAside()) pid = OwnerPid(GetForegroundWindow());
        return Refuse(pid, "the window with keyboard focus");
    }

    // ---------- screen ----------
    static string Shot(string file, int maxWidth)
    {
        StepAside();
        Rectangle b = Screen.PrimaryScreen.Bounds;
        using (Bitmap full = new Bitmap(b.Width, b.Height, PixelFormat.Format24bppRgb))
        {
            using (Graphics g = Graphics.FromImage(full)) g.CopyFromScreen(b.Left, b.Top, 0, 0, b.Size, CopyPixelOperation.SourceCopy);
            DrawCursor(full, b);
            int w = b.Width, h = b.Height;
            if (maxWidth > 0 && w > maxWidth) { h = (int)Math.Round(h * (double)maxWidth / w); w = maxWidth; }
            using (Bitmap img = new Bitmap(w, h, PixelFormat.Format24bppRgb))
            {
                using (Graphics g = Graphics.FromImage(img)) { g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.DrawImage(full, 0, 0, w, h); }
                ImageCodecInfo jpeg = null;
                foreach (ImageCodecInfo c in ImageCodecInfo.GetImageEncoders()) if (c.MimeType == "image/jpeg") jpeg = c;
                EncoderParameters ep = new EncoderParameters(1);
                ep.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 82L);
                img.Save(file, jpeg, ep);
            }
            return "ok " + b.Width + " " + b.Height + " " + w + " " + h;
        }
    }
    static void DrawCursor(Bitmap bmp, Rectangle b)
    {
        POINT p; GetCursorPos(out p);
        int x = p.X - b.Left, y = p.Y - b.Top;
        using (Graphics g = Graphics.FromImage(bmp))
        {
            Point[] arrow = { new Point(x, y), new Point(x, y + 18), new Point(x + 5, y + 14), new Point(x + 9, y + 22), new Point(x + 12, y + 20), new Point(x + 8, y + 13), new Point(x + 14, y + 13) };
            g.FillPolygon(Brushes.White, arrow); g.DrawPolygon(Pens.Black, arrow);
        }
    }

    // ---------- mouse ----------
    static INPUT Mouse(uint flags, int data) { INPUT i = new INPUT(); i.type = INPUT_MOUSE; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; return i; }
    static void Send(params INPUT[] inputs) { SendInput((uint)inputs.Length, inputs, Marshal.SizeOf(typeof(INPUT))); }
    static string Click(int x, int y, string button, int count)
    {
        string g = Guard(x, y); if (g != null) return g;
        uint down = LDOWN, up = LUP;
        if (button == "right") { down = RDOWN; up = RUP; } else if (button == "middle") { down = MDOWN; up = MUP; }
        SetCursorPos(x, y); Thread.Sleep(40);
        for (int i = 0; i < Math.Max(1, Math.Min(3, count)); i++) { Send(Mouse(down, 0)); Thread.Sleep(25); Send(Mouse(up, 0)); Thread.Sleep(60); }
        return "ok";
    }
    static string Drag(int x1, int y1, int x2, int y2)
    {
        string g = Guard(x1, y1) ?? Guard(x2, y2); if (g != null) return g;
        SetCursorPos(x1, y1); Thread.Sleep(60); Send(Mouse(LDOWN, 0)); Thread.Sleep(80);
        for (int s = 1; s <= 12; s++) { SetCursorPos(x1 + (x2 - x1) * s / 12, y1 + (y2 - y1) * s / 12); Thread.Sleep(20); }
        Thread.Sleep(60); Send(Mouse(LUP, 0));
        return "ok";
    }
    static string Scroll(int x, int y, int down, int right)
    {
        string g = Guard(x, y); if (g != null) return g;
        SetCursorPos(x, y); Thread.Sleep(40);
        if (down != 0) Send(Mouse(WHEEL, -120 * down));
        if (right != 0) Send(Mouse(HWHEEL, 120 * right));
        return "ok";
    }

    // ---------- keyboard ----------
    static INPUT KeyIn(ushort vk, ushort scan, uint flags) { INPUT i = new INPUT(); i.type = INPUT_KEYBOARD; i.u.ki.wVk = vk; i.u.ki.wScan = scan; i.u.ki.dwFlags = flags; return i; }
    static string TypeText(string text)
    {
        foreach (char c in text.Replace("\r\n", "\n"))
        {
            if (c == '\n') { Send(KeyIn(0x0D, 0, 0), KeyIn(0x0D, 0, KEYUP)); }
            else if (c == '\t') { Send(KeyIn(0x09, 0, 0), KeyIn(0x09, 0, KEYUP)); }
            else Send(KeyIn(0, c, UNICODE), KeyIn(0, c, UNICODE | KEYUP));
            Thread.Sleep(4);
        }
        return "ok";
    }
    static readonly Dictionary<string, ushort> Keys = new Dictionary<string, ushort>(StringComparer.OrdinalIgnoreCase) {
        {"ctrl",0x11},{"control",0x11},{"shift",0x10},{"alt",0x12},{"win",0x5B},{"cmd",0x5B},{"super",0x5B},
        {"enter",0x0D},{"return",0x0D},{"esc",0x1B},{"escape",0x1B},{"tab",0x09},{"space",0x20},{"backspace",0x08},
        {"delete",0x2E},{"del",0x2E},{"insert",0x2D},{"home",0x24},{"end",0x23},{"pageup",0x21},{"pagedown",0x22},
        {"up",0x26},{"down",0x28},{"left",0x25},{"right",0x27},{"printscreen",0x2C},{"capslock",0x14},{"menu",0x5D},
        {"plus",0xBB},{"minus",0xBD},{"comma",0xBC},{"period",0xBE},{"slash",0xBF},
    };
    static readonly HashSet<ushort> Extended = new HashSet<ushort> { 0x2E, 0x2D, 0x24, 0x23, 0x21, 0x22, 0x26, 0x28, 0x25, 0x27, 0x5B, 0x5D };
    static ushort Vk(string name)
    {
        ushort vk;
        if (Keys.TryGetValue(name, out vk)) return vk;
        if (name.Length == 1) { char c = char.ToUpperInvariant(name[0]); if ((c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9')) return c; }
        if (name.Length >= 2 && (name[0] == 'f' || name[0] == 'F')) { int n; if (int.TryParse(name.Substring(1), out n) && n >= 1 && n <= 24) return (ushort)(0x70 + n - 1); }
        throw new Exception("unknown key " + name);
    }
    static string Key(string combo)
    {
        string[] parts = combo.Split('+');
        List<ushort> vks = new List<ushort>();
        foreach (string p in parts) if (p.Length > 0) vks.Add(Vk(p));
        foreach (ushort v in vks) Send(KeyIn(v, 0, Extended.Contains(v) ? EXTENDED : 0));
        Thread.Sleep(30);
        for (int i = vks.Count - 1; i >= 0; i--) Send(KeyIn(vks[i], 0, (Extended.Contains(vks[i]) ? EXTENDED : 0) | KEYUP));
        return "ok";
    }
}
