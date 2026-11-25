"""在自己的进程里把 Blender 窗口「叫出来」，并回传实测状态。

为什么放在插件里而不是宿主：点击「独立窗口」时，宿主只撤掉无边框样式，
**从未嵌合过**的窗口它根本不去找，最小化的窗口它也不会还原；而插件就活在这扇
Blender 里，`GetForegroundWindow` 之后的事一步到位，还能拿到真实的可见性与矩形。
两侧分工：宿主负责「像素贴合 + 无边框」，这里负责「找窗口、还原、置顶、报状态」。

硬约束（与团队动态 16:37 派单一致）：

1. 只碰本进程自己的主窗口，绝不抢别的窗口焦点；
2. 隐藏或最小化必须先 `SW_RESTORE` / `SW_SHOWNORMAL`，恢复标题栏边框；
3. 完全落在屏幕外时挪回工作区，否则学生看到的是「有窗口但看不见」；
4. 每一步都留可读的 `failure` 码，不许静默吞掉。

本模块**不 import bpy**，方便在无头环境里直接测。
"""

import ctypes
import datetime
import os
from ctypes import wintypes

IS_WINDOWS = hasattr(ctypes, "windll")

# 失败码：给网页直接展示，不用再翻译英文内部名。
FAILURE_TEXT = {
    "blender_window_missing": "没找到 Blender 主窗口",
    "window_minimized": "Blender 窗口还是最小化状态",
    "window_hidden": "Blender 窗口被隐藏了",
    "window_offscreen": "Blender 窗口跑到屏幕外面了",
    "focus_denied": "系统没让 Blender 抢到前台",
    "unsupported_platform": "这台机器不是 Windows，没法挪动原生窗口",
}

SW_HIDE = 0
SW_SHOWNORMAL = 1
SW_SHOWNOACTIVATE = 4
SW_RESTORE = 9

GWL_STYLE = -16
GWL_EXSTYLE = -20
WS_CAPTION = 0x00C00000
WS_THICKFRAME = 0x00040000
WS_MINIMIZEBOX = 0x00020000
WS_MAXIMIZEBOX = 0x00010000
WS_SYSMENU = 0x00080000
WS_EX_TOOLWINDOW = 0x00000080
WS_EX_APPWINDOW = 0x00040000

MONITOR_DEFAULTTONEAREST = 2
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_NOZORDER = 0x0004
SWP_NOACTIVATE = 0x0010
SWP_FRAMECHANGED = 0x0020
SWP_SHOWWINDOW = 0x0040
HWND_TOP = None
_UINTPTR_MASK = (1 << (ctypes.sizeof(ctypes.c_void_p) * 8)) - 1
_WNDENUMPROC = (
    ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    if IS_WINDOWS
    else None
)

# 判「有没有落在屏幕里」用工作区，标题栏被任务栏吃掉也算不可操作。
_ON_SCREEN_MIN_VISIBLE = 0.25


class RECT(ctypes.Structure):
    _fields_ = [
        ("left", wintypes.LONG),
        ("top", wintypes.LONG),
        ("right", wintypes.LONG),
        ("bottom", wintypes.LONG),
    ]


class MONITORINFO(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", RECT),
        ("rcWork", RECT),
        ("dwFlags", wintypes.DWORD),
    ]


