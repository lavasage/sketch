"""P0-24 验收脚本：真实 Blender + 真实连接器，走完整链路。

在 Blender 里运行（不是普通 python）：
    blender -b --python tools/check_acceptance.py -- <连接器地址> <模板文件>

依次验证：从磁盘安装扩展 → 配对 → 网页下指令打开练习 → 回读实际变换 →
定位主光 → 改显示名后仍能识别 → 提交副本落盘 → 切到别的项目返回 different_project。
中途任何一步不通过都会在结果里写明原因，脚本本身继续往下跑，便于一次看全。
"""

import http.cookiejar
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid

import bpy

EXT_MODULE = "bl_ext.user_default.sketch_classroom"
API = "/local-blender/v1"
ROLES = ("key-light", "camera-main", "shape-cube", "shape-sphere")

checks = []


def check(name, ok, detail=""):
    checks.append({"name": name, "ok": bool(ok), "detail": detail})
    print("%s %s%s" % ("PASS" if ok else "FAIL", name, (" | " + detail) if detail else ""))
    return ok


class Browser(object):
    """扮演课程网页：带 cookie 的同源会话。"""

    def __init__(self, base):
        self.base = base
        self.jar = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(
            urllib.request.HTTPCookieProcessor(self.jar), urllib.request.ProxyHandler({})
        )

    def call(self, method, path, body=None):
        url = self.base + API + path
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(url, data=data, method=method)
        request.add_header("Origin", self.base)
        if data is not None:
            request.add_header("Content-Type", "application/json")
        try:
            with self.opener.open(request, timeout=5) as response:
                raw = response.read()
                return json.loads(raw.decode("utf-8")) if raw else {}
        except urllib.error.HTTPError as exc:
            payload = exc.read().decode("utf-8")
            raise RuntimeError("%s %s -> %d %s" % (method, path, exc.code, payload))


def manual_transform(obj):
    """不经扩展代码，直接从 bpy 读出世界变换，用来交叉核对快照。"""
    location, rotation, scale = obj.matrix_world.decompose()
    return {
        "location": [round(float(v), 6) for v in location],
        "rotationQuaternion": [
            round(float(rotation.w), 6),
            round(float(rotation.x), 6),
            round(float(rotation.y), 6),
            round(float(rotation.z), 6),
        ],
        "scale": [round(float(v), 6) for v in scale],
    }


def close(a, b, tol=1e-4):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def same_transform(left, right):
    return (
        close(left["location"], right["location"])
        and close(left["scale"], right["scale"])
        and close(left["rotationQuaternion"], right["rotationQuaternion"])
    )


def wait_for(runner_module, predicate, timeout=25.0, interval=0.35):
    deadline = time.time() + timeout
    last = None
    while time.time() < deadline:
        runner_module._runner.pump()
        last = predicate()
        if last:
            return last
        time.sleep(interval)
    return last


