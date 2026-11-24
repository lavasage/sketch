"""轮询线程与主线程指令执行。

Blender 的 `bpy` 只能在主线程碰，所以线程只负责搬数据：
主线程把最新文档塞进 `Runner.document`，线程拿它去轮询；回来的指令进队列，
由主线程 `pump()` 取出来执行，回执再丢回 outbox 让线程发出去。
"""

import datetime
import os
import queue
import threading
import time
import traceback
import uuid

import bpy

from . import api, composition_carry, detect, frame, goal_ghost, render_queue, roles

POLL_INTERVAL = 1.0
# 能力事件按批上报：攒够 8 条或过了 2 秒就送，既不用每条一个请求，也不会让账本落后太多。
CAPABILITY_BATCH = 8
CAPABILITY_INTERVAL = 2.0
# 连接器暂时不在时留住最近这些事件重试，再多就丢最旧的：账本不该把内存吃光。
CAPABILITY_PENDING_MAX = 600


def _iso(seconds):
    """把 time.time() 的秒数转成连接器要求的 UTC 时刻。"""
    moment = datetime.datetime.fromtimestamp(seconds, datetime.timezone.utc)
    return moment.isoformat(timespec="milliseconds").replace("+00:00", "Z")


class Outcome(object):
    """一条指令的执行结果：要么成功带 result，要么失败带 error。"""

    def __init__(self, ok, result=None, code=None, message=None):
        self.ok = ok
        self.result = result
        self.code = code
        self.message = message


def _as_snapshot(command):
    return roles.snapshot(command["sessionId"], command["attemptId"])


def _ensure_guards():
    """只有课堂模板才挂关卡边界；别的文件不该被扩展改锁定状态。"""
    if roles.template_identity() is not None:
        roles.ensure_level_guards()


def _add_image(result, command, view=None):
    frame_path = command.get("framePath")
    render_path = command.get("renderPath")
    if isinstance(render_path, str) and render_path:
        result["renderState"] = "preview"
        try:
            if render_queue.schedule(render_path, view):
                result["renderState"] = "rendering"
        except Exception:
            traceback.print_exc()
    if not isinstance(frame_path, str) or not frame_path:
        return
    try:
        with goal_ghost.hide_during_capture():
            report = (
                frame.capture_view(frame_path, view["view"], view["lens"], view["frameAspect"])
                if view else frame.capture(frame_path, preview_only=bool(render_path))
            )
    except Exception:
        traceback.print_exc()
        return
    if report:
        result["frame"] = report


def run_command(command):
    """在主线程执行一条课堂指令。这里是唯一碰场景的地方。"""
    kind = command.get("type")
    try:
        if kind == "open_exercise":
            return _open_exercise(command)
        if kind in ("read_scene", "select_key_light", "save_submission", "capture_view"):
            if not roles.same_path(bpy.data.filepath, command.get("exercisePath")):
                return Outcome(
                    False,
                    code="different_project",
                    message="当前打开的不是这份练习，请切回课堂个人副本。",
                )
        if kind == "read_scene":
            lesson = command.get("lessonId")
            if (
                lesson in (roles.COMPOSITION_PLACE, roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION)
                and bpy.context.scene.get(roles.COMPOSITION_LESSON_ATTR) != lesson
            ):
                raise roles.RoleError("different_project", "请先在网页打开这一关，再检查。")
            _ensure_guards()
            result = {"snapshot": _as_snapshot(command)}
            if lesson == roles.COMPOSITION_PLACE:
                goal_ghost.refresh(bpy.context.scene, result["snapshot"], command.get("goalGhost"))
            composition_carry.save_checkpoint(command.get("checkpointPath"), result["snapshot"])
            composition_carry.save_space_checkpoint(command.get("spaceCheckpointPath"), result["snapshot"])
            # 检查时写上的学生角色要先落盘，下一关复制的才是这份，而不是打开练习时的旧文件。
            _persist_classroom_file()
            # 检查顺带出一张「我的画面」。连接器给了路径才拍，拍不出来不影响判分。
            _add_image(result, command)
            return Outcome(True, result)
        if kind == "select_key_light":
            _ensure_guards()
            roles.present_key_light()
            return Outcome(True, {"selectedRole": "key-light"})
        if kind == "save_submission":
            return _save_submission(command)
        if kind == "capture_view":
            return _capture_view(command)
        return Outcome(False, code="unsupported_command", message="扩展不认识这条指令：%s。" % kind)
    except roles.RoleError as exc:
        return Outcome(False, code=exc.code, message=exc.message)
    except Exception as exc:  # 指令里的任何异常都要变成可读回执，不能让在途租约悬着
        traceback.print_exc()
        return Outcome(False, code="execution_failed", message=str(exc))