def _user32():
    user32 = ctypes.windll.user32
    if not getattr(_user32, "_ready", False):
        user32.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(RECT)]
        user32.GetWindowRect.restype = wintypes.BOOL
        user32.GetClientRect.argtypes = [wintypes.HWND, ctypes.POINTER(RECT)]
        user32.GetClientRect.restype = wintypes.BOOL
        user32.ClientToScreen.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.POINT)]
        user32.ClientToScreen.restype = wintypes.BOOL
        user32.IsWindow.argtypes = [wintypes.HWND]
        user32.IsWindow.restype = wintypes.BOOL
        user32.IsWindowVisible.argtypes = [wintypes.HWND]
        user32.IsWindowVisible.restype = wintypes.BOOL
        user32.IsIconic.argtypes = [wintypes.HWND]
        user32.IsIconic.restype = wintypes.BOOL
        user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        user32.ShowWindow.restype = wintypes.BOOL
        user32.GetForegroundWindow.argtypes = []
        user32.GetForegroundWindow.restype = wintypes.HWND
        user32.EnumWindows.argtypes = [_WNDENUMPROC, wintypes.LPARAM]
        user32.EnumWindows.restype = wintypes.BOOL
        user32.GetWindow.argtypes = [wintypes.HWND, wintypes.UINT]
        user32.GetWindow.restype = wintypes.HWND
        user32.GetWindowTextLengthW.argtypes = [wintypes.HWND]
        user32.GetWindowTextLengthW.restype = ctypes.c_int
        user32.GetWindowTextW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        user32.GetWindowTextW.restype = ctypes.c_int
        user32.GetClassNameW.argtypes = [wintypes.HWND, wintypes.LPWSTR, ctypes.c_int]
        user32.GetClassNameW.restype = ctypes.c_int
        user32.GetWindowThreadProcessId.argtypes = [
            wintypes.HWND,
            ctypes.POINTER(wintypes.DWORD),
        ]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
        user32.MonitorFromWindow.argtypes = [wintypes.HWND, wintypes.DWORD]
        user32.MonitorFromWindow.restype = wintypes.HMONITOR
        user32.GetMonitorInfoW.argtypes = [
            wintypes.HMONITOR,
            ctypes.POINTER(MONITORINFO),
        ]
        user32.GetMonitorInfoW.restype = wintypes.BOOL
        user32.SetWindowPos.argtypes = [
            wintypes.HWND,
            wintypes.HWND,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            ctypes.c_int,
            wintypes.UINT,
        ]
        user32.SetWindowPos.restype = wintypes.BOOL
        user32.BringWindowToTop.argtypes = [wintypes.HWND]
        user32.BringWindowToTop.restype = wintypes.BOOL
        user32.SetForegroundWindow.argtypes = [wintypes.HWND]
        user32.SetForegroundWindow.restype = wintypes.BOOL
        user32.AttachThreadInput.argtypes = [
            wintypes.DWORD,
            wintypes.DWORD,
            wintypes.BOOL,
        ]
        user32.AttachThreadInput.restype = wintypes.BOOL
        user32.GetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int]
        user32.GetWindowLongPtrW.restype = ctypes.c_void_p
        user32.SetWindowLongPtrW.argtypes = [wintypes.HWND, ctypes.c_int, ctypes.c_void_p]
        user32.SetWindowLongPtrW.restype = ctypes.c_void_p
        _user32._ready = True
    return user32


def _now():
    moment = datetime.datetime.now(datetime.timezone.utc)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _rect_payload(rect):
    return {
        "x": int(rect.left),
        "y": int(rect.top),
        "w": int(rect.right - rect.left),
        "h": int(rect.bottom - rect.top),
    }


def _work_area(hwnd):
    if not hwnd:
        return None
    user32 = _user32()
    info = MONITORINFO()
    info.cbSize = ctypes.sizeof(MONITORINFO)
    monitor = user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST)
    if not monitor or not user32.GetMonitorInfoW(monitor, ctypes.byref(info)):
        return None
    return info.rcWork


def visible_ratio(rect, work):
    """窗口矩形落在工作区里的面积占比；判「学生能不能真的看见它」。"""
    if rect is None or work is None:
        return 0.0
    width = max(1, rect["w"])
    height = max(1, rect["h"])
    left = max(rect["x"], work.left)
    top = max(rect["y"], work.top)
    right = min(rect["x"] + rect["w"], work.right)
    bottom = min(rect["y"] + rect["h"], work.bottom)
    if right <= left or bottom <= top:
        return 0.0
    return ((right - left) * (bottom - top)) / float(width * height)


def _enumerate_top_level():
    """本进程的全部顶层窗口句柄。隐藏的也列出来——隐藏的才更需要被叫回来。"""
    if not IS_WINDOWS or _WNDENUMPROC is None:
        return []
    user32 = _user32()
    handles = []

    def _visit(hwnd, _lparam):
        try:
            if hwnd:
                handles.append(int(hwnd))
        except Exception:
            pass
        return True

    callback = _WNDENUMPROC(_visit)
    try:
        user32.EnumWindows(callback, 0)
    except (OSError, ValueError, ctypes.ArgumentError):
        return []
    return handles


def _window_pid(hwnd):
    if not hwnd:
        return 0
    user32 = _user32()
    owner = wintypes.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
    return int(owner.value)


