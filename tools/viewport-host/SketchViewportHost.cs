using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace SketchViewportHost {
    internal static class Native {
        public delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);

        [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc cb, IntPtr lParam);
        [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
        [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] public static extern IntPtr GetWindow(IntPtr hwnd, uint cmd);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int maxCount);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, StringBuilder text, int maxCount);
        [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
        [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int nCmdShow);
        [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] public static extern IntPtr GetWindowLongPtr64(IntPtr hwnd, int index);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] public static extern IntPtr SetWindowLongPtr64(IntPtr hwnd, int index, IntPtr value);
        [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] public static extern int GetWindowLong32(IntPtr hwnd, int index);
        [DllImport("user32.dll", EntryPoint = "SetWindowLongW")] public static extern int SetWindowLong32(IntPtr hwnd, int index, int value);
        [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
        [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
        [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hwnd);
        [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);

        public static IntPtr GetWindowLongPtr(IntPtr hwnd, int index) {
            return IntPtr.Size == 8 ? GetWindowLongPtr64(hwnd, index) : new IntPtr(GetWindowLong32(hwnd, index));
        }

        public static IntPtr SetWindowLongPtr(IntPtr hwnd, int index, IntPtr value) {
            return IntPtr.Size == 8 ? SetWindowLongPtr64(hwnd, index, value) : new IntPtr(SetWindowLong32(hwnd, index, value.ToInt32()));
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
            public int Width { get { return Right - Left; } }
            public int Height { get { return Bottom - Top; } }
        }

        public const int GWL_STYLE = -16;
        public const int GWL_EXSTYLE = -20;
        public const long WS_POPUP = 0x80000000L;
        public const long WS_VISIBLE = 0x10000000L;
        public const long WS_CLIPSIBLINGS = 0x04000000L;
        public const long WS_CLIPCHILDREN = 0x02000000L;
        public const long WS_CAPTION = 0x00C00000L;
        public const long WS_THICKFRAME = 0x00040000L;
        public const long WS_MINIMIZEBOX = 0x00020000L;
        public const long WS_MAXIMIZEBOX = 0x00010000L;
        public const long WS_SYSMENU = 0x00080000L;
        public const long WS_EX_APPWINDOW = 0x00040000L;
        public const long WS_EX_TOOLWINDOW = 0x00000080L;

        public const int SW_HIDE = 0;
        public const int SW_SHOWNORMAL = 1;
        public const int SW_SHOWNOACTIVATE = 4;
        public const int SW_RESTORE = 9;

        public const uint SWP_NOSIZE = 0x0001;
        public const uint SWP_NOMOVE = 0x0002;
        public const uint SWP_NOZORDER = 0x0004;
        public const uint SWP_NOACTIVATE = 0x0010;
        public const uint SWP_FRAMECHANGED = 0x0020;
        public const uint SWP_SHOWWINDOW = 0x0040;
        public const uint GW_OWNER = 4;

        public static readonly IntPtr HWND_TOP = IntPtr.Zero;
        public static readonly IntPtr DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = new IntPtr(-4);
    }

    internal sealed class CommandState {
        public int Pid;
        public string Mode = "detached"; // inline | fullscreen | hidden | detached
        public int X;
        public int Y;
        public int W;
        public int H;
        public string HostTitle = "素描场景";
        public bool FocusRequested;
    }

    internal sealed class HostController : ApplicationContext {
        private readonly object _gate = new object();
        private readonly JavaScriptSerializer _json = new JavaScriptSerializer();
        private readonly System.Windows.Forms.Timer _timer;

        private CommandState _desired = new CommandState();
        private IntPtr _blenderHwnd = IntPtr.Zero;
        private int _blenderPid = 0;
        private long _savedStyle = 0;
        private long _savedExStyle = 0;
        private bool _styleModified = false;
        private Native.RECT _savedRect;
        private bool _hasSavedRect = false;
        private string _lastEmittedState = "";
        private IntPtr _lastForeground = IntPtr.Zero;

        public HostController() {
            _timer = new System.Windows.Forms.Timer();
            _timer.Interval = 45;
            _timer.Tick += OnTick;
            _timer.Start();

            Thread reader = new Thread(ReadStdinLoop);
            reader.IsBackground = true;
            reader.Start();
            Emit("ready", "viewport host initialized");
        }

        private void Emit(string status, string detail) {
            var payload = new Dictionary<string, object> {
                { "status", status },
                { "detail", detail },
                { "pid", _blenderPid },
                { "docked", _styleModified },
                { "hwnd", _blenderHwnd.ToInt64() }
            };
            string line = _json.Serialize(payload);
            if (line == _lastEmittedState) return;
            _lastEmittedState = line;
            try {
                Console.Out.WriteLine(line);
                Console.Out.Flush();
            } catch { }
        }

        private void ReadStdinLoop() {
            try {
                string line;
                while ((line = Console.In.ReadLine()) != null) {
                    line = line.Trim();
                    if (line.Length == 0) continue;
                    HandleJsonLine(line);
                }
            } catch { }
            // Parent connector exited: restore Blender cleanly and exit.
            try {
                lock (_gate) {
                    _desired = new CommandState { Mode = "detached", Pid = _blenderPid };
                }
                RestoreWindow();
            } catch { }
            ExitThread();
        }

        private void HandleJsonLine(string line) {
            try {
                var dict = _json.Deserialize<Dictionary<string, object>>(line);
                if (dict == null) return;
                string cmd = dict.ContainsKey("cmd") ? Convert.ToString(dict["cmd"]) : "";
                if (cmd == "quit") {
                    lock (_gate) {
                        _desired = new CommandState { Mode = "detached", Pid = _blenderPid };
                    }
                    RestoreWindow();
                    ExitThread();
                    return;
                }
                if (cmd == "detach") {
                    lock (_gate) {
                        _desired = new CommandState { Mode = "detached", Pid = _blenderPid };
                    }
                    return;
                }
                if (cmd == "sync") {
                    var next = new CommandState();
                    next.Pid = dict.ContainsKey("pid") && dict["pid"] != null ? Convert.ToInt32(dict["pid"]) : 0;
                    next.Mode = dict.ContainsKey("mode") && dict["mode"] != null ? Convert.ToString(dict["mode"]) : "detached";
                    next.X = dict.ContainsKey("x") && dict["x"] != null ? Convert.ToInt32(dict["x"]) : 0;
                    next.Y = dict.ContainsKey("y") && dict["y"] != null ? Convert.ToInt32(dict["y"]) : 0;
                    next.W = dict.ContainsKey("w") && dict["w"] != null ? Convert.ToInt32(dict["w"]) : 0;
                    next.H = dict.ContainsKey("h") && dict["h"] != null ? Convert.ToInt32(dict["h"]) : 0;
                    next.HostTitle = dict.ContainsKey("hostTitle") && dict["hostTitle"] != null ? Convert.ToString(dict["hostTitle"]) : "素描场景";
                    next.FocusRequested = dict.ContainsKey("focus") && dict["focus"] != null && Convert.ToBoolean(dict["focus"]);
                    lock (_gate) {
                        _desired = next;
                    }
                }
            } catch (Exception ex) {
                Emit("error", ex.Message);
            }
        }

        private static IntPtr FindBlenderMainWindow(int pid) {
            if (pid <= 0) return IntPtr.Zero;
            IntPtr best = IntPtr.Zero;
            long bestArea = -1;
            Native.EnumWindows((hwnd, lp) => {
                uint windowPid;
                Native.GetWindowThreadProcessId(hwnd, out windowPid);
                if ((int)windowPid != pid) return true;
                if (Native.GetWindow(hwnd, Native.GW_OWNER) != IntPtr.Zero) return true;
                var cls = new StringBuilder(128);
                Native.GetClassName(hwnd, cls, cls.Capacity);
                string className = cls.ToString();
                if (className == "IME" || className == "MSCTFIME UI") return true;
                Native.RECT rect;
                Native.GetWindowRect(hwnd, out rect);
                long area = (long)Math.Max(1, rect.Width) * Math.Max(1, rect.Height);
                if (className.IndexOf("GHOST", StringComparison.OrdinalIgnoreCase) >= 0) {
                    area += 100000000L;
                }
                if (area > bestArea) {
                    bestArea = area;
                    best = hwnd;
                }
                return true;
            }, IntPtr.Zero);
            return best;
        }

        private static IntPtr FindClassroomHostWindow(string titleNeedle, IntPtr excludeHwnd) {
            IntPtr found = IntPtr.Zero;
            Native.EnumWindows((hwnd, lp) => {
                if (hwnd == excludeHwnd || !Native.IsWindowVisible(hwnd)) return true;
                var sb = new StringBuilder(256);
                Native.GetWindowText(hwnd, sb, sb.Capacity);
                string title = sb.ToString();
                if (title.Length == 0) return true;
                if (title.IndexOf(titleNeedle, StringComparison.OrdinalIgnoreCase) >= 0 ||
                    title.IndexOf("素描场景", StringComparison.OrdinalIgnoreCase) >= 0) {
                    found = hwnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        private void EnsureBorderless(IntPtr hwnd) {
            if (_styleModified && _blenderHwnd == hwnd) return;
            if (_styleModified && _blenderHwnd != IntPtr.Zero && _blenderHwnd != hwnd) {
                RestoreWindow();
            }
            _blenderHwnd = hwnd;
            _savedStyle = Native.GetWindowLongPtr(hwnd, Native.GWL_STYLE).ToInt64();
            _savedExStyle = Native.GetWindowLongPtr(hwnd, Native.GWL_EXSTYLE).ToInt64();
            if (Native.GetWindowRect(hwnd, out _savedRect)) {
                _hasSavedRect = _savedRect.Width > 200 && _savedRect.Height > 200;
            }
            long newStyle = (_savedStyle & ~(Native.WS_CAPTION | Native.WS_THICKFRAME | Native.WS_MINIMIZEBOX | Native.WS_MAXIMIZEBOX | Native.WS_SYSMENU))
                | Native.WS_POPUP | Native.WS_VISIBLE | Native.WS_CLIPSIBLINGS | Native.WS_CLIPCHILDREN;
            long newExStyle = (_savedExStyle & ~Native.WS_EX_APPWINDOW) | Native.WS_EX_TOOLWINDOW;
            Native.SetWindowLongPtr(hwnd, Native.GWL_STYLE, new IntPtr(newStyle));
            Native.SetWindowLongPtr(hwnd, Native.GWL_EXSTYLE, new IntPtr(newExStyle));
            Native.SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0,
                Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_FRAMECHANGED);
            _styleModified = true;
        }

        private void RestoreWindow() {
            if (_blenderHwnd == IntPtr.Zero || !Native.IsWindow(_blenderHwnd)) {
                _blenderHwnd = IntPtr.Zero;
                _styleModified = false;
                return;
            }
            if (_styleModified) {
                Native.SetWindowLongPtr(_blenderHwnd, Native.GWL_STYLE, new IntPtr(_savedStyle));
                Native.SetWindowLongPtr(_blenderHwnd, Native.GWL_EXSTYLE, new IntPtr(_savedExStyle));
                if (_hasSavedRect) {
                    Native.SetWindowPos(_blenderHwnd, Native.HWND_TOP,
                        _savedRect.Left, _savedRect.Top, _savedRect.Width, _savedRect.Height,
                        Native.SWP_FRAMECHANGED | Native.SWP_SHOWWINDOW | Native.SWP_NOACTIVATE);
                } else {
                    Native.SetWindowPos(_blenderHwnd, Native.HWND_TOP, 0, 0, 0, 0,
                        Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_FRAMECHANGED | Native.SWP_SHOWWINDOW | Native.SWP_NOACTIVATE);
                }
                Native.ShowWindow(_blenderHwnd, Native.SW_SHOWNORMAL);
                _styleModified = false;
            }
        }

        private bool BelongsToPid(IntPtr hwnd, int pid) {
            if (hwnd == IntPtr.Zero || pid <= 0) return false;
            uint windowPid;
            Native.GetWindowThreadProcessId(hwnd, out windowPid);
            return (int)windowPid == pid;
        }

        private void OnTick(object sender, EventArgs e) {
            CommandState state;
            lock (_gate) {
                state = new CommandState {
                    Pid = _desired.Pid,
                    Mode = _desired.Mode,
                    X = _desired.X,
                    Y = _desired.Y,
                    W = _desired.W,
                    H = _desired.H,
                    HostTitle = _desired.HostTitle,
                    FocusRequested = _desired.FocusRequested
                };
                _desired.FocusRequested = false;
            }

            if (state.Pid <= 0 || state.Mode == "detached") {
                if (_styleModified) {
                    RestoreWindow();
                    Emit("detached", "restored native blender frame");
                }
                _blenderPid = state.Pid;
                return;
            }

            if (state.Pid != _blenderPid || _blenderHwnd == IntPtr.Zero || !Native.IsWindow(_blenderHwnd)) {
                if (_styleModified && _blenderHwnd != IntPtr.Zero) RestoreWindow();
                _blenderPid = state.Pid;
                _blenderHwnd = FindBlenderMainWindow(state.Pid);
                if (_blenderHwnd == IntPtr.Zero) {
                    Emit("waiting", "waiting for blender main window");
                    return;
                }
            }

            if (state.Mode == "hidden") {
                if (Native.IsWindowVisible(_blenderHwnd)) {
                    Native.ShowWindow(_blenderHwnd, Native.SW_HIDE);
                }
                Emit("hidden", "blender viewport parked");
                return;
            }

            if (state.W < 120 || state.H < 90) {
                return;
            }

            IntPtr hostHwnd = FindClassroomHostWindow(state.HostTitle, _blenderHwnd);
            if (hostHwnd != IntPtr.Zero && Native.IsIconic(hostHwnd)) {
                if (Native.IsWindowVisible(_blenderHwnd)) {
                    Native.ShowWindow(_blenderHwnd, Native.SW_HIDE);
                }
                Emit("minimized", "classroom host minimized");
                return;
            }

            EnsureBorderless(_blenderHwnd);

            IntPtr fg = Native.GetForegroundWindow();
            bool hostActive = hostHwnd != IntPtr.Zero && fg == hostHwnd;
            bool blenderActive = fg == _blenderHwnd || BelongsToPid(fg, _blenderPid);

            Native.RECT currentRect;
            Native.GetWindowRect(_blenderHwnd, out currentRect);
            bool moved = currentRect.Left != state.X || currentRect.Top != state.Y ||
                         currentRect.Width != state.W || currentRect.Height != state.H;
            bool hiddenNow = !Native.IsWindowVisible(_blenderHwnd);

            if (state.FocusRequested) {
                Native.SetWindowPos(_blenderHwnd, Native.HWND_TOP, state.X, state.Y, state.W, state.H,
                    Native.SWP_SHOWWINDOW);
                Native.BringWindowToTop(_blenderHwnd);
                Native.SetForegroundWindow(_blenderHwnd);
            } else if (hostActive) {
                // Keep Blender seamlessly seated right above the active classroom browser window without stealing keyboard focus from left panel.
                if (moved || hiddenNow || _lastForeground != fg) {
                    Native.SetWindowPos(_blenderHwnd, Native.HWND_TOP, state.X, state.Y, state.W, state.H,
                        Native.SWP_NOACTIVATE | Native.SWP_SHOWWINDOW);
                }
            } else if (blenderActive) {
                if (moved || hiddenNow) {
                    Native.SetWindowPos(_blenderHwnd, IntPtr.Zero, state.X, state.Y, state.W, state.H,
                        Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_SHOWWINDOW);
                }
                if (hostHwnd != IntPtr.Zero && _lastForeground != fg) {
                    // Glue classroom window directly behind Blender so left teaching panel stays visible beside Blender.
                    Native.SetWindowPos(hostHwnd, _blenderHwnd, 0, 0, 0, 0,
                        Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
                }
            } else {
                // User switched to another unrelated desktop app: never steal focus or float above it.
                if (moved) {
                    Native.SetWindowPos(_blenderHwnd, IntPtr.Zero, state.X, state.Y, state.W, state.H,
                        Native.SWP_NOZORDER | Native.SWP_NOACTIVATE);
                }
            }

            _lastForeground = fg;
            Emit(state.Mode == "fullscreen" ? "fullscreen" : "inline",
                 blenderActive ? "input_active" : "viewport_ready");
        }
    }

    internal static class Program {
        [STAThread]
        private static void Main() {
            try {
                Native.SetProcessDpiAwarenessContext(Native.DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            } catch {
                try { Native.SetProcessDPIAware(); } catch { }
            }
            Application.Run(new HostController());
        }
    }
}
