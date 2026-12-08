"""连接器 HTTP 客户端：只用标准库，超时与错误码统一收成 ApiError。"""

import json
import os
import urllib.error
import urllib.request
import uuid

API_PREFIX = "/local-blender/v1"
PROTOCOL_VERSION = "0.2"

# 版本号唯一来源：`blender_manifest.toml` 的 version 与它保持一致（打包脚本按 manifest 命名 ZIP）。
ADDON_VERSION = "0.2.53"
# 本进程的会话 ID：每个 Blender 进程启动时随机生成一次，整个运行期不变。
# 连接器靠它区分「哪扇窗口」，两个窗口共用一份配对凭据时也只有它能分得开。
EXTENSION_SESSION = str(uuid.uuid4())


def identity():
    """所有扩展请求都带上会话、插件版本与宿主进程号，供连接器定向绑定视窗。"""
    return {
        "extensionSession": EXTENSION_SESSION,
        "addonVersion": ADDON_VERSION,
        "hostPid": os.getpid(),
    }


class ApiError(Exception):
    """一次可解释的失败：status 为 0 表示根本没连上。

    `detail` 留着连接器的完整响应体：`409 selection_in_use` 会连当前选定窗口的摘要
    一起回来，面板要靠它说「另一扇窗口正在用课堂」。
    """

    def __init__(self, status, code, message, detail=None):
        Exception.__init__(self, message)
        self.status = status
        self.code = code
        self.message = message
        self.detail = detail or {}

    def __str__(self):
        return "%s（%s）" % (self.message, self.code)


# 环回地址不该走系统代理，显式关掉，否则部分机器的代理设置会把请求吞掉。
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def post(base_url, path, body, token=None, timeout=2.5):
    url = base_url.rstrip("/") + API_PREFIX + path
    payload = json.dumps(body).encode("utf-8")
    request = urllib.request.Request(url, data=payload, method="POST")
    request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", "Bearer " + token)
    try:
        with _opener.open(request, timeout=timeout) as response:
            raw = response.read()
            return json.loads(raw.decode("utf-8")) if raw else {}
    except urllib.error.HTTPError as exc:
        detail = {}
        try:
            detail = json.loads(exc.read().decode("utf-8"))
        except Exception:
            detail = {}
        error = detail.get("error") or {}
        raise ApiError(
            exc.code,
            error.get("code", "http_%d" % exc.code),
            error.get("message", "连接器返回 %d。" % exc.code),
            detail,
        )
    except urllib.error.URLError as exc:
        raise ApiError(0, "connector_offline", "连不上本机连接器（%s）。" % exc.reason)
    except (TimeoutError, OSError) as exc:
        raise ApiError(0, "connector_offline", "连接器没有响应（%s）。" % exc)


def pair(base_url, code, instance_id, blender_version):
    body = {
        "protocolVersion": PROTOCOL_VERSION,
        "instanceId": instance_id,
        "code": code,
        "blenderVersion": blender_version,
    }
    body.update(identity())
    return post(base_url, "/extension/pair", body)


def attach(base_url, instance_id, document, blender_version, confirm=False):
    """「接入此窗口」（协议第 9.3 节）：不带短码，接入即选定。

    地址来自本机登记文件，学生不输入任何东西；已有别的窗口在用时连接器回 409，
    面板据此问一句再带 confirm 重发。
    """
    body = {
        "protocolVersion": PROTOCOL_VERSION,
        "instanceId": instance_id,
        "blenderVersion": blender_version,
        "document": document,
        "confirm": bool(confirm),
    }
    body.update(identity())
    return post(base_url, "/extension/attach", body)


def poll(base_url, token, instance_id, document, window=None, guide_revision=None):
    """轮询：带上文档与**本窗口实测状态**，回执里可能带视窗请求（windowHint）。

    `window` 是 `window_control.describe()/reveal()` 的实测结果：可见性、是否最小化、
    是否在前台、矩形与失败原因。连接器据此告诉网页「窗口到底在哪、能不能操作」。
    """
    body = {
        "protocolVersion": PROTOCOL_VERSION,
        "instanceId": instance_id,
        "document": document,
    }
    if isinstance(window, dict) and window:
        body["window"] = window
    if guide_revision is not None:
        body["activeGuideRevision"] = guide_revision
    body.update(identity())
    return post(base_url, "/extension/poll", body, token)


def send_receipt(base_url, token, receipt):
    body = dict(receipt)
    body.update(identity())
    return post(base_url, "/extension/receipts", body, token)


def send_capability_events(base_url, token, instance_id, attempt_id, events):
    """能力事件：只上报能力 ID、时间与是否开启操作段，不带任何场景内容。"""
    body = {
        "protocolVersion": PROTOCOL_VERSION,
        "instanceId": instance_id,
        "attemptId": attempt_id,
        "events": events,
    }
    body.update(identity())
    return post(base_url, "/extension/capability-events", body, token)