def _class_name(hwnd):
    if not hwnd:
        return ""
    buffer = ctypes.create_unicode_buffer(256)
    _user32().GetClassNameW(hwnd, buffer, len(buffer))
    return buffer.value


def _title(hwnd):
    if not hwnd:
        return ""
    length = _user32().GetWindowTextLengthW(hwnd)
    if length <= 0:
        return ""
    buffer = ctypes.create_unicode_buffer(length + 1)
    _user32().GetWindowTextW(hwnd, buffer, len(buffer))
    return buffer.value


def find_main_window(pid=None):
    """按进程找 Blender 主窗口：GHOST 窗口类优先，其次面积最大的顶层窗口。

    不看 `IsWindowVisible`：隐藏/最小化的窗口正是要找的那一个。
    工具窗口样式不直接排除——宿主贴过无边框后会给主窗口加上 `WS_EX_TOOLWINDOW`，
    排除掉就再也叫不回来了；这里改成扣分，让「像主窗口」的那个胜出。
    """
    target = int(pid) if pid else os.getpid()
    user32 = _user32()
    best = None
    best_score = None
    for hwnd in _enumerate_top_level():
        if _window_pid(hwnd) != target:
            continue
        class_name = _class_name(hwnd)
        if class_name in ("IME", "MSCTFIME UI", "Default IME"):
            continue
        is_ghost = "GHOST" in class_name.upper()
        owner = user32.GetWindow(hwnd, 4) or 0  # GW_OWNER：属主弹窗不算主窗口
        if owner != 0 and not is_ghost:
            continue
        rect = RECT()
        if not user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            continue
        area = max(1, rect.right - rect.left) * max(1, rect.bottom - rect.top)
        score = area
        if is_ghost:
            score += 1 << 48
        if int(user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE) or 0) & WS_EX_TOOLWINDOW:
            score -= 1 << 40
        if not _title(hwnd):
            score -= 1 << 20
        if best_score is None or score > best_score:
            best_score = score
            best = hwnd
    return best


def describe(hwnd=None, pid=None):
    """只读状态快照：不做任何改动，给「现在到底怎么样」一个实测答案。"""
    if not IS_WINDOWS:
        return _report(None, pid, failure="unsupported_platform")
    try:
        user32 = _user32()
        handle = hwnd
        if handle is None:
            handle = find_main_window(pid)
        if not handle or not user32.IsWindow(handle):
            return _report(None, pid, failure="blender_window_missing")
        rect = RECT()
        if not user32.GetWindowRect(handle, ctypes.byref(rect)):
            return _report(None, pid, failure="blender_window_missing")
        payload = _rect_payload(rect)
        work = _work_area(handle)
        visible = bool(user32.IsWindowVisible(handle))
        minimized = bool(user32.IsIconic(handle))
        foreground = user32.GetForegroundWindow() == handle
        ratio = visible_ratio(payload, work)
        on_screen = ratio >= _ON_SCREEN_MIN_VISIBLE
        failure = None
        if minimized:
            failure = "window_minimized"
        elif not visible:
            failure = "window_hidden"
        elif not on_screen:
            failure = "window_offscreen"
        return _report(
            handle,
            pid,
            rect=payload,
            visible=visible,
            minimized=minimized,
            foreground=foreground,
            on_screen=on_screen,
            work_area=_rect_payload(work) if work is not None else None,
            failure=failure,
        )
    except (OSError, ValueError, ctypes.ArgumentError):
        return _report(None, pid, failure="blender_window_missing")


def ensure_frame_style(hwnd):
    """恢复标题栏与边框：无边框样式还留着的话，学生既拖不动也看不到标题。"""
    if not hwnd:
        return False
    user32 = _user32()
    style = user32.GetWindowLongPtrW(hwnd, GWL_STYLE) or 0
    style = int(style) & _UINTPTR_MASK
    if style & WS_CAPTION and style & WS_THICKFRAME:
        return False
    restored = (style | (WS_CAPTION | WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU)) & _UINTPTR_MASK
    user32.SetWindowLongPtrW(hwnd, GWL_STYLE, ctypes.c_void_p(restored))
    style_ex = int(user32.GetWindowLongPtrW(hwnd, GWL_EXSTYLE) or 0) & _UINTPTR_MASK
    style_ex = ((style_ex | WS_EX_APPWINDOW) & ~WS_EX_TOOLWINDOW) & _UINTPTR_MASK
    user32.SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ctypes.c_void_p(style_ex))
    user32.SetWindowPos(
        hwnd,
        HWND_TOP,
        0,
        0,
        0,
        0,
        SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
    )
    return True


