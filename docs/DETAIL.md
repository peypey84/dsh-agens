# Agnes AI 插件详情

## 概述

`dsh-agens` 为 DSH 提供 Agnes AI 的图片与视频生成能力，并在 DSH 设置页提供原生风格的配置界面。

## 提供的工具

- **agnes_image**：调用 `POST https://api.agnes-ai.cn/v1/images/generations`（模型 `agnes-image-2.5-flash`）。支持 `size`（1K/2K/3K/4K）、`ratio`（8 种宽高比）以及可选的 `image` 数组做图生图。结果自动下载保存到当前用户的 `Pictures/AgnesOutputs`，可用 `imageDir` 覆盖。
- **agnes_video**：调用 `POST https://api.agnes-ai.cn/v1/videos`（模型 `agnes-video-2.5`），支持 `text`、`keyframe`、`reference` 模式，返回 `video_id`。
- **agnes_video_status**：调用 `GET https://api.agnes-ai.cn/agnesapi?video_id=…&model_name=…` 查询进度；完成后自动下载 mp4 到当前用户的 `Videos/AgnesOutputs`，可用 `videoDir` 覆盖。

## 设置页

位置：DSH 设置 →（边栏）Agnes AI。右侧面板包含：

1. **插件开关**：绑定配置项 `disabled`（开关打开 = `disabled: false` = 运行中）。
2. **API 填写栏**：绑定配置项 `apiKey`，掩码显示，支持显示/隐藏明文、保存、撤销修改；保存后立即生效。
3. **输出目录**：分别提供“图片输出目录”和“视频输出目录”两个目录选择入口，绑定 `imageDir` 和 `videoDir`。点击 **选择目录** 打开系统文件夹弹窗，可独立选择、一起保存或撤销；清空后保存即恢复该项的默认目录，另一项不受影响。

写入通过插件的 Host 设置桥完成，带乐观锁（`expectedRevision`），冲突时自动重新读取并提示重试。配置保存在本机 DSH profile 中，API Key 字段声明为 `role('secret')`。

`imageDir` 仅影响图片落盘，`videoDir` 仅影响视频完成后的下载；保存后下一次生成或下载立即使用新值。空值使用当前平台默认目录，支持绝对路径、`~` 和相对路径（按 DSH 进程工作目录解析）。也可以在插件配置层直接覆盖这两个字段。

## 配置级开关与插件管理器开关的区别

- 配置级开关（本插件的设置页）：插件保持加载，仅停止调用外部 API；工具仍注册但会返回“插件已停用”的提示。
- 插件管理器开关：真正卸载/停用整个插件（Host 与 Client 都会被移除）。