def _collapse_file_browser():
    """开练时收起默认文件浏览器，把那一块改成 3D 视窗。没有界面时跳过。"""
    windows = getattr(bpy.context.window_manager, "windows", None)
    if not windows:
        return
    for window in windows:
        screen = window.screen
        if screen is None:
            continue
        for area in screen.areas:
            if area.type == "FILE_BROWSER":
                area.type = "VIEW_3D"


def _persist_classroom_file():
    if roles.template_identity() is None or not bpy.data.filepath:
        return
    try:
        bpy.ops.wm.save_mainfile()
    except RuntimeError:
        traceback.print_exc()


def _show_rendered_view():
    """打开练习后视口用渲染着色，学生看到的就是要交的画面。没有界面时跳过。"""
    context = bpy.context
    windows = getattr(context.window_manager, "windows", None)
    if not windows:
        return
    for window in windows:
        screen = window.screen
        if screen is None:
            continue
        for area in screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            shading = space.shading
            try:
                shading.type = "RENDERED"
                shading.use_scene_lights = True
                shading.use_scene_world = True
                # 关掉虚线父子关系线，避免构图和建模时画面被多余辅助线遮挡。
                if hasattr(space, "overlay"):
                    space.overlay.show_relationship_lines = False
            except Exception:
                continue


def _raise_host_window():
    """把正在执行指令的这扇 Blender 拉到前面。网页点「打开练习」时学生不用自己去找窗口。"""
    if os.name != "nt":
        return
    try:
        import ctypes
        from ctypes import wintypes

        user32 = ctypes.windll.user32
        pid = os.getpid()
        found = []

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def visit(hwnd, _lparam):
            if not user32.IsWindowVisible(hwnd):
                return True
            owner = wintypes.DWORD()
            user32.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
            if owner.value == pid:
                found.append(hwnd)
            return True

        user32.EnumWindows(visit, 0)
        if not found:
            return
        hwnd = found[0]
        if user32.IsIconic(hwnd):
            user32.ShowWindow(hwnd, 9)
        foreground = user32.GetForegroundWindow()
        window_thread = user32.GetWindowThreadProcessId(hwnd, None)
        foreground_thread = user32.GetWindowThreadProcessId(foreground, None)
        attached = False
        if foreground_thread and window_thread and foreground_thread != window_thread:
            attached = bool(user32.AttachThreadInput(foreground_thread, window_thread, True))
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
        if attached:
            user32.AttachThreadInput(foreground_thread, window_thread, False)
    except Exception:
        traceback.print_exc()


def _open_exercise(command):
    _raise_host_window()
    target = command.get("exercisePath")
    if not isinstance(target, str) or not target:
        return Outcome(False, code="invalid_request", message="打开指令缺少练习路径。")
    current = bpy.data.filepath
    if not roles.same_path(current, target):
        if current and bpy.data.is_dirty:
            if roles.template_identity() is not None:
                # 当前已经是课堂练习副本时，自动先保存再切下一关，不阻断正常跨关接续。
                try:
                    bpy.ops.wm.save_mainfile()
                except RuntimeError:
                    return Outcome(
                        False,
                        code="unsaved_changes",
                        message="当前文件有未保存的改动，先保存或放弃，再打开练习。",
                    )
            else:
                return Outcome(
                    False,
                    code="unsaved_changes",
                    message="当前文件有未保存的改动，先保存或放弃，再打开练习。",
                )
        bpy.ops.wm.open_mainfile(filepath=target)
    # 结构单元第 2、3 关从上关副本接续：角色表随练习附一份 setup.json，读到就换上。
    setup_file = os.path.join(os.path.dirname(target), "setup.json")
    if os.path.isfile(setup_file):
        with open(setup_file, encoding="utf-8") as handle:
            setup = handle.read()
        if bpy.context.scene.get("sketch_setup") != setup:
            bpy.context.scene["sketch_setup"] = setup
        from .student_objects import apply_isolate, ensure_requested_subjects

        apply_isolate(bpy.context.scene)
        ensure_requested_subjects(bpy.context.scene)
    roles.set_practice_lesson(command.get("practiceLessonId"))
    goal_ghost.clear()
    lesson_id = command.get("lessonId")
    if lesson_id in (roles.COMPOSITION_PLACE, roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION):
        roles.activate_composition_lesson(lesson_id)
    source = command.get("compositionSource")
    carried = bool(source and composition_carry.apply_to_shadow(source))
    _ensure_guards()
    goal_ghost.show_volume(bpy.context.scene)
    _collapse_file_browser()
    _show_rendered_view()
    if carried or roles.template_objects(bpy.context.scene) is None:
        roles.present_key_light()
    snapshot = _as_snapshot(command)
    # 开练初始化写入了角色表、守卫和视口设置，保存一次让文件保持干净，切下一关不会误报未保存。
    try:
        bpy.ops.wm.save_mainfile()
    except RuntimeError:
        pass
    return Outcome(True, {"snapshot": snapshot})


