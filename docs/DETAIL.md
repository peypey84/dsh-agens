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

写入通过插件的 Host 设置桥完成，带乐观锁（`expectedRevision`），冲突时自动重新读取并提示重试。配置保存在本机 DSH profile 中，API Key 字段声明为 `role('secret')`。

`imageDir` 与 `videoDir` 是可选的高级插件配置，用于覆盖当前平台的默认输出目录；设置页只编辑 API Key 和插件开关。空值使用默认目录，绝对路径和 `~` 路径均可。

## 配置级开关与插件管理器开关的区别

- 配置级开关（本插件的设置页）：插件保持加载，仅停止调用外部 API；工具仍注册但会返回“插件已停用”的提示。
- 插件管理器开关：真正卸载/停用整个插件（Host 与 Client 都会被移除）。
