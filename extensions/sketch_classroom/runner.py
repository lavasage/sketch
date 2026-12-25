"""轮询线程与主线程指令执行。

Blender 的 `bpy` 只能在主线程碰，所以线程只负责搬数据：
主线程把最新文档塞进 `Runner.document`，线程拿它去轮询；回来的指令进队列，
由主线程 `pump()` 取出来执行，回执再丢回 outbox 让线程发出去。
"""

import datetime
import json
import os
import queue
import threading
import time
import traceback
import uuid

import bpy

from . import api, classroom_view, creation, detect, frame, goal_ghost, guide_hud, guides_overlay, roles, window_control

POLL_INTERVAL = 1.0
MAX_RECEIPT_RETRIES = 3


def _lease_active(expires):
    if not isinstance(expires, str):
        return False
    try:
        deadline = datetime.datetime.fromisoformat(expires.replace("Z", "+00:00"))
        return deadline > datetime.datetime.now(datetime.timezone.utc)
    except (ValueError, TypeError):
        return False


# 窗口状态 1 秒探一次就够：网页每 450ms 取一次 /viewport，不需要更勤。
WINDOW_PROBE_INTERVAL = 1.0
# 能力事件按批上报：攒够 8 条或过了 2 秒就送，既不用每条一个请求，也不会让账本落后太多。
CAPABILITY_BATCH = 8
CAPABILITY_INTERVAL = 2.0
# 连接器暂时不在时留住最近这些事件重试，再多就丢最旧的：账本不该把内存吃光。
CAPABILITY_PENDING_MAX = 600

# 最近一个 Runner：指令里的窗口动作要把实测状态记回它，下一条心跳带出去。
# 用模块级引用而不是 import 回来，免得 __init__ ↔ runner 循环引用。
_current = None
# 学生另存为的文件仍带模板标签，只有课堂实际打开的路径可自动保存。
_last_exercise_path = None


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
        _apply_lesson_operability(bpy.context.scene.get(guides_overlay.LESSON_ATTR))


def _add_image(result, command):
    """检查／拍一张都要留一张「当时那块视窗的实机画面」。

    只取当前视窗原图。取不到时回报状态。
    """
    frame_path = command.get("framePath")
    if not isinstance(frame_path, str) or not frame_path:
        return
    try:
        # 参考体积的虚线只当堂提示用，不进回图：截屏前先让它别画。
        with goal_ghost.hide_during_capture():
            lesson = command.get("lessonId") if command.get("annotationCapture") else None
            report = frame.capture_viewport(frame_path, lesson)
    except Exception:
        traceback.print_exc()
        report = None
    if not report or report.get("status") == frame.STATUS_UNAVAILABLE:
        reason = report.get("reason") if report else "capture_failed"
        result["frameState"] = {"status": frame.STATUS_UNAVAILABLE, "reason": reason}
        return
    result["frame"] = report
    result["frameState"] = {
        "status": report.get("status"),
        "reason": None,
        "source": report.get("source"),
    }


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
            lesson = command.get("lessonId")
            scene = bpy.context.scene
            if lesson in (roles.COMPOSITION_PLACE, roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION):
                active = scene.get(roles.COMPOSITION_LESSON_ATTR)
            elif isinstance(lesson, str) and lesson.startswith(("space-", "perspective-")):
                active = scene.get(guides_overlay.LESSON_ATTR)
            else:
                active = lesson
            if active != lesson:
                raise roles.RoleError("different_project", "请在「课堂 / 选择练习」打开当前步骤。")
        if kind == "read_scene":
            if lesson == creation.LESSON:
                creation.require_owner(command)
            _ensure_guards()
            result = {"snapshot": _as_snapshot(command)}
            if roles.template_identity() is not None and bpy.data.filepath:
                _save_mainfile(report_failure=True)
            # 检查顺带出一张「我的画面」。连接器给了路径才拍，拍不出来不影响判分。
            _add_image(result, command)
            if lesson == creation.LESSON and command.get("stepId") == "submit":
                result["creationDigests"] = creation.export_work(command)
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
    for area in classroom_view.window_areas("FILE_BROWSER"):
        area.type = "VIEW_3D"


def _save_mainfile(*, report_failure=False):
    try:
        return "FINISHED" in bpy.ops.wm.save_mainfile()
    except RuntimeError:
        if report_failure:
            traceback.print_exc()
        return False