def _capture_view(command):
    """「拍一张」：只读学生当前视口，再按这一眼出图。

    观察状态与画面必须来自同一次调用：网页按回执 ID 去重，一个回执只算一个位置。
    """
    state = roles.capture_view_state()
    result = {"view": state["view"]}
    _add_image(result, command, state)
    return Outcome(True, result)


def _save_submission(command):
    artifact = command.get("artifactPath")
    if not isinstance(artifact, str) or not artifact:
        return Outcome(False, code="invalid_request", message="提交指令缺少保存路径。")
    snapshot = _as_snapshot(command)
    try:
        if "FINISHED" not in bpy.ops.wm.save_mainfile():
            return Outcome(False, code="save_failed", message="个人练习未能保存。")
        # copy=True：写出提交副本，学生继续留在当前练习。
        result = bpy.ops.wm.save_as_mainfile(filepath=artifact, copy=True, check_existing=False)
        if "FINISHED" not in result:
            return Outcome(False, code="save_failed", message="提交副本未能保存。")
    except RuntimeError:
        return Outcome(False, code="save_failed", message="练习保存失败，请检查本机可用空间和写入权限。")
    return Outcome(True, {"snapshot": snapshot})


class Runner(object):
    """一个 Blender 实例一条轮询线程；未配对时线程空转但不发请求。"""

    def __init__(self):
        self.queue = queue.Queue()
        self.outbox = queue.Queue()
        self.document = {"path": None, "template": None}
        self.base_url = ""
        self.token = ""
        self.instance_id = ""
        self.last_command = None
        self.last_command_payload = None
        self.last_error = ""
        self.last_poll_at = 0.0
        self.online = False
        # 连接器认定本窗口不是配对的目标（另一个窗口在用它）：此时收不到指令。
        self.superseded = False
        # 能力账本：只在上报的这份练习里采样，换练习就换一套检测状态。
        self.attempt_id = ""
        self.exercise_path = ""
        self.detector = detect.Controller()
        self._pending_events = []
        self._events_lock = threading.Lock()
        self._last_flush = 0.0
        self._thread = None
        self._stop = threading.Event()
        self._generation = 0

    # ------------------------------------------------------------- 生命周期

    def configure(self, base_url, token, instance_id):
        changed = (base_url, token, instance_id) != (self.base_url, self.token, self.instance_id)
        self.base_url = base_url
        self.token = token
        self.instance_id = instance_id
        if changed:
            self._generation += 1
        return changed

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._loop, name="sketch-classroom-poll")
        self._thread.daemon = True
        self._thread.start()

    def stop(self):
        self._stop.set()
        self._thread = None
        self.online = False

    @property
    def running(self):
        return bool(self._thread and self._thread.is_alive())

    # ------------------------------------------------------------- 线程侧

    def _loop(self):
        while not self._stop.is_set():
            generation = self._generation
            self._drain_outbox()
            if self.token and self.instance_id:
                try:
                    response = api.poll(
                        self.base_url, self.token, self.instance_id, dict(self.document)
                    )
                    if generation == self._generation:
                        self.queue.put(("poll", response))
                except api.ApiError as exc:
                    if generation == self._generation:
                        self.queue.put(("error", exc))
            self._stop.wait(POLL_INTERVAL)

    def _drain_outbox(self):
        while True:
            try:
                kind, payload = self.outbox.get_nowait()
            except queue.Empty:
                return
            try:
                if kind == "capabilities":
                    api.send_capability_events(
                        self.base_url,
                        self.token,
                        self.instance_id,
                        payload["attemptId"],
                        payload["events"],
                    )
                else:
                    api.send_receipt(self.base_url, self.token, payload)
            except api.ApiError as exc:
                # 只有「连不上」值得重试；被连接器拒收（换练习、已提交）就丢掉，
                # 否则缓冲会一直卡着同一批旧事件。
                if kind == "capabilities" and exc.status == 0:
                    self._requeue_capabilities(payload["events"])
                self.queue.put(("error", exc))

    # ------------------------------------------------------------- 主线程侧

    def pump(self):
        """主线程调用：刷新文档、采样能力、执行指令、把回执与能力事件排出去。"""
        self.document = roles.document()
        self._sample()
        self._flush_capabilities()
        executed = 0
        while True:
            try:
                kind, payload = self.queue.get_nowait()
            except queue.Empty:
                break
            if kind == "error":
                self.online = False
                self.last_error = str(payload)
                continue
            self.online = True
            self.last_error = ""
            self.last_poll_at = time.time()
            self.superseded = bool(payload.get("superseded"))
            if payload.get("command"):
                executed += 1
                self._handle_command(payload["command"])
        return executed

    def _handle_command(self, command):
        self.last_command = command.get("type")
        self.last_command_payload = command
        # 打开新练习会把文件换掉，旧练习的尾巴要在换之前排出去，
        # 否则连接器已经看到新文档，会以 attempt_not_connected 拒收。
        if command.get("type") == "open_exercise":
            self._flush_capabilities(force=True)
        outcome = run_command(command)
        receipt = {
            "protocolVersion": api.PROTOCOL_VERSION,
            "instanceId": self.instance_id,
            "commandId": command.get("commandId"),
            "attemptId": command.get("attemptId"),
            "leaseId": command.get("leaseId"),
            "templateId": command.get("templateId"),
            "templateVersion": command.get("templateVersion"),
            "outcome": "succeeded" if outcome.ok else "failed",
            "document": roles.document(),
        }
        if outcome.ok:
            receipt["result"] = outcome.result
            self.last_error = ""
        else:
            receipt["error"] = {"code": outcome.code, "message": outcome.message}
            self.last_error = outcome.message
        self.outbox.put(("receipt", receipt))
        if outcome.ok and command.get("attemptId") and command.get("exercisePath"):
            self.bind_attempt(command["attemptId"], command["exercisePath"])
        # 打开文件后计时器仍要活着，这里顺手把文档刷成新状态。
        self.document = roles.document()

    # ------------------------------------------------------------- 能力账本

    def bind_attempt(self, attempt_id, exercise_path):
        """绑定当前实练。换练习时重置检测器：上一份的状态不能拿来比。"""
        if (attempt_id, exercise_path) == (self.attempt_id, self.exercise_path):
            return
        self._flush_capabilities(force=True)
        with self._events_lock:
            self._pending_events = []
        self.attempt_id = attempt_id
        self.exercise_path = exercise_path
        self.detector = detect.Controller()

    def _sample(self):
        """4Hz 取一次状态差分。只在这份练习里采，别把别的工程操作记进来。"""
        if not self.attempt_id or not self.exercise_path or bpy.app.background:
            return
        if not roles.same_path(bpy.data.filepath, self.exercise_path):
            return
        try:
            sample = detect.capture(bpy.context)
        except Exception:  # 采样失败不该影响上课，宁可这一拍少记
            traceback.print_exc()
            return
        now = time.time()
        fresh = self.detector.observe(sample, now)
        if not fresh:
            return
        with self._events_lock:
            for event in fresh:
                self._pending_events.append({
                    "eventId": str(uuid.uuid4()),
                    "capabilityId": event["capabilityId"],
                    "at": _iso(event["at"]),
                    "startsStep": bool(event["startsStep"]),
                })
            if len(self._pending_events) > CAPABILITY_PENDING_MAX:
                del self._pending_events[: len(self._pending_events) - CAPABILITY_PENDING_MAX]

    def _flush_capabilities(self, force=False):
        if not self.attempt_id:
            return
        with self._events_lock:
            if not self._pending_events:
                return
            due = (
                force
                or len(self._pending_events) >= CAPABILITY_BATCH
                or (time.time() - self._last_flush) >= CAPABILITY_INTERVAL
            )
            if not due:
                return
            batch = self._pending_events[:200]
            self._pending_events = self._pending_events[200:]
        self._last_flush = time.time()
        self.outbox.put(("capabilities", {"attemptId": self.attempt_id, "events": batch}))

    def _requeue_capabilities(self, events):
        with self._events_lock:
            self._pending_events = (list(events) + self._pending_events)[-CAPABILITY_PENDING_MAX:]
