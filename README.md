# dsh-agens

在 DeepSeek Harness（DSH）对话中直接生成图片与视频的插件。用一句话描述画面，`dsh-agens` 会调用 Agnes AI、下载生成结果，并告诉你文件保存在哪里。

![在 DSH 对话中调用 Agnes 生图，显示生成结果和保存路径](docs/screenshots/agnes-generation.png)

*对话生图：提示词、工具调用与生成结果都在同一个 DSH 会话里。*

## 功能

| 工具 | 能做什么 |
| --- | --- |
| `agnes_image` | 使用 `agnes-image-2.5-flash` 进行文生图、图生图或多图合成。支持 1K / 2K / 3K / 4K 与 8 种宽高比；生成结果自动保存为本地图片。 |
| `agnes_video` | 使用 `agnes-video-2.5` 创建异步视频任务，支持文生视频、首尾帧（`keyframe`）和多模态参考（`reference`），立即返回 `video_id`。 |
| `agnes_video_status` | 查询视频任务进度。任务完成后自动下载视频，同一任务、同一输出目录不会在同一个 DSH 进程内重复下载。 |

- **在对话里使用**：不需要另开生图网站或复制提示词，工具会自动把本地文件路径返回给 DSH。
- **配置即时生效**：设置页提供插件开关、API Key 输入，以及图片、视频各自的输出目录选择入口，保存后无需重启。
- **输出目录可分别配置**：图片和视频可各自指定保存位置，默认保存到当前用户自己的图片、视频目录，不绑定某台电脑的盘符。

## 设置页

![Agnes AI 设置页：启用开关、掩码显示的 API Key，以及图片和视频输出目录与选择目录按钮](docs/screenshots/agnes-settings.png)

*在 DSH「设置 → Agnes AI」中启用工具、保存 API Key，并分别选择图片和视频输出目录；密钥默认以圆点掩码显示。*

1. 打开 **DSH 设置 → Agnes AI**。
2. 确认 **启用 Agnes 工具** 已打开。关闭后插件仍然加载，但工具不会请求 Agnes API；重新开启即可恢复。
3. 在 **API Key** 栏填写你自己在 Agnes 控制台创建的密钥，点击 **保存**。保存后立即生效，无需重启。
4. 点击 **重新读取** 可获取最新配置；尚未保存的输入可点 **撤销修改**。

API Key 保存在本机当前 DSH profile 中，并声明为 secret 角色。设置页通过带登录鉴权的同源 DSH 路由读写密钥，不会把密钥写进公开仓库。

同一页面的 **输出目录** 卡片提供两个独立入口：**图片输出目录** 和 **视频输出目录**。点击对应行的 **选择目录** 打开系统文件夹弹窗，选定后点击 **保存目录**，下一次生成立即使用新位置，无需重启；点击 **撤销修改** 可恢复到当前已保存的值。点击 **清空（使用默认）** 再保存，会把该类型恢复为默认目录，不影响另一栏。

## 安装

环境要求：

- 支持 DSH `>=0.3.0-rc.1 <0.4.0-0`（随 DSH 提供的 Node.js 需为 22 或更新版本）。
- 能够访问 npm registry、Agnes API 以及生成结果的文件下载地址。
- 一个可用的 Agnes API Key；调用产生的用量按你在 Agnes 的账户规则计费。

在 DSH 的插件管理器中安装 `dsh-agens@1.2.1`。也可以在已配置好 DSH 命令行环境的终端执行：

```sh
dsh plugin add dsh-agens@1.2.1
```

插件将随 DSH 提供的 `@deepseek-ai/schemastery` 声明为 `peerDependencies`，不需要手动安装其他全局 Node 包。安装或启用后，按 DSH 提示刷新界面即可在设置页和工具列表看到它。

## 使用示例

直接用自然语言告诉 DSH 你想生成什么，例如：

> 用 `agnes_image` 画一张“清晨薄雾中的山间木屋”，比例 16:9，分辨率 2K。

> 用 `agnes_video` 创建一段 5 秒、16:9 的海浪视频，然后用 `agnes_video_status` 查询进度，完成后告诉我保存位置。

`agnes_image` 还支持通过 `image` 传入参考图片 URL 或 Data URI 来做图生图、多图合成。`agnes_video` 的 `keyframe` 模式使用 `first_frame` / `last_frame`，`reference` 模式可使用 `images`、`audios`、`videos`；素材需要是可公开访问的 URL。视频生成是异步的，创建任务后请查询状态，状态为 `completed` 时才会下载视频。

## 输出目录

| 设置页入口 | 配置项 | 默认值 | 说明 |
| --- | --- | --- | --- |
| 图片输出目录 | `imageDir` | 当前用户主目录下的 `Pictures/AgnesOutputs` | 仅影响生成图片的保存位置。 |
| 视频输出目录 | `videoDir` | 当前用户主目录下的 `Videos/AgnesOutputs` | 仅影响完成后的视频下载位置。 |

两个目录在设置页分别通过弹窗选择、保存，可独立修改或清空恢复默认，互不影响；也可以在 DSH 管理的插件配置层覆盖 `imageDir`、`videoDir`，不必修改插件源码。空字符串表示使用默认值；配置层仍支持绝对路径、`~` 开头的用户目录路径以及相对路径（按 DSH 进程的工作目录解析）。

例如在支持配置覆盖的环境中指定：

```yaml
imageDir: 'D:/AI/Agnes/images'
videoDir: '~/Videos/AgnesOutputs'
```

目录不存在时会在写入生成结果时自动创建。返回对象的 `savedTo` 和 `localPath` 都是最终保存位置。

## 隐私与限制

- 要生成内容，你填写的提示词、参考素材及 API Key 会发送给 Agnes AI（`api.agnes-ai.cn`）；下载结果时也会访问 Agnes 返回的文件地址。请按你的数据要求决定是否提交敏感素材。
- 插件本身不提供遥测，不内置任何 API Key。请只通过设置页保存新密钥，不要把它提交进配置模板、问题报告或截图。
- 实际可用的模型、尺寸、时长和账户额度由 Agnes 服务决定。请求失败、配额不足或返回格式不符合预期时，工具会报告错误；插件不会绕过服务端限制。

## 开发与测试

```sh
npm install --ignore-scripts
npm test
```

测试使用模拟的 `fetch`，不会请求真实 Agnes API，也不消耗额度。Host 代码在 `index.js`，Web 设置页在 `client.js`，工具与设置的中英文元数据位于 `locale/`。`docs/screenshots/` 中的图片也通过根目录的 `screenshots.json` 声明，供插件市场详情页展示。

## 许可证

[MIT](LICENSE)