def _reveal_window(focus):
    """做窗口动作并把实测状态记到最近的 Runner 上，下一条心跳带出去。"""
    try:
        report = window_control.reveal(focus=focus, restore_frame=True)
    except Exception:
        traceback.print_exc()
        return None
    if _current is not None:
        _current._set_window_report(report)
        _current.window_hwnd = int(report.get("hwnd") or 0)
        _current.window_probed_at = time.time()
    return report


_CAMERA_FIELDS = {
    "perspective-03-pitch": (),
    "composition-02-where": ("rotation",),
    "perspective-04-ortho": (),
    "space-03-depth-of-field": (),
    "composition-01-how-big": (),
    "space-05-finish": ("location", "rotation"),
}
_LIGHT_OPERABILITY = {
    "light-04-three-planes": (False, False, False),
    "light-04-kinds": (False, True, False),
    "light-06-real-source": (False, False, True),
    "light-07-contrast": (True, True, False),
}


def _apply_lesson_operability(lesson_id):
    """解锁每关指导要求的对象与变换。"""
    if not isinstance(lesson_id, str) or not lesson_id:
        return
    scene = bpy.context.scene
    if lesson_id in _CAMERA_FIELDS:
        camera = next((obj for obj in scene.objects if obj.type == "CAMERA"
                       and (obj.get("sketch_role") == "camera-main" or obj == scene.camera)), None)
        if camera is not None:
            camera.hide_select = False
            for field in _CAMERA_FIELDS[lesson_id]:
                setattr(camera, f"lock_{field}", (False,) * 3)
            if _CAMERA_FIELDS[lesson_id] == ("rotation",):
                roles.expose_rotation_degrees(camera)
    if lesson_id in _LIGHT_OPERABILITY:
        all_lights, lock_location, expose_rotation = _LIGHT_OPERABILITY[lesson_id]
        for obj in scene.objects:
            if obj.type == "LIGHT" and (all_lights or obj.get("sketch_role") == "key-light"):
                obj.hide_select = False
                obj.lock_location = (lock_location,) * 3
                if expose_rotation:
                    obj.lock_rotation = (False,) * 3
                    roles.expose_rotation_degrees(obj)


def _open_exercise(command):
    global _last_exercise_path
    _reveal_window(focus=True)
    target = command.get("exercisePath")
    if not isinstance(target, str) or not target:
        return Outcome(False, code="invalid_request", message="打开指令缺少练习路径。")
    current = bpy.data.filepath
    if not roles.same_path(current, target):
        if bpy.data.is_dirty:
            scene = bpy.context.scene
            can_save = (
                roles.same_path(current, _last_exercise_path)
                and roles.template_identity() is not None
                and creation.SUBMISSION not in scene
            )
            if not can_save or not _save_mainfile():
                return Outcome(
                    False,
                    code="unsaved_changes",
                    message="当前文件有未保存的改动，先保存或放弃，再打开练习。",
                )
        # 切换 .blend 前先注销视口 GPU 绘制回调，避免旧 handler 在释放旧场景瞬间触发闪退。
        goal_ghost.clear()
        guides_overlay.clear()
        result = bpy.ops.wm.open_mainfile(filepath=target)
        if "FINISHED" not in result or not roles.same_path(bpy.data.filepath, target):
            return Outcome(False, code="invalid_request", message="未切换到目标练习，请重新打开。")
    # 切到当前步骤的角色表，保留同一份练习中学生已经摆好的静物。
    lesson_id = command.get("lessonId") or command.get("practiceLessonId")
    from .student_objects import apply_isolate, ensure_requested_subjects

    guide = command.get("sceneGuide")
    setup_file = os.path.join(os.path.dirname(target), "setup.json")
    setup = None
    if isinstance(guide, dict) and isinstance(guide.get("objects"), list):
        setup = json.dumps({"objects": guide["objects"] if guide.get("bindRoles", True) else []})
    elif os.path.isfile(setup_file):
        with open(setup_file, encoding="utf-8") as handle:
            setup = handle.read()
    if setup is not None:
        if bpy.context.scene.get("sketch_setup") != setup:
            bpy.context.scene["sketch_setup"] = setup
        apply_isolate(bpy.context.scene)
    if lesson_id == creation.LESSON:
        creation.prepare(command)
    else:
        ensure_requested_subjects(bpy.context.scene, lesson_id)
    roles.set_practice_lesson(
        lesson_id if lesson_id in (creation.LESSON, "perspective-04-ortho") else command.get("practiceLessonId")
    )
    if isinstance(lesson_id, str) and lesson_id:
        bpy.context.scene[guides_overlay.LESSON_ATTR] = lesson_id
    goal_ghost.clear()
    if lesson_id in (roles.COMPOSITION_PLACE, roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION):
        roles.activate_composition_lesson(lesson_id)
    _ensure_guards()
    _apply_lesson_operability(lesson_id)
    goal_ghost.show_volume(bpy.context.scene)
    goal_ghost.show_guide(bpy.context.scene, lesson_id, guide)
    guides_overlay.activate(lesson_id, bpy.context.scene)
    _collapse_file_browser()
    classroom_view.show_rendered(bpy.context.scene)
    if roles.template_objects(bpy.context.scene) is None:
        roles.present_key_light()
    snapshot = _as_snapshot(command)
    _last_exercise_path = target
    # 开练初始化写入了角色表、守卫和视口设置，保存一次让文件保持干净，切下一关不会误报未保存。
    _save_mainfile()
    return Outcome(True, {"snapshot": snapshot})


