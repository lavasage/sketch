# 变更记录

## 未发布

- 接入 Sage 多 Agent 工作区，补齐项目入口、任务索引与审查路径。
- S1 的样例导入首验采用 Blender。
- P0-38 第 9 节落地：连接器写本机登记（`classroom.json`）并新增
  `POST /setup/blender-launch`（一次性码选定新窗口）与 `POST /extension/attach`
  （面板「接入此窗口」，换窗需 `confirm`）。心跳不再改选定，`/status` 增
  `extension.selection`（waiting／selected_online／selected_offline）与
  `extension.candidates`；没选定回 `409 selection_required`，换窗冲突回
  `409 selection_in_use`。插件升到 0.2.6：启动自动兑换一次性码、按 profile 读登记、
  「接入此窗口」与换窗确认、带回随包更新（检查／安装，校验清单→摘要→包内 manifest）。
  `build_zip.py --update <下载目录>` 生成 `sketch_classroom.zip` 与更新清单。
