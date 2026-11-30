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

from . import api, composition_carry, creation, detect, frame, goal_ghost, guides_overlay, roles, window_control

POLL_INTERVAL = 1.0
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


def _add_image(result, command, view=None):
    """检查／拍一张都要留一张「当时那块视窗的实机画面」。

    `view` 只用于「拍一张」判观察角度，图本身一律取当前视窗原图：
    学生看到什么，回执里就是什么。取不到就只回状态码，绝不拿渲染图冒充。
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
    if not report:
        result["frameState"] = {"status": frame.STATUS_UNAVAILABLE, "reason": "capture_failed"}
        return
    if report.get("status") == frame.STATUS_UNAVAILABLE:
        result["frameState"] = {
            "status": frame.STATUS_UNAVAILABLE,
            "reason": report.get("reason"),
        }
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
            if (
                lesson in (roles.COMPOSITION_PLACE, roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION)
                and bpy.context.scene.get(roles.COMPOSITION_LESSON_ATTR) != lesson
            ):
                raise roles.RoleError("different_project", "请先在网页打开当前步骤的练习。")
        if kind == "read_scene":
            if lesson == creation.LESSON:
                creation.require_owner(command)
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
    """把正在执行指令的这扇 Blender 拉到前面。网页点「打开练习」时学生不用自己去找窗口。

    窗口操作整体交给 `window_control`：本进程自己的主窗口，还原显示、恢复标题栏、
    置顶抢前台，并把实测结果留给心跳上报。
    """
    return _reveal_window(focus=True, restore_frame=True)


def _reveal_window(focus, restore_frame):
    """做窗口动作并把实测状态记到最近的 Runner 上，下一条心跳带出去。"""
    try:
        report = window_control.reveal(focus=focus, restore_frame=restore_frame)
    except Exception:
        traceback.print_exc()
        return None
    if _current is not None:
        _current._set_window_report(report)
        _current.window_hwnd = int(report.get("hwnd") or 0)
        _current.window_probed_at = time.time()
    return report


def _apply_lesson_operability(lesson_id):
    """REQ-013：按关卡教学目标放开必需对象的选择与变换锁，确保学生照文案操作一定能动得了。"""
    if not isinstance(lesson_id, str) or not lesson_id:
        return
    scene = bpy.context.scene
    cam = None
    for obj in scene.objects:
        if obj.type == "CAMERA" and (obj.get("sketch_role") == "camera-main" or obj == scene.camera):
            cam = obj
            break
    if cam is not None:
        if lesson_id in ("perspective-03-pitch", "composition-02-where"):
            cam.hide_select = False
            cam.lock_rotation = (False, False, False)
            roles.expose_rotation_degrees(cam)
        elif lesson_id in ("perspective-04-ortho", "space-03-depth-of-field", "composition-01-how-big"):
            cam.hide_select = False
        elif lesson_id == "space-05-finish":
            cam.hide_select = False
            cam.lock_location = (False, False, False)
            cam.lock_rotation = (False, False, False)
    if lesson_id in ("light-04-three-planes", "light-04-kinds", "light-06-real-source", "light-07-contrast"):
        for obj in scene.objects:
            if obj.type == "LIGHT" and (obj.get("sketch_role") == "key-light" or lesson_id == "light-07-contrast"):
                obj.hide_select = False
                obj.lock_location = (lesson_id not in ("light-04-three-planes", "light-06-real-source"),) * 3
                if lesson_id == "light-06-real-source" and obj.get("sketch_role") == "key-light":
                    obj.lock_rotation = (False, False, False)
                    roles.expose_rotation_degrees(obj)


def _open_exercise(command):
    global _last_exercise_path
    _raise_host_window()
    target = command.get("exercisePath")
    if not isinstance(target, str) or not target:
        return Outcome(False, code="invalid_request", message="打开指令缺少练习路径。")
    current = bpy.data.filepath
    if not roles.same_path(current, target):
        if bpy.data.is_dirty:
            scene = bpy.context.scene
            # 07-5 的「保存副本」不切走课堂原件。进入 08 时也只允许保存
            # 这份当前受管的原件，另开或另存的个人文件仍受保护。
            can_save = (
                roles.same_path(current, _last_exercise_path)
                and roles.template_identity() is not None
                and creation.SUBMISSION not in scene
                and (command.get("lessonId") != creation.LESSON
                     or scene.get(guides_overlay.LESSON_ATTR) == "space-05-finish")
            )
            saved = False
            if can_save:
                try:
                    saved = "FINISHED" in bpy.ops.wm.save_mainfile()
                except RuntimeError:
                    pass
            if not saved:
                return Outcome(
                    False,
                    code="unsaved_changes",
                    message="当前文件有未保存的改动，先保存或放弃，再打开练习。",
                )
        bpy.ops.wm.open_mainfile(filepath=target)
    # 结构单元第 2、3 关从上关副本接续：角色表随练习附一份 setup.json，读到就换上。
    lesson_id = command.get("lessonId") or command.get("practiceLessonId")
    from .student_objects import apply_isolate, ensure_requested_subjects

    setup_file = os.path.join(os.path.dirname(target), "setup.json")
    if os.path.isfile(setup_file):
        with open(setup_file, encoding="utf-8") as handle:
            setup = handle.read()
        if bpy.context.scene.get("sketch_setup") != setup:
            bpy.context.scene["sketch_setup"] = setup
        apply_isolate(bpy.context.scene)
    if lesson_id == creation.LESSON:
        creation.prepare(command)
    else:
        ensure_requested_subjects(bpy.context.scene, lesson_id)
    roles.set_practice_lesson(lesson_id if lesson_id == creation.LESSON else command.get("practiceLessonId"))
    if isinstance(lesson_id, str) and lesson_id:
        bpy.context.scene[guides_overlay.LESSON_ATTR] = lesson_id
    goal_ghost.clear()
    if lesson_id in (roles.COMPOSITION_PLACE, roles.COMPOSITION_SIZE, roles.COMPOSITION_POSITION):
        roles.activate_composition_lesson(lesson_id)
    source = command.get("compositionSource")
    carried = bool(source and composition_carry.apply_to_shadow(source))
    _ensure_guards()
    _apply_lesson_operability(lesson_id)
    goal_ghost.show_volume(bpy.context.scene)
    guides_overlay.activate(lesson_id, bpy.context.scene)
    _collapse_file_browser()
    _show_rendered_view()
    if carried or roles.template_objects(bpy.context.scene) is None:
        roles.present_key_light()
    snapshot = _as_snapshot(command)
    _last_exercise_path = target
    # 开练初始化写入了角色表、守卫和视口设置，保存一次让文件保持干净，切下一关不会误报未保存。
    try:
        bpy.ops.wm.save_mainfile()
    except RuntimeError:
        pass
    result = {"snapshot": snapshot}
    if lesson_id and lesson_id.startswith("material-"):
        result["usesSampleJar"] = any(obj.get("sketch_material_sample") and obj.get("sketch_role") == "jar"
                                      for obj in bpy.context.scene.objects)
    return Outcome(True, result)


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
        global _current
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
        self._state_lock = threading.Lock()
        self._pumping = False
        self._last_flush = 0.0
        self._thread = None
        self._stop = threading.Event()
        self._generation = 0
        # 视窗：统一收口为独立窗口唤起与实测窗口状态上报。
        self.window_mode = None
        self.window_acted_mode = None
        self.window_report = None
        self.window_hwnd = 0
        self.window_probed_at = 0.0
        self.window_hint_revision = 0
        _current = self

    # ------------------------------------------------------------- 生命周期

    def configure(self, base_url, token, instance_id):
        with self._state_lock:
            changed = (base_url, token, instance_id) != (self.base_url, self.token, self.instance_id)
            self.base_url = base_url
            self.token = token
            self.instance_id = instance_id
            if changed:
                self._generation += 1
            return changed

    def _set_document(self, document):
        snapshot = dict(document) if isinstance(document, dict) else {"path": None, "template": None}
        with self._state_lock:
            self.document = snapshot

    def _set_window_report(self, report):
        snapshot = dict(report) if isinstance(report, dict) else None
        with self._state_lock:
            self.window_report = snapshot

    def _poll_snapshot(self):
        with self._state_lock:
            return (
                self._generation,
                self.base_url,
                self.token,
                self.instance_id,
                dict(self.document),
                dict(self.window_report) if isinstance(self.window_report, dict) else None,
            )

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
        """纯网络轮询线程：严禁触碰 bpy 或任何 Blender UI 对象。"""
        while not self._stop.is_set():
            try:
                generation, base_url, token, instance_id, document, window_report = self._poll_snapshot()
                self._drain_outbox(base_url, token, instance_id)
                if token and instance_id and base_url:
                    try:
                        response = api.poll(
                            base_url,
                            token,
                            instance_id,
                            document,
                            window_report,
                        )
                        if generation == self._generation:
                            self.queue.put(("poll", response))
                    except api.ApiError as exc:
                        if generation == self._generation:
                            self.queue.put(("error", exc))
            except Exception:
                traceback.print_exc()
            self._stop.wait(POLL_INTERVAL)

    def _drain_outbox(self, base_url, token, instance_id):
        while True:
            try:
                kind, payload = self.outbox.get_nowait()
            except queue.Empty:
                return
            if not base_url or not token:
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
                self.queue.put(("error", exc))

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
                hint = payload.get("windowHint")
                if isinstance(hint, dict):
                    self._apply_window_hint(hint)
                if payload.get("command"):
                    executed += 1
                    self._handle_command(payload["command"])
            self._probe_window()
            return executed
        finally:
            self._pumping = False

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
        report = _reveal_window(focus=focus, restore_frame=True)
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
        self._set_document(roles.document())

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
