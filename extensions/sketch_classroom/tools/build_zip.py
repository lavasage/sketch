"""把扩展目录打成可从磁盘安装的 ZIP。

用法：
    python extensions/sketch_classroom/tools/build_zip.py [输出目录]

ZIP 根部直接放 blender_manifest.toml 与模块文件，这是 Blender「从磁盘安装」要的形状。
"""

import os
import sys
import zipfile

SKIP_DIRS = {"tools", "__pycache__"}
SKIP_SUFFIX = {".pyc", ".pyo"}


def build(source, target):
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
        for root, dirs, files in os.walk(source):
            dirs[:] = [name for name in dirs if name not in SKIP_DIRS]
            for name in sorted(files):
                if os.path.splitext(name)[1] in SKIP_SUFFIX:
                    continue
                path = os.path.join(root, name)
                archive.write(path, os.path.relpath(path, source))
    return target


def main(argv):
    here = os.path.dirname(os.path.abspath(__file__))
    source = os.path.dirname(here)
    out_dir = argv[1] if len(argv) > 1 else os.path.join(source, "dist")
    os.makedirs(out_dir, exist_ok=True)
    version = "0.0.0"
    for line in open(os.path.join(source, "blender_manifest.toml"), encoding="utf-8"):
        if line.startswith("version"):
            version = line.split("=")[1].strip().strip('"')
            break
    target = os.path.join(out_dir, "sketch_classroom-%s.zip" % version)
    build(source, target)
    print("BUILT %s (%d bytes)" % (target, os.path.getsize(target)))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