def clamp_into_work_area(hwnd, rect):
    """整块落在屏幕外时挪回工作区（保留尺寸，只挪位置）。"""
    if not hwnd or not rect:
        return False
    user32 = _user32()
    work = _work_area(hwnd)
    if work is None:
        return False
    width = min(rect["w"], max(320, work.right - work.left))
    height = min(rect["h"], max(240, work.bottom - work.top))
    x = rect["x"]
    y = rect["y"]
    if x + width <= work.left or x >= work.right:
        x = work.left + 40
    if y + height <= work.top or y >= work.bottom:
        y = work.top + 40
    x = max(work.left, min(x, work.right - width))
    y = max(work.top, min(y, work.bottom - height))
    if (x, y) == (rect["x"], rect["y"]):
        return False
    user32.SetWindowPos(hwnd, HWND_TOP, x, y, width, height, SWP_NOACTIVATE | SWP_SHOWWINDOW)
    return True


def _focus(hwnd):
    """置顶并抢前台。返回是否真的拿到前台（系统可能礼貌地拒绝）。"""
    if not hwnd:
        return False
    user32 = _user32()
    foreground = user32.GetForegroundWindow()
    user32.BringWindowToTop(hwnd)
    user32.SetForegroundWindow(hwnd)
    if user32.GetForegroundWindow() == hwnd:
        return True
    # 前台锁：把本窗口的输入队列挂到当前前台线程上再试一次。
    target_thread = user32.GetWindowThreadProcessId(hwnd, None)
    foreground_thread = user32.GetWindowThreadProcessId(foreground, None) if foreground else 0
    attached = False
    if foreground_thread and target_thread and foreground_thread != target_thread:
        attached = bool(user32.AttachThreadInput(foreground_thread, target_thread, True))
    try:
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
    finally:
        if attached:
            user32.AttachThreadInput(foreground_thread, target_thread, False)
    return user32.GetForegroundWindow() == hwnd


def reveal(pid=None, focus=True, restore_frame=True):
    """把 Blender 主窗口叫到学生眼前，并回传实测结果。"""
    if not IS_WINDOWS:
        return _report(None, pid, failure="unsupported_platform")
    try:
        user32 = _user32()
        hwnd = find_main_window(pid)
        if not hwnd or not user32.IsWindow(hwnd):
            return _report(None, pid, failure="blender_window_missing")

        if restore_frame:
            ensure_frame_style(hwnd)
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, SW_RESTORE)
        elif not user32.IsWindowVisible(hwnd):
            user32.ShowWindow(hwnd, SW_SHOWNORMAL)

        rect = RECT()
        if user32.GetWindowRect(hwnd, ctypes.byref(rect)):
            clamp_into_work_area(hwnd, _rect_payload(rect))
        if focus:
            got_focus = _focus(hwnd)
        else:
            got_focus = user32.GetForegroundWindow() == hwnd
            if not got_focus:
                user32.SetWindowPos(
                    hwnd, HWND_TOP, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE
                )

        report = describe(hwnd, pid)
        if focus and not got_focus and report["failure"] is None:
            report["failure"] = "focus_denied"
            report["failureText"] = FAILURE_TEXT["focus_denied"]
        report["actedAt"] = _now()
        return report
    except (OSError, ValueError, ctypes.ArgumentError):
        return _report(None, pid, failure="blender_window_missing")


def _report(
    hwnd,
    pid,
    rect=None,
    visible=False,
    minimized=False,
    foreground=False,
    on_screen=False,
    work_area=None,
    failure=None,
):
    return {
        "hwnd": int(hwnd) if hwnd else 0,
        "pid": int(pid) if pid else 0,
        "visible": bool(visible),
        "minimized": bool(minimized),
        "foreground": bool(foreground),
        "onScreen": bool(on_screen),
        "rect": rect,
        "workArea": work_area,
        "failure": failure,
        "failureText": FAILURE_TEXT.get(failure) if failure else None,
        "checkedAt": _now(),
    }
