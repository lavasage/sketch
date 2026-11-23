"""主线程封存检查时的场景。后台队列跟踪 Eevee 工作进程和 20 秒截止时间。"""

import json
import os
import queue
import subprocess
import tempfile
import threading
import time
from pathlib import Path

import bpy

_service = None


class RenderQueue:
    def __init__(self, binary):
        self.binary = binary
        self.jobs = queue.Queue()
        self.stop_event = threading.Event()
        self.process = None
        self.user_directory = None
        self.thread = threading.Thread(target=self.run, daemon=True, name="sketch-render")
        self.thread.start()

    def launch(self, job):
        if self.user_directory is None:
            self.user_directory = tempfile.TemporaryDirectory(
                prefix="renderer-", dir=Path(job["output"]).parent.parent, ignore_cleanup_errors=True,
            )
        user = Path(self.user_directory.name)
        env = {
            **os.environ,
            "BLENDER_USER_RESOURCES": str(user),
            "BLENDER_USER_CONFIG": str(user / "config"),
            "BLENDER_USER_SCRIPTS": str(user / "scripts"),
            "BLENDER_USER_EXTENSIONS": str(user / "extensions"),
        }
        script = Path(__file__).with_name("render_worker.py")
        self.process = subprocess.Popen([
            self.binary, "-b", "--factory-startup", "--offline-mode", "--disable-autoexec",
            "--python-exit-code", "1", "--python", str(script),
        ], stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            text=True, encoding="utf-8", env=env,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))

    def close_process(self):
        process, self.process = self.process, None
        if process is not None and process.poll() is None:
            try:
                process.kill()
                process.wait(timeout=2)
            except (OSError, subprocess.TimeoutExpired):
                pass
        if process is not None and process.stdin is not None:
            try:
                process.stdin.close()
            except OSError:
                pass

    def run(self):
        while True:
            job = self.jobs.get()
            if job is None:
                break
            source = Path(job["source"])
            output = Path(job["output"])
            failed = Path(str(output) + ".failed")
            try:
                if self.stop_event.is_set() or time.time() > job["deadline"]:
                    raise TimeoutError()
                if self.process is None or self.process.poll() is not None:
                    self.launch(job)
                self.process.stdin.write(json.dumps(job) + "\n")
                self.process.stdin.flush()
                started = time.monotonic()
                while not output.is_file() and not failed.is_file():
                    # 20 秒后连接器已经展示预览。允许冷启动完成以复用已编译的 Eevee 管线。
                    if self.stop_event.is_set() or self.process.poll() is not None or time.monotonic() - started > 90:
                        raise TimeoutError()
                    self.stop_event.wait(0.12)
            except (OSError, TimeoutError):
                self.close_process()
                try:
                    failed.touch(exist_ok=True)
                except OSError:
                    pass  # The connector can still fall back at the deadline.
            finally:
                try:
                    source.unlink(missing_ok=True)
                except OSError:
                    pass
        self.close_process()
        if self.user_directory is not None:
            self.user_directory.cleanup()

    def stop(self):
        self.stop_event.set()
        self.jobs.put(None)


def schedule(output, view=None):
    """在 Blender 主线程调用。只封存当前状态，交给隔离进程渲染。"""
    global _service
    if not bpy.app.binary_path:
        return False
    output = Path(output)
    source = output.with_suffix(".blend")
    try:
        source.parent.mkdir(parents=True, exist_ok=True)
        if "FINISHED" not in bpy.ops.wm.save_as_mainfile(
            filepath=str(source), copy=True, check_existing=False, compress=True, relative_remap=True,
        ):
            return False
    except (OSError, RuntimeError):
        return False
    if _service is None:
        _service = RenderQueue(bpy.app.binary_path)
    _service.jobs.put({
        "source": str(source), "output": str(output), "view": view,
        "deadline": time.time() + 20,
    })
    return True


def stop():
    global _service
    if _service is not None:
        _service.stop()
        _service = None