def _capture_view(command):
    """「拍一张」：只读学生当前视口，再按这一眼出图。

    观察状态与画面必须来自同一次调用：网页按回执 ID 去重，一个回执只算一个位置。
    """
    state = roles.capture_view_state()
    result = {"view": state["view"]}
    _add_image(result, command)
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

    def __init__(self, on_update=None):
        global _current
        self._on_update = on_update
        self.queue = queue.Queue()
        self.outbox = queue.Queue()
        self.document = {"path": None, "template": None}
        self.base_url = ""
        self.token = ""
        self.instance_id = ""
        self.last_command = None
        self.last_error = ""
        self.online = False
        # 连接器认定本窗口不是配对的目标（另一个窗口在用它）：此时收不到指令。
        self.superseded = False
        # 能力账本：只在上报的这份练习里采样，换练习就换一套检测状态。
        self.attempt_id = ""
        self.exercise_path = ""
        self.detector = detect.Controller()
        self._pending_events = []
        self._events_lock = threading.Lock()
        self._state_lock = threading.Lock()
        self._pumping = False
        self._last_flush = 0.0
        self._thread = None
        self._wake = threading.Event()
        self._stop = threading.Event()
        self._generation = 0
        self.mark_image = (None, None)
        self.practice = {}
        self.practice_action = None
        self._guide_revision = "0"
        # 视窗：统一收口为独立窗口唤起与实测窗口状态上报。
        self.window_mode = None
        self.window_acted_mode = None
        self.window_report = None
        self.window_hwnd = 0
        self.window_probed_at = 0.0
        self.window_hint_revision = 0
        self._guide_check_id = None
        _current = self

    # ------------------------------------------------------------- 生命周期

    def configure(self, base_url, token, instance_id):
        with self._state_lock:
            changed = (base_url, token, instance_id) != (self.base_url, self.token, self.instance_id)
            self.base_url = base_url
            self.token = token
            self.instance_id = instance_id
            if changed:
                self.practice = {}
                self.practice_action = None
                self._generation += 1
                self._guide_revision = "0"
        if changed:
            self._guide_check_id = None
            guide_hud.set_guide(None)
            guide_hud.set_feedback("")
        return changed

    def _set_document(self, document):
        snapshot = dict(document) if isinstance(document, dict) else {"path": None, "template": None}
        with self._state_lock:
            self.document = snapshot

    def _set_window_report(self, report):
        snapshot = dict(report) if isinstance(report, dict) else None
        with self._state_lock:
            self.window_report = snapshot

    def practice_request(self, action):
        with self._state_lock:
            if self.practice_action or self.practice.get("busy") or not self.online or self.superseded:
                return False
            self.practice_action = {**action, "revision": self.practice.get("revision")}
            self._wake.set()
        classroom_view.redraw()
        return True

    def _practice_poll(self):
        with self._state_lock:
            return {"menu": bool(self.practice.get("menu")), "revision": self.practice.get("revision"),
                    "action": self.practice_action}

    def _poll_snapshot(self):
        with self._state_lock:
            return (
                self._generation,
                self.base_url,
                self.token,
                self.instance_id,
                dict(self.document),
                dict(self.window_report) if isinstance(self.window_report, dict) else None,
                self._guide_revision,
            )

    def start(self):
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(
            target=self._loop, name="sketch-classroom-poll", daemon=True,
        )
        self._thread.start()

    def stop(self):
        self._stop.set()
        self._wake.set()
        self._thread = None
        self.online = False

    @property
    def running(self):
        return bool(self._thread and self._thread.is_alive())

    # ------------------------------------------------------------- 线程侧

    def _loop(self):
        """纯网络轮询线程：严禁触碰 bpy 或任何 Blender UI 对象。"""
        while not self._stop.is_set() and self._thread is threading.current_thread():
            self._wake.clear()
            try:
                generation, base_url, token, instance_id, document, window_report, guide_revision = self._poll_snapshot()
                self._drain_outbox(base_url, token, instance_id, generation)
                if token and instance_id and base_url:
                    try:
                        response = api.poll(
                            base_url,
                            token,
                            instance_id,
                            document,
                            window_report,
                            guide_revision,
                            self._practice_poll(),
                        )
                        if generation == self._generation:
                            self.queue.put(("poll", response, generation))
                    except api.ApiError as exc:
                        if generation == self._generation:
                            self.queue.put(("error", exc, generation))
            except Exception:
                traceback.print_exc()
            self._wake.wait(POLL_INTERVAL)

    def _drain_outbox(self, base_url, token, instance_id, generation):
        # Retry only on a later poll. Never re-run a Blender command to recover a receipt.
        for _ in range(self.outbox.qsize()):
            try:
                kind, payload, owner, expires, retries = self.outbox.get_nowait()
            except queue.Empty:
                return
            if owner != generation or generation != self._generation:
                if owner == self._generation:
                    self.outbox.put((kind, payload, owner, expires, retries))
                continue
            if not base_url or not token:
                continue
            if kind == "receipt" and not _lease_active(expires):
                continue
            try:
                if kind == "capabilities":
                    api.send_capability_events(
                        base_url,
                        token,
                        instance_id,
                        payload["attemptId"],
                        payload["events"],
                    )
                else:
                    api.send_receipt(base_url, token, payload)
            except api.ApiError as exc:
                # 只有「连不上」值得重试；被连接器拒收（换练习、已提交）就丢掉，
                # 否则缓冲会一直卡着同一批旧事件。
                if kind == "capabilities" and exc.status == 0:
                    self._requeue_capabilities(payload["events"])
                if (kind == "receipt" and (exc.status == 0 or 500 <= exc.status < 600)
                        and retries < MAX_RECEIPT_RETRIES and _lease_active(expires)):
                    self.outbox.put((kind, payload, owner, expires, retries + 1))
                    continue
                self.queue.put(("error", exc, generation))

    # ------------------------------------------------------------- 主线程侧

    def pump(self):
        """主线程调用：刷新文档、采样能力、执行指令、把回执与能力事件排出去。"""
        if self._pumping:
            return 0
        self._pumping = True
        try:
            self._set_document(roles.document())
            self._sample()
            self._flush_capabilities()
            executed = 0
            while True:
                try:
                    kind, payload, *generation = self.queue.get_nowait()
                except queue.Empty:
                    break
                if generation and generation[0] != self._generation:
                    continue
                if kind == "error":
                    if self.online:
                        classroom_view.redraw()
                    self.online = False
                    self.last_error = str(payload)
                    if payload.code == "extension_outdated" and self._on_update:
                        self._on_update(self.base_url)
                    continue
                if payload.get("extensionUpdate") and self._on_update:
                    self._on_update(self.base_url)
                if not self.online:
                    classroom_view.redraw()
                self.online = True
                self.last_error = ""
                self.superseded = bool(payload.get("superseded"))
                if self.superseded or "practice" in payload:
                    with self._state_lock:
                        if self.superseded:
                            self.practice = {}
                            self.practice_action = None
                        else:
                            self.practice = {**self.practice, **payload["practice"]}
                            if self.practice_action and self.practice.get("request") == self.practice_action["id"]:
                                self.practice_action = None
                    classroom_view.redraw()
                if "activeGuide" in payload:
                    with self._state_lock:
                        self._guide_revision = payload["activeGuideRevision"]
                    guide_hud.set_guide(payload["activeGuide"])
                if self.superseded or "practice" in payload:
                    guide_hud.set_feedback(self.practice.get("message", ""), self.practice)
                hint = payload.get("windowHint")
                if isinstance(hint, dict):
                    self._apply_window_hint(hint)
                if payload.get("command"):
                    if self._handle_command(payload["command"]):
                        executed += 1
                self._apply_guide_verdict(payload.get("sceneGuidePassed"))
            self._probe_window()
            return executed
        finally:
            self._pumping = False

    def _apply_guide_verdict(self, verdict):
        if not isinstance(verdict, dict) or verdict.get("passed") is not True:
            return
        command_id = verdict.get("commandId")
        path = verdict.get("exercisePath")
        scene = bpy.context.scene
        if (not isinstance(command_id, str) or not command_id or command_id != self._guide_check_id
                or not isinstance(path, str) or not path or not roles.same_path(bpy.data.filepath, path)
                or not goal_ghost.has_guide(scene)):
            return
        self._guide_check_id = None
        goal_ghost.set_guide_visible(scene, False)

    # ------------------------------------------------------------- 视窗唤起

    def _apply_window_hint(self, hint):
        """网页请求唤起独立窗口：任何旧内嵌/隐藏模式一律降级为独立窗口，绝不改无边框或隐藏。"""
        try:
            revision = int(hint.get("revision") or 0)
        except (TypeError, ValueError):
            revision = 0
        raw_mode = hint.get("mode")
        if raw_mode not in ("inline", "fullscreen", "detached", "hidden", "docked"):
            return
        mode = "detached"
        self.window_mode = mode
        if revision <= self.window_hint_revision:
            return
        self.window_hint_revision = revision
        focus = bool(hint.get("focus", True))
        if not focus and mode == self.window_acted_mode and not self._window_unusable():
            return
        self.window_acted_mode = mode
        report = _reveal_window(focus=focus)
        if report is not None:
            self._set_window_report({**report, "revision": revision})

    def _window_unusable(self):
        """实测结果说明窗口现在看不见／动不了：这时同一种模式也要再摆一次。"""
        report = self.window_report
        if not isinstance(report, dict):
            return True
        return (
            not report.get("visible")
            or bool(report.get("minimized"))
            or not report.get("onScreen")
        )

    def _probe_window(self):
        """每秒实测一次本窗口状态，随心跳带给连接器。没有请求过就不测。

        认到过主窗口就记住句柄，之后只读矩形：每秒枚举一遍全系统的窗口没必要。
        句柄失效（关窗、换文件重开）时下一次自然会重新认。
        """
        if self.window_mode is None:
            return
        now = time.time()
        if self.window_report is not None and now - self.window_probed_at < WINDOW_PROBE_INTERVAL:
            return
        try:
            report = window_control.describe(hwnd=self.window_hwnd or None)
        except Exception:
            traceback.print_exc()
            return
        self.window_hwnd = int(report.get("hwnd") or 0)
        previous = self.window_report or {}
        if "revision" in previous:
            report["revision"] = previous["revision"]
        if not report.get("foreground") and previous.get("failure") == "focus_denied":
            report["failure"] = report.get("failure") or "focus_denied"
        self._set_window_report(report)
        self.window_probed_at = now

    def _handle_command(self, command):
        expires = command.get("leaseExpiresAt")
        if not _lease_active(expires):
            self.last_error = "这次操作已过期，请回到课堂重新检查。"
            return False
        owner = self._generation
        self.last_command = command.get("type")
        # 打开新练习会把文件换掉，旧练习的尾巴要在换之前排出去，
        # 否则连接器已经看到新文档，会以 attempt_not_connected 拒收。
        if command.get("type") == "open_exercise":
            self._flush_capabilities(force=True)
        outcome = run_command(command)
        if outcome.ok and command.get("type") == "open_exercise":
            self._guide_check_id = None
        elif (command.get("type") == "read_scene" and command.get("lessonId")
              and goal_ghost.has_guide(bpy.context.scene, command["lessonId"])):
            self._guide_check_id = command.get("commandId") if outcome.ok else None
        if outcome.ok and command.get("annotationCapture"):
            self.mark_image = (command["commandId"], command.get("framePath"))
        receipt = {
            "protocolVersion": api.PROTOCOL_VERSION,
            "instanceId": self.instance_id,
            **{field: command.get(field) for field in (
                "commandId", "attemptId", "leaseId", "templateId", "templateVersion",
            )},
            "outcome": "succeeded" if outcome.ok else "failed",
            "document": roles.document(),
        }
        self.last_error = "" if outcome.ok else outcome.message
        if outcome.ok:
            receipt["result"] = outcome.result
        else:
            receipt["error"] = {"code": outcome.code, "message": outcome.message}
        self.outbox.put(("receipt", receipt, owner, expires, 0))
        if outcome.ok and command.get("attemptId") and command.get("exercisePath"):
            self.bind_attempt(command["attemptId"], command["exercisePath"])
        # 打开文件后计时器仍要活着，这里顺手把文档刷成新状态。
        self._set_document(roles.document())
        self._wake.set()
        return True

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
        self.outbox.put(("capabilities", {"attemptId": self.attempt_id, "events": batch}, self._generation, None, 0))

    def _requeue_capabilities(self, events):
        with self._events_lock:
            self._pending_events = (list(events) + self._pending_events)[-CAPABILITY_PENDING_MAX:]
