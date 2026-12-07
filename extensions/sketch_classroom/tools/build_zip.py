"""把扩展目录打成可从磁盘安装的 ZIP，并可选地生成随包更新清单。

用法：
    python extensions/sketch_classroom/tools/build_zip.py [输出目录] [--update 下载目录]

ZIP 根部直接放 blender_manifest.toml 与模块文件，这是 Blender「从磁盘安装」要的形状。

`--update` 按协议第 10 节把两件东西放进课堂包的 `downloads/`：
`sketch_classroom.zip` 与 `sketch_classroom-update.json`（版本 + ZIP 的 sha256）。
插件在面板里「检查更新」时只认这一份，不联网。
"""

import hashlib
import json
import os
import shutil
import sys
import zipfile

SKIP_DIRS = {"tools", "tests", "__pycache__", "dist"}
SKIP_SUFFIX = {".pyc", ".pyo"}
# 仓库里的 .gitignore 只对开发树有意义，别塞进学生要装的 ZIP。
SKIP_FILES = {".gitignore"}
UPDATE_ZIP = "sketch_classroom.zip"
UPDATE_MANIFEST = "sketch_classroom-update.json"


def build(source, target):
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for root, dirs, files in os.walk(source):
            dirs[:] = [name for name in dirs if name not in SKIP_DIRS]
            for name in sorted(files):
                if name in SKIP_FILES or os.path.splitext(name)[1] in SKIP_SUFFIX:
                    continue
                path = os.path.join(root, name)
                archive.write(path, os.path.relpath(path, source))
    return target


def write_update_bundle(built_zip, download_dir, version):
    """把同一个 ZIP 与清单放进下载目录；两件的摘要必须一致。"""
    os.makedirs(download_dir, exist_ok=True)
    target = os.path.join(download_dir, UPDATE_ZIP)
    shutil.copyfile(built_zip, target)
    with open(target, "rb") as handle:
        digest = hashlib.sha256(handle.read()).hexdigest()
    manifest_path = os.path.join(download_dir, UPDATE_MANIFEST)
    payload = {"version": version, "sha256": digest}
    with open(manifest_path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(json.dumps(payload, ensure_ascii=False, indent=2) + "\n")
    return target, manifest_path, digest


def read_version(source):
    for line in open(os.path.join(source, "blender_manifest.toml"), encoding="utf-8"):
        if line.startswith("version"):
            return line.split("=")[1].strip().strip('"')
    return "0.0.0"


def main(argv):
    here = os.path.dirname(os.path.abspath(__file__))
    source = os.path.dirname(here)
    update_dir = None
    positional = []
    rest = argv[1:]
    while rest:
        item = rest.pop(0)
        if item == "--update":
            if not rest:
                raise SystemExit("--update 后面要跟下载目录")
            update_dir = rest.pop(0)
        else:
            positional.append(item)
    out_dir = positional[0] if positional else os.path.join(source, "dist")
    os.makedirs(out_dir, exist_ok=True)
    version = read_version(source)
    target = os.path.join(out_dir, "sketch_classroom-%s.zip" % version)
    build(source, target)
    print("BUILT %s (%d bytes)" % (target, os.path.getsize(target)))
    if update_dir:
        bundled, manifest, digest = write_update_bundle(target, update_dir, version)
        print("UPDATE %s (v%s)" % (bundled, version))
        print("MANIFEST %s (sha256 %s)" % (manifest, digest))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
