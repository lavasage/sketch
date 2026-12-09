"""从课堂随包目录或已接入的本机连接器读取并校验插件更新。"""

import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import tomllib
from urllib.error import HTTPError
import urllib.request
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit
from typing import NamedTuple
from zipfile import BadZipFile, ZipFile


class Update(NamedTuple):
    version: str
    payload: bytes


class UpdateError(ValueError):
    """更新流程可直接显示给学生的提示。"""


def _version(text):
    if not isinstance(text, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", text):
        raise UpdateError("课堂更新清单中的版本格式不正确。")
    return tuple(map(int, text.split(".")))


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect())
_MAX_ZIP_BYTES = 8 * 1024 * 1024


def _source(base_url):
    folder = os.environ.get("SKETCH_CLASSROOM_UPDATE_DIR")
    if folder:
        try:
            root = Path(folder).resolve(strict=True)
            with os.scandir(root):
                pass
        except OSError as exc:
            raise UpdateError("找不到课堂提供的更新目录，请从课堂重新启动后再试。") from exc
        return lambda name, limit: _read((root / name).open("rb"), limit)
    url = urlsplit(base_url or "")
    if (url.scheme != "http" or url.hostname not in ("127.0.0.1", "localhost", "::1")
            or url.port is None or url.username is not None or url.password is not None
            or url.path not in ("", "/") or url.query or url.fragment):
        raise UpdateError("请先接入本机课堂，再检查课堂随附的更新。")
    origin = f"http://{url.netloc}"

    def read_http(name, limit):
        try:
            return _read(_opener.open(f"{origin}/downloads/{name}", timeout=2.5), limit)
        except HTTPError as exc:
            exc.close()
            raise

    return read_http


def _read(handle, limit):
    with handle:
        return handle.read(limit + 1)


def available(current_version, base_url=None):
    read = _source(base_url)
    try:
        manifest_bytes = read("sketch_classroom-update.json", 4096)
        if len(manifest_bytes) > 4096:
            raise ValueError("课堂更新清单过大。")
        declaration = json.loads(manifest_bytes)
    except (OSError, ValueError) as exc:
        raise UpdateError("课堂未提供可读取的更新清单。") from exc
    if not isinstance(declaration, dict):
        raise UpdateError("课堂更新清单格式不正确。")
    version = declaration.get("version")
    if _version(version) <= _version(current_version):
        return None
    try:
        payload = read("sketch_classroom.zip", _MAX_ZIP_BYTES)
    except OSError as exc:
        raise UpdateError("找不到课堂提供的插件安装包，请重新获取完整课堂包后再试。") from exc
    if len(payload) > _MAX_ZIP_BYTES or hashlib.sha256(payload).hexdigest() != declaration.get("sha256"):
        raise UpdateError("课堂更新包的校验值不一致，请更新课堂包后再试。")
    try:
        with ZipFile(io.BytesIO(payload)) as archive:
            item = archive.getinfo("blender_manifest.toml")
            if item.file_size > 16_384:
                raise ValueError("插件包清单过大。")
            manifest = tomllib.loads(archive.read(item).decode("utf-8"))
    except (BadZipFile, KeyError, ValueError) as exc:
        raise UpdateError("课堂更新包缺少有效的 Blender 插件清单。") from exc
    if manifest.get("id") != "sketch_classroom" or manifest.get("version") != version or manifest.get("type") != "add-on":
        raise UpdateError("课堂更新包不是预期的 Sketch 插件版本。")
    return Update(version, payload)


def install(executable, update, manifest_path):
    # 连接器或另一扇窗口可能已更新了磁盘文件，旧进程仍然需要重启。
    def installed():
        try:
            with manifest_path.open("rb") as handle:
                return _version(tomllib.load(handle).get("version"))
        except (OSError, ValueError):
            return ()

    expected = _version(update.version)
    if installed() >= expected:
        return
    with TemporaryDirectory(prefix="sketch-classroom-update-") as directory:
        package = Path(directory) / "sketch_classroom.zip"
        package.write_bytes(update.payload)
        result = subprocess.run(
            [executable, "-b", "--offline-mode", "--command", "extension", "install-file",
             "-r", "user_default", "-e", str(package)],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
            timeout=30, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    if result.returncode or installed() < expected:
        raise RuntimeError("插件安装未完成。")


def install_available(executable, manifest_path, current_version, address):
    try:
        update = available(current_version, address)
        if update is not None:
            install(executable, update, manifest_path)
        return update
    except UpdateError:
        raise
    except Exception:
        raise UpdateError(
            "更新课堂插件超时或未能完成，请保存工程并关闭多余 Blender 窗口后，从课堂网页重新启动 Blender。"
        ) from None
