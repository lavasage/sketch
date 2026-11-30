"""验证第一次开练时尚未命名的作品、另存的个人副本与课堂副本的边界。"""

import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from sketch_classroom import runner


def verify(current, last_exercise, has_template, protected, dirty=True):
    # Blender 后台无法像桌面一样根据用户的撤销栈更新 is_dirty。
    # 只替换该应用边界，实际执行打开指令，监视所有读写文件操作。
    target = "next.blend"
    file_ops = Mock()
    file_ops.save_mainfile.return_value = {"FINISHED"}
    file_ops.open_mainfile.side_effect = StopIteration("reached file switch")
    fake_bpy = SimpleNamespace(
        data=SimpleNamespace(filepath=current, is_dirty=dirty),
        context=SimpleNamespace(scene={}),
        ops=SimpleNamespace(wm=file_ops),
    )
    identity = ("light", 1) if has_template else None
    with (patch.object(runner, "bpy", fake_bpy),
          patch.object(runner, "_last_exercise_path", last_exercise),
          patch.object(runner, "_raise_host_window"),
          patch.object(runner.roles, "template_identity", return_value=identity)):
        try:
            result = runner._open_exercise({"exercisePath": target, "lessonId": "perspective-02-corner"})
        except StopIteration:
            assert not protected, f"个人作品被切走了: {current!r}"
        else:
            assert protected and not result.ok and result.code == "unsaved_changes"
        if protected:
            file_ops.save_mainfile.assert_not_called()
            file_ops.open_mainfile.assert_not_called()
        else:
            if dirty:
                file_ops.save_mainfile.assert_called_once_with()
            else:
                file_ops.save_mainfile.assert_not_called()
            file_ops.open_mainfile.assert_called_once_with(filepath=target)


verify("", None, False, True)
verify("personal.blend", None, False, True)
verify("my-copy.blend", "exercise.blend", True, True)
verify("exercise.blend", "exercise.blend", True, False)
verify("", None, False, False, dirty=False)
verify("saved-personal.blend", None, False, False, dirty=False)
print("PASS: four dirty file cases, clean startup, saved personal project")