def main(argv):
    # `--` 之后的第一个参数是连接器地址；不写下标，免得被 Blender 自己的参数挤位。
    base = next((item for item in argv if item.startswith("http")), "http://127.0.0.1:5188")
    started = time.time()

    # ---------------------------------------------------------------- 1 启用扩展
    enabled = False
    try:
        bpy.ops.preferences.addon_enable(module=EXT_MODULE)
        enabled = EXT_MODULE in sys.modules
    except Exception as exc:
        detail = "addon_enable 失败：%s" % exc
    else:
        detail = "模块已加载" if enabled else "启用后模块不在 sys.modules"
    if not enabled:
        try:
            import importlib

            module = importlib.import_module(EXT_MODULE)
            module.register()
            enabled = True
            detail += "；改用直接 register() 兜底"
        except Exception as exc:
            detail += "；兜底也失败：%s" % exc
    check("扩展从磁盘安装并可启用", enabled, detail)
    if not enabled:
        return 1

    module = sys.modules[EXT_MODULE]
    check(
        "面板类已注册",
        hasattr(bpy.types, "SKETCH_PT_classroom"),
        "面板挂在 3D 视图侧栏「课堂」",
    )

    prefs = bpy.context.preferences.addons[EXT_MODULE].preferences
    prefs.base_url = base
    browser = Browser(base)
    browser.call("POST", "/browser/session", {})

    # 上一个 Blender 刚退出时，连接器还会把它当在线（心跳窗口 8 秒），此时不许发新码。
    for _ in range(24):
        if browser.call("GET", "/status")["extension"]["state"] != "online":
            break
        time.sleep(0.5)

    pairing = browser.call("POST", "/pairing-codes", {})
    code = pairing["code"]

    # ---------------------------------------------------------------- 2 配对
    prefs.pairing_code = code
    result = bpy.ops.sketch.pair()
    paired = "FINISHED" in result and bool(prefs.access_token)
    check("六位短码配对成功", paired, "code=%s，凭据长度 %d" % (code, len(prefs.access_token)))

    def extension_online():
        view = browser.call("GET", "/status")
        return view if view["extension"]["state"] == "online" else None

    online = wait_for(module, extension_online)
    online_state = ((online or {}).get("extension") or {}).get("state", "offline")
    check("连接器把扩展记为在线", bool(online), "extension.state=%s" % online_state)

    # ---------------------------------------------------------------- 3 打开练习
    attempt = browser.call(
        "POST", "/attempts", {"requestId": str(uuid.uuid4()), "templateId": "light"}
    )
    attempt_id = attempt["attemptId"]
    open_command = browser.call(
        "POST",
        "/attempts/%s/commands" % attempt_id,
        {"commandId": str(uuid.uuid4()), "type": "open_exercise"},
    )

    def connected():
        view = browser.call("GET", "/status")
        state = (view.get("attempt") or {}).get("state")
        return view if state == "connected" else None

    view = wait_for(module, connected)
    # 托管路径只出现在扩展收到的指令里，网页侧视图不含它。
    exercise_path = (module._runner.last_command_payload or {}).get("exercisePath")
    check(
        "网页下指令后 Blender 打开托管副本且练习转为 connected",
        bool(view),
        "attempt.state=%s，当前文件=%s"
        % ((view or {}).get("attempt", {}).get("state"), bpy.data.filepath),
    )
    check(
        "打开的是连接器分配的托管路径",
        bool(exercise_path)
        and os.path.normcase(bpy.data.filepath) == os.path.normcase(exercise_path),
        str(exercise_path),
    )

    opened = browser.call("GET", "/attempts/%s/commands/%s" % (attempt_id, open_command["commandId"]))
    snapshot = (opened.get("result") or {}).get("snapshot") or {}
    check("打开指令回执为成功并带回快照", opened["state"] == "succeeded" and bool(snapshot))

    # ---------------------------------------------------------------- 4 快照核对
    mismatch = []
    for role in ROLES:
        obj = next((o for o in bpy.context.scene.objects if o.get("sketch_role") == role), None)
        if obj is None:
            mismatch.append("%s 缺对象" % role)
            continue
        if not same_transform(manual_transform(obj), snapshot["objects"][role]):
            mismatch.append(
                "%s 快照 %s ≠ 实测 %s"
                % (role, snapshot["objects"][role]["location"], manual_transform(obj)["location"])
            )
    check("快照四个角色的世界变换与实测一致", not mismatch, "; ".join(mismatch))

    # ---------------------------------------------------------------- 5 定位主光
    locate = browser.call(
        "POST",
        "/attempts/%s/commands" % attempt_id,
        {"commandId": str(uuid.uuid4()), "type": "select_key_light"},
    )

    def located():
        view = browser.call("GET", "/attempts/%s/commands/%s" % (attempt_id, locate["commandId"]))
        return view if view["state"] in ("succeeded", "failed") else None

    located_view = wait_for(module, located)
    active = bpy.context.view_layer.objects.active
    check(
        "网页「定位主光」让 Blender 真的选中主光",
        bool(located_view)
        and located_view["state"] == "succeeded"
        and active is not None
        and active.get("sketch_role") == "key-light",
        "active=%s，回执=%s" % (active.name if active else None, (located_view or {}).get("state")),
    )

    # ---------------------------------------------------------------- 6 改显示名
    key_obj = bpy.context.view_layer.objects.active
    original_name = key_obj.name
    before = manual_transform(key_obj)
    key_obj.name = "主光"
    read = browser.call(
        "POST",
        "/attempts/%s/commands" % attempt_id,
        {"commandId": str(uuid.uuid4()), "type": "read_scene"},
    )

    def read_done():
        view = browser.call("GET", "/attempts/%s/commands/%s" % (attempt_id, read["commandId"]))
        return view if view["state"] in ("succeeded", "failed") else None

    read_view = wait_for(module, read_done)
    after = ((read_view or {}).get("result") or {}).get("snapshot", {}).get("objects", {}).get(
        "key-light"
    )
    check(
        "改显示名后仍按稳定标签找回主光",
        bool(read_view) and read_view["state"] == "succeeded" and after is not None
        and same_transform(before, after),
        "%s → 主光" % original_name,
    )

    # ---------------------------------------------------------------- 7 切项目
    bpy.ops.wm.read_homefile(use_empty=True)

    def left_project():
        view = browser.call("GET", "/status")
        state = (view.get("attempt") or {}).get("state")
        return view if state == "different_project" else None

    left = wait_for(module, left_project)
    check(
        "切到空白项目后状态变为 different_project",
        bool(left),
        "尝试状态=%s" % ((left or {}).get("attempt") or {}).get("state"),
    )

    # ---------------------------------------------------------------- 8 重新打开
    browser.call(
        "POST",
        "/attempts/%s/commands" % attempt_id,
        {"commandId": str(uuid.uuid4()), "type": "open_exercise"},
    )

    def reconnected():
        view = browser.call("GET", "/status")
        state = (view.get("attempt") or {}).get("state")
        return view if state == "connected" else None

    back = wait_for(module, reconnected)
    check(
        "重新下指令可以回到练习并恢复 connected",
        bool(back),
        "尝试状态=%s" % ((back or {}).get("attempt") or {}).get("state"),
    )

    # ---------------------------------------------------------------- 9 提交
    browser.call(
        "POST",
        "/attempts/%s/submissions" % attempt_id,
        {"commandId": str(uuid.uuid4()), "explanation": "主光在左前方，影子朝右后方延伸。"},
    )

    def submitted():
        view = browser.call("GET", "/status")
        state = (view.get("attempt") or {}).get("state")
        return view if state == "submitted" else None

    submitted_view = wait_for(module, submitted, timeout=30.0)
    submission_id = ((submitted_view or {}).get("attempt") or {}).get("submissionId")
    artifact_bytes = 0
    if submission_id:
        request = urllib.request.Request(
            "%s%s/submissions/%s/file" % (base, API, submission_id),
            method="GET",
        )
        request.add_header("Origin", base)
        try:
            with browser.opener.open(request, timeout=5) as response:
                artifact_bytes = len(response.read())
        except urllib.error.HTTPError:
            artifact_bytes = 0
    check(
        "提交后连接器收到落盘副本",
        bool(submitted_view) and artifact_bytes > 0,
        "submissionId=%s，取回字节数=%d" % (submission_id, artifact_bytes),
    )

    elapsed = time.time() - started
    passed = sum(1 for c in checks if c["ok"])
    print("ACCEPT_JSON_BEGIN")
    print(json.dumps({"checks": checks, "passed": passed, "total": len(checks), "seconds": round(elapsed, 1)}, ensure_ascii=False))
    print("ACCEPT_JSON_END")
    return 0 if passed == len(checks) else 1


if __name__ == "__main__":
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv
    sys.exit(main(argv))
