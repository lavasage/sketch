"""课堂启动的 Blender 从同批本地制品检查插件更新。"""

import hashlib
import io
import json
import os
from pathlib import Path
import re
import tomllib
from typing import NamedTuple
from zipfile import BadZipFile, ZipFile


class Update(NamedTuple):
    version: str
    payload: bytes


def _version(text):
    if not isinstance(text, str) or not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", text):
        raise ValueError("课堂更新清单中的版本格式不正确。")
    return tuple(map(int, text.split(".")))


def available(current_version):
    folder = os.environ.get("SKETCH_CLASSROOM_UPDATE_DIR")
    if not folder:
        raise ValueError("请从课堂准备工具启动 Blender，再检查课堂随附的更新。")
    root = Path(folder).resolve(strict=True)
    manifest_path = root / "sketch_classroom-update.json"
    try:
        with manifest_path.open("rb") as handle:
            declaration = json.loads(handle.read(4096))
    except (OSError, ValueError) as exc:
        raise ValueError("课堂未提供可读取的更新清单。") from exc
    if not isinstance(declaration, dict):
        raise ValueError("课堂更新清单格式不正确。")
    version = declaration.get("version")
    if _version(version) <= _version(current_version):
        return None
    with (root / "sketch_classroom.zip").open("rb") as handle:
        payload = handle.read(8 * 1024 * 1024 + 1)
    if len(payload) > 8 * 1024 * 1024 or hashlib.sha256(payload).hexdigest() != declaration.get("sha256"):
        raise ValueError("课堂更新包的校验值不一致，请更新课堂包后再试。")
    try:
        with ZipFile(io.BytesIO(payload)) as archive:
            item = archive.getinfo("blender_manifest.toml")
            if item.file_size > 16_384:
                raise ValueError("插件包清单过大。")
            manifest = tomllib.loads(archive.read(item).decode("utf-8"))
    except (BadZipFile, KeyError, ValueError) as exc:
        raise ValueError("课堂更新包缺少有效的 Blender 插件清单。") from exc
    if manifest.get("id") != "sketch_classroom" or manifest.get("version") != version or manifest.get("type") != "add-on":
        raise ValueError("课堂更新包不是预期的 Sketch 插件版本。")
    return Update(version, payload)
