import { mkdir, writeFile } from 'node:fs/promises'
import { join, extname, resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { homedir } from 'node:os'
import z from '@deepseek-ai/schemastery'

export const name = 'dsh-agens'

const IMAGE_MODEL = 'agnes-image-2.5-flash'
const VIDEO_MODEL = 'agnes-video-2.5'
const API_BASE = 'https://api.agnes-ai.cn'
const DEFAULT_IMAGE_DIR = join(homedir(), 'Pictures', 'AgnesOutputs')
const DEFAULT_VIDEO_DIR = join(homedir(), 'Videos', 'AgnesOutputs')
// 记录本次进程内已下载过的视频，避免重复轮询同一 video_id 时反复落盘。
const downloadedVideos = new Map()
const IMAGE_RATIOS = ['1:1', '3:4', '4:3', '16:9', '9:16', '2:3', '3:2', '21:9']
const VIDEO_RATIOS = ['16:9', '9:16', '4:3', '1:1', '3:4', '21:9']
const VIDEO_SIZES = ['720P', '1080P', '1K', '2K']
const VIDEO_SECONDS = ['4', '5', '6', '7', '8', '9', '10', '11', '12']

// 设置页（configForms）可编辑的字段。volatile 字段改动时 Cordis 不会重挂插件，
// 因此工具执行时每次都要通过 get() 读取最新值，而不是缓存快照。
// 注意：声明为 volatile 的字段由宿主用 DSH 自带的 schemastery 解析为实时引用；
// 若宿主直接把普通值传进来（例如旧版或测试桩），则回退到 settings 服务描述中的实时值。
export const Config = z.object({
  apiKey: z.string().default('').role('secret').description('Agnes AI 的 API Key（sk-...）。可在 DSH 设置 → Agnes 中填写与保存。').volatile(),
  disabled: z.boolean().default(false).description('配置级开关：开启后暂停 Agnes 工具调用外部接口，插件仍保持加载，可随时关闭以恢复。').volatile(),
  imageDir: z.string().default('').description('图片保存目录，留空使用当前用户的 图片/AgnesOutputs；支持绝对路径和 ~，相对路径按 DSH 进程工作目录解析。').volatile(),
  videoDir: z.string().default('').description('视频保存目录，留空使用当前用户的 视频/AgnesOutputs；支持绝对路径和 ~，相对路径按 DSH 进程工作目录解析。').volatile(),
})

/** volatile 引用取值；普通值原样返回。 */
function readField(value, fallback) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try { return value.get() } catch { /* fall through */ }
  }
  return value === undefined ? fallback : value
}

// 两个 volatile 字段由宿主用 DSH 自带的 schemastery 解析为实时引用 { get() }；
// 直接调用 apply 的测试桩拿到的是普通值，此时读取回退到 settings 描述中的实时值。
let liveSettings = null
let liveNamespace = null

function snapshot(config) {
  const rawKey = config?.apiKey
  const rawDisabled = config?.disabled
  const keyIsRef = rawKey !== null && typeof rawKey === 'object' && typeof rawKey.get === 'function'
  const disabledIsRef = rawDisabled !== null && typeof rawDisabled === 'object' && typeof rawDisabled.get === 'function'
  let liveKey
  let liveDisabled
  if ((!keyIsRef || !disabledIsRef) && liveSettings && typeof liveSettings.describe === 'function') {
    try {
      const list = liveSettings.describe()
      if (Array.isArray(list)) {
        const own = (liveNamespace && list.find((d) => d?.ns === liveNamespace))
          || list.find((d) => d && d.ns && ['agnes', 'dsh-agens', 'include:agnes', 'include:dsh-agens'].includes(String(d.ns)))
        if (own && own.value && typeof own.value === 'object') {
          liveKey = own.value.apiKey
          liveDisabled = own.value.disabled
        }
      }
    } catch { /* fall through to config snapshot */ }
  }
  return {
    apiKey: String((keyIsRef ? readField(rawKey, '') : (liveKey !== undefined ? liveKey : rawKey)) ?? '').trim(),
    disabled: (disabledIsRef ? readField(rawDisabled, false) : (liveDisabled !== undefined ? liveDisabled : rawDisabled)) === true,
  }
}

function log(ctx, message) {
  try { ctx.logger?.info?.(message) } catch { /* logger is optional */ }
}

/** 把可选的目录配置规范成绝对路径；空值使用平台默认目录。 */
function outputDirectory(configured, fallback) {
  const value = typeof configured === 'string' ? configured.trim() : ''
  if (!value) return fallback
  if (value === '~') return homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return join(homedir(), value.slice(2))
  return resolve(value)
}

// ---------------------------------------------------------------------------
// 输出文件
// ---------------------------------------------------------------------------

function stamp(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
}

function randomTag() {
  return randomBytes(8).toString('hex').slice(0, 6)
}

function fileStem(prefix = 'agnes') {
  return `${prefix}-${stamp()}-${randomTag()}`
}

const EXT_BY_TYPE = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'video/quicktime': '.mov',
}

function extFromUrl(url) {
  try {
    const ext = extname(new URL(url).pathname).toLowerCase()
    return /^\.(png|jpe?g|webp|gif|mp4|webm|mov)$/.test(ext) ? ext : undefined
  } catch { return undefined }
}

async function downloadToFile(url, directory, fallbackExt, timeoutMs = 180000) {
  let res
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  } catch (error) {
    throw new Error(`下载生成结果失败（网络错误）：${error?.message || error}`)
  }
  if (!res.ok) throw new Error(`下载生成结果失败（HTTP ${res.status}）`)
  const buffer = Buffer.from(await res.arrayBuffer())
  if (!buffer.length) throw new Error('下载的生成结果为空')
  const type = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  const ext = EXT_BY_TYPE[type] || extFromUrl(url) || fallbackExt
  await mkdir(directory, { recursive: true })
  const file = join(directory, `${fileStem()}${ext}`)
  await writeFile(file, buffer)
  return { path: file, bytes: buffer.length }
}

// ---------------------------------------------------------------------------
// Agnes API 客户端
// ---------------------------------------------------------------------------

async function requestJson(apiKey, url, { method = 'GET', body, timeoutMs = 120000 } = {}) {
  let res
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const reason = error?.name === 'TimeoutError' ? '请求超时' : (error?.message || String(error))
    throw new Error(`无法连接 Agnes API：${reason}`)
  }
  const text = await res.text()
  let data
  try { data = text ? JSON.parse(text) : undefined } catch { data = undefined }
  if (!res.ok) {
    const raw = data?.error?.message ?? data?.message ?? data?.error ?? data?.detail
    const detail = typeof raw === 'string' ? raw : (raw !== undefined ? JSON.stringify(raw) : '')
    throw new Error(`Agnes API 请求失败（HTTP ${res.status}）${detail ? `：${detail.slice(0, 500)}` : ''}`)
  }
  if (data === undefined) throw new Error('Agnes API 返回了非 JSON 响应')
  return data
}

/** 生图：POST /v1/images/generations，结果保存到本地并返回路径。 */
export async function generateImage({ apiKey, prompt, size = '2K', ratio = '1:1', image, returnBase64 = false, imageDir = DEFAULT_IMAGE_DIR }) {
  if (typeof apiKey !== 'string' || !apiKey) throw new Error('未配置 Agnes API Key')
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('prompt 不能为空')
  const dir = outputDirectory(imageDir, DEFAULT_IMAGE_DIR)
  const body = { model: IMAGE_MODEL, prompt: prompt.trim(), size: size || '2K', extra_body: {} }
  if (ratio) body.ratio = ratio
  const hasInput = Array.isArray(image) && image.length > 0
  if (hasInput) body.extra_body.image = image
  if (returnBase64 === true) {
    // 文档：文生图用顶层 return_base64；图生图（带 image）用 extra_body.response_format。
    if (hasInput) body.extra_body.response_format = 'b64_json'
    else body.return_base64 = true
  } else {
    body.extra_body.response_format = 'url'
  }
  if (Object.keys(body.extra_body).length === 0) delete body.extra_body
  const data = await requestJson(apiKey, `${API_BASE}/v1/images/generations`, { method: 'POST', body, timeoutMs: 180000 })
  const item = Array.isArray(data?.data) ? data.data[0] : undefined
  if (!item) throw new Error('Agnes API 响应缺少图像数据')
  const result = {
    ok: true,
    tool: 'agnes_image',
    model: body.model,
    prompt: body.prompt,
    size: body.size,
    ratio: body.ratio ?? '1:1',
    mode: hasInput ? 'image-to-image' : 'text-to-image',
  }
  if (typeof item.b64_json === 'string' && item.b64_json.length > 0) {
    const match = /^data:([^;]+);base64,(.*)$/s.exec(item.b64_json)
    const mime = (match ? match[1] : 'image/png').trim().toLowerCase()
    const base64 = (match ? match[2] : item.b64_json).replace(/\s+/g, '')
    const buffer = Buffer.from(base64, 'base64')
    if (!buffer.length) throw new Error('Agnes API 返回了空的 base64 图像')
    const ext = EXT_BY_TYPE[mime] || '.png'
    await mkdir(dir, { recursive: true })
    const file = join(dir, `${fileStem()}${ext}`)
    await writeFile(file, buffer)
    return { ...result, source: 'base64', savedTo: file, localPath: file, remoteUrl: item.url ?? null, bytes: buffer.length }
  }
  if (typeof item.url === 'string' && item.url) {
    const saved = await downloadToFile(item.url, dir, '.png')
    return { ...result, source: 'url', savedTo: saved.path, localPath: saved.path, remoteUrl: item.url, bytes: saved.bytes }
  }
  throw new Error('Agnes API 响应既没有 url 也没有 b64_json')
}

/** 创建异步视频任务：POST /v1/videos；完成后需用 agnes_video_status 查询下载。 */
export async function createVideo({ apiKey, prompt, mode = 'text', seconds = '5', size = '720P', aspectRatio, seed, firstFrame, lastFrame, images, audios, videos }) {
  if (typeof apiKey !== 'string' || !apiKey) throw new Error('未配置 Agnes API Key')
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('prompt 不能为空')
  if (!['text', 'keyframe', 'reference'].includes(mode)) throw new Error('mode 只能是 text / keyframe / reference')
  const body = { model: VIDEO_MODEL, prompt: prompt.trim(), mode, seconds: String(seconds ?? '5'), size: size || '720P' }
  if (aspectRatio) body.aspect_ratio = aspectRatio
  if (Number.isInteger(seed)) body.seed = seed
  if (mode === 'keyframe') {
    if (images?.length || audios?.length || videos?.length) throw new Error('keyframe 模式不支持 images / audios / videos 参考素材')
    if (firstFrame) body.first_frame = firstFrame
    if (lastFrame) body.last_frame = lastFrame
    if (!firstFrame && !lastFrame) throw new Error('keyframe 模式至少需要 first_frame 或 last_frame')
  } else if (mode === 'reference') {
    if (firstFrame || lastFrame) throw new Error('reference 模式不支持 first_frame / last_frame，请改用 images / audios / videos')
    if (images?.length) body.images = images
    if (audios?.length) body.audios = audios
    if (videos?.length) body.videos = videos
    if (!images?.length && !audios?.length && !videos?.length) throw new Error('reference 模式至少需要 images、audios 或 videos 之一')
  } else if (firstFrame || lastFrame || images?.length || audios?.length || videos?.length) {
    throw new Error('text 模式不支持参考媒体；请使用 keyframe 或 reference 模式')
  }
  const data = await requestJson(apiKey, `${API_BASE}/v1/videos`, { method: 'POST', body, timeoutMs: 120000 })
  const videoId = data?.video_id || data?.id || data?.task_id
  if (typeof videoId !== 'string' || !videoId) throw new Error('Agnes API 没有返回 video_id')
  return {
    ok: true,
    tool: 'agnes_video',
    video_id: videoId,
    task_id: data.task_id ?? data.id ?? videoId,
    model: VIDEO_MODEL,
    status: data.status ?? 'queued',
    progress: typeof data.progress === 'number' ? data.progress : 0,
    seconds: body.seconds,
    size: body.size,
    aspect_ratio: body.aspect_ratio ?? '16:9',
    mode,
    next: '请使用 agnes_video_status 查询进度；status 变为 completed 时会自动下载到本地。',
  }
}

/** 查询异步视频任务：GET /agnesapi?video_id=...&model_name=...；完成时下载 mp4 到本地。 */
export async function getVideoStatus({ apiKey, videoId, model = VIDEO_MODEL, download = true, videoDir = DEFAULT_VIDEO_DIR }) {
  if (typeof apiKey !== 'string' || !apiKey) throw new Error('未配置 Agnes API Key')
  if (typeof videoId !== 'string' || !videoId.trim()) throw new Error('video_id 不能为空')
  const dir = outputDirectory(videoDir, DEFAULT_VIDEO_DIR)
  const url = new URL(`${API_BASE}/agnesapi`)
  url.searchParams.set('video_id', videoId.trim())
  url.searchParams.set('model_name', model || VIDEO_MODEL)
  const data = await requestJson(apiKey, url.toString(), { timeoutMs: 60000 })
  const status = data?.status ?? data?.internal_status ?? 'unknown'
  const result = {
    ok: true,
    tool: 'agnes_video_status',
    video_id: videoId.trim(),
    model: model || VIDEO_MODEL,
    status,
    progress: typeof data?.progress === 'number' ? data.progress : null,
  }
  if (status === 'failed') {
    const raw = data?.error?.message ?? data?.error ?? '视频生成失败'
    return { ...result, error: typeof raw === 'string' ? raw : JSON.stringify(raw), remoteUrl: null }
  }
  if (status === 'completed') {
    if (typeof data?.url !== 'string' || !data.url) return { ...result, ok: false, error: '任务已完成但响应中没有视频 url' }
    if (download !== true) return { ...result, remoteUrl: data.url, savedTo: null }
    const cacheKey = `${videoId.trim()}\0${dir}`
    const cached = downloadedVideos.get(cacheKey)
    if (cached) return { ...result, remoteUrl: data.url, savedTo: cached.path, localPath: cached.path, bytes: cached.bytes, cached: true }
    try {
      const saved = await downloadToFile(data.url, dir, '.mp4', 240000)
      downloadedVideos.set(cacheKey, saved)
      return { ...result, remoteUrl: data.url, savedTo: saved.path, localPath: saved.path, bytes: saved.bytes }
    } catch (error) {
      return { ...result, remoteUrl: data.url, savedTo: null, downloadError: error?.message || String(error) }
    }
  }
  return result
}

// ---------------------------------------------------------------------------
// 工具包装
// ---------------------------------------------------------------------------

function success(value) {
  return { isError: false, value, content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] }
}

function failure(message) {
  return { isError: true, value: { ok: false, error: message }, content: [{ type: 'text', text: message }] }
}

function preflight(config) {
  const s = snapshot(config)
  if (s.disabled) return { error: 'Agnes 插件当前已停用。请在 DSH「设置 → Agnes」中开启插件开关后重试。' }
  if (!s.apiKey) return { error: '尚未配置 Agnes API Key。请在 DSH「设置 → Agnes」中填写并保存 API Key 后重试。' }
  return { apiKey: s.apiKey }
}

function resultSchema(properties) {
  return { type: 'object', properties: { ok: { type: 'boolean' }, error: { type: 'string' }, ...properties }, additionalProperties: true }
}

const RENDER = (args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

const imageTool = (config) => ({
  name: 'agnes_image',
  description: '用 Agnes Image 2.5 Flash 生成或编辑图片（文生图、图生图、多图合成）。生成结果自动下载并保存到当前用户的 图片/AgnesOutputs 目录（可通过 imageDir 配置），返回 savedTo/localPath 本地路径。prompt 必填；size 为分辨率档位 1K/2K/3K/4K（默认 2K），ratio 为宽高比（默认 1:1）；提供 image 数组（图片 URL 或 Data URI）可做图生图或多图合成。需在 DSH 设置 → Agnes 中配置 API Key 并开启插件开关。',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: '图像生成或编辑的文本描述（必填）' },
      size: { type: 'string', enum: ['1K', '2K', '3K', '4K'], description: '输出分辨率档位，默认 2K；推荐用档位配合 ratio' },
      ratio: { type: 'string', enum: IMAGE_RATIOS, description: '宽高比，默认 1:1；支持 1:1、3:4、4:3、16:9、9:16、2:3、3:2、21:9' },
      image: { type: 'array', items: { type: 'string' }, description: '可选：参考图片 URL 或 Data URI 列表；用于图生图或多图合成' },
      return_base64: { type: 'boolean', description: '可选：让接口以 base64 返回图片（插件最终都会落盘到本地）' },
    },
    required: ['prompt'],
  },
  output: {
    schema: resultSchema({
      tool: { type: 'string' }, model: { type: 'string' }, prompt: { type: 'string' }, size: { type: 'string' }, ratio: { type: 'string' }, mode: { type: 'string' },
      source: { type: 'string' }, savedTo: { type: 'string' }, localPath: { type: 'string' }, remoteUrl: { type: 'string' }, bytes: { type: 'number' },
    }),
    render: RENDER,
  },
  timeoutMs: 240000,
  async execute(args) {
    const check = preflight(config)
    if (check.error) return failure(check.error)
    try {
      return success(await generateImage({
        apiKey: check.apiKey,
        prompt: args.prompt,
        size: args.size,
        ratio: args.ratio,
        image: args.image,
        returnBase64: args.return_base64 === true,
        imageDir: readField(config?.imageDir, ''),
      }))
    } catch (error) {
      return failure(error?.message || String(error))
    }
  },
})

const videoTool = (config) => ({
  name: 'agnes_video',
  description: '创建 Agnes Video 2.5 异步视频生成任务并立即返回 video_id（不会等待生成完成）。创建后请用 agnes_video_status 反复查询进度，任务 completed 时会自动下载视频到当前用户的 视频/AgnesOutputs 目录（可通过 videoDir 配置）。支持 text（文生视频，默认）、keyframe（首帧/尾帧 first_frame/last_frame）、reference（images/audios/videos 参考素材）；媒体需为可公开访问的 URL。prompt 必填。',
  parameters: {
    type: 'object',
    properties: {
      prompt: { type: 'string', description: '视频内容描述（必填）；参考模式可用 <Picture 1>、<Audio 1>、<Video 1> 指代素材' },
      mode: { type: 'string', enum: ['text', 'keyframe', 'reference'], description: '生成模式：text 文生视频（默认）；keyframe 首尾帧控制；reference 多模态参考' },
      seconds: { type: 'string', enum: VIDEO_SECONDS, description: '视频时长（秒），字符串 4–12，默认 5' },
      size: { type: 'string', enum: VIDEO_SIZES, description: '分辨率档位：720P（默认）、1080P、1K、2K' },
      aspect_ratio: { type: 'string', enum: VIDEO_RATIOS, description: '画幅比例：16:9（默认）、9:16、4:3、1:1、3:4、21:9' },
      seed: { type: 'integer', description: '可选：随机种子' },
      first_frame: { type: 'string', description: 'keyframe 模式：首帧图片 URL（与 last_frame 至少提供一个）' },
      last_frame: { type: 'string', description: 'keyframe 模式：尾帧图片 URL' },
      images: { type: 'array', items: { type: 'string' }, description: 'reference 模式：参考图片 URL 列表（最多 8 张）' },
      audios: { type: 'array', items: { type: 'string' }, description: 'reference 模式：参考音频 URL 列表（最多 3 段）' },
      videos: {
        type: 'array',
        items: { type: 'object', properties: { url: { type: 'string' }, start_seconds: { type: 'number' }, require_audio: { type: 'boolean' } }, required: ['url'] },
        description: 'reference 模式：参考视频对象列表（最多 1 个）',
      },
    },
    required: ['prompt'],
  },
  output: {
    schema: resultSchema({
      tool: { type: 'string' }, video_id: { type: 'string' }, task_id: { type: 'string' }, model: { type: 'string' }, status: { type: 'string' }, progress: { type: 'number' },
      seconds: { type: 'string' }, size: { type: 'string' }, aspect_ratio: { type: 'string' }, mode: { type: 'string' }, next: { type: 'string' },
    }),
    render: RENDER,
  },
  timeoutMs: 150000,
  async execute(args) {
    const check = preflight(config)
    if (check.error) return failure(check.error)
    try {
      return success(await createVideo({
        apiKey: check.apiKey,
        prompt: args.prompt,
        mode: args.mode,
        seconds: args.seconds,
        size: args.size,
        aspectRatio: args.aspect_ratio,
        seed: args.seed,
        firstFrame: args.first_frame,
        lastFrame: args.last_frame,
        images: args.images,
        audios: args.audios,
        videos: args.videos,
      }))
    } catch (error) {
      return failure(error?.message || String(error))
    }
  },
})

const statusTool = (config) => ({
  name: 'agnes_video_status',
  description: '查询 Agnes 异步视频任务进度和结果。传入创建任务返回的 video_id；status 为 completed 时自动下载 mp4 到当前用户的 视频/AgnesOutputs 目录（可通过 videoDir 配置）并返回 savedTo/localPath。任务未完成（queued / in_progress）时请等待数秒后再次调用，直到 completed 或 failed。',
  parameters: {
    type: 'object',
    properties: {
      video_id: { type: 'string', description: '创建视频任务返回的 video_id（必填）' },
      model: { type: 'string', description: '可选：创建任务时的模型，默认 agnes-video-2.5' },
      download: { type: 'boolean', description: '可选：completed 时是否自动下载到本地，默认 true' },
    },
    required: ['video_id'],
  },
  output: {
    schema: resultSchema({
      tool: { type: 'string' }, video_id: { type: 'string' }, model: { type: 'string' }, status: { type: 'string' }, progress: { type: 'number' },
      remoteUrl: { type: 'string' }, savedTo: { type: 'string' }, localPath: { type: 'string' }, bytes: { type: 'number' }, downloadError: { type: 'string' }, cached: { type: 'boolean' },
    }),
    render: RENDER,
  },
  timeoutMs: 300000,
  async execute(args) {
    const check = preflight(config)
    if (check.error) return failure(check.error)
    try {
      return success(await getVideoStatus({
        apiKey: check.apiKey,
        videoId: args.video_id,
        model: args.model || VIDEO_MODEL,
        download: args.download !== false,
        videoDir: readField(config?.videoDir, ''),
      }))
    } catch (error) {
      return failure(error?.message || String(error))
    }
  },
})

// ---------------------------------------------------------------------------
// 设置桥（给自定义设置页使用）
// ---------------------------------------------------------------------------

const BRIDGE_PREFIX = '/api/dsh-agens/settings'
const MAX_BODY = 64 * 1024
const MAX_DIRECTORY_LENGTH = 4096

function sendJson(res, status, body) {
  if (res.writableEnded) return
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buf.length
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('请求体过大'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(buf)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text ? JSON.parse(text) : {})
      } catch {
        reject(Object.assign(new Error('请求体不是合法 JSON'), { status: 400 }))
      }
    })
    req.on('error', (error) => reject(Object.assign(error, { status: 400 })))
  })
}

/** 在 settings 服务描述中定位本插件的表单。 */
function findOwnForm(svc) {
  let list
  try { list = svc.describe() } catch (error) { throw new Error(`读取配置失败：${error?.message || error}`) }
  if (!Array.isArray(list)) return undefined
  const names = ['agnes', 'dsh-agens', 'include:agnes', 'include:dsh-agens']
  for (const ns of names) {
    const found = list.find((d) => d.ns === ns)
    if (found) return found
  }
  return list.find((d) => {
    const keys = Object.keys(d?.schema?.dict ?? {})
    return keys.includes('apiKey') && keys.includes('disabled')
  })
}

function formValue(descriptor) {
  const value = descriptor?.value
  return {
    apiKey: typeof value?.apiKey === 'string' ? value.apiKey : '',
    disabled: value?.disabled === true,
    imageDir: typeof value?.imageDir === 'string' ? value.imageDir : '',
    videoDir: typeof value?.videoDir === 'string' ? value.videoDir : '',
    revision: typeof descriptor?.revision === 'number' ? descriptor.revision : 0,
  }
}

function registerSettingsBridge(ctx, webServer, disposers) {
  const getService = () => {
    try { return ctx.get?.('settings') } catch { return undefined }
  }
  const describeHandler = async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { ok: false, code: 'method-not-allowed', message: '仅支持 GET' })
    const svc = getService()
    if (!svc || typeof svc.describe !== 'function') return sendJson(res, 503, { ok: false, code: 'settings-unavailable', message: 'DSH 设置服务尚未就绪，请稍后重试。' })
    try {
      const descriptor = findOwnForm(svc)
      if (!descriptor) return sendJson(res, 404, { ok: false, code: 'ns-not-registered', message: 'DSH 设置服务中还没有 Agnes 的配置项。' })
      const value = formValue(descriptor)
      const payload = JSON.stringify({ ok: true, value: { ...value, writable: svc.writable !== false } })
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(req.method === 'HEAD' ? undefined : payload)
    } catch (error) {
      sendJson(res, 500, { ok: false, code: 'internal', message: error?.message || String(error) })
    }
  }
  const mutateHandler = async (req, res) => {
    if (req.method !== 'POST') return sendJson(res, 405, { ok: false, code: 'method-not-allowed', message: '仅支持 POST' })
    const svc = getService()
    if (!svc || typeof svc.describe !== 'function' || typeof svc.mutate !== 'function') return sendJson(res, 503, { ok: false, code: 'settings-unavailable', message: 'DSH 设置服务尚未就绪，请稍后重试。' })
    try {
      const body = await readJson(req)
      if (body === null || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, { ok: false, code: 'bad-request', message: '请求体必须是 JSON 对象。' })
      const expectedRevision = body.expectedRevision
      if (expectedRevision !== undefined && !(typeof expectedRevision === 'number' && Number.isInteger(expectedRevision) && expectedRevision >= 0)) {
        return sendJson(res, 400, { ok: false, code: 'bad-request', message: 'expectedRevision 必须是非负整数。' })
      }
      if (!Array.isArray(body.ops) || body.ops.length === 0) return sendJson(res, 400, { ok: false, code: 'bad-request', message: '缺少要修改的配置项。' })
      const ops = []
      for (const op of body.ops) {
        if (!op || op.op !== 'set' || !Array.isArray(op.path) || op.path.length !== 1) return sendJson(res, 400, { ok: false, code: 'bad-request', message: '不支持的配置修改操作。' })
        const key = op.path[0]
        if (key === 'apiKey') {
          if (typeof op.value !== 'string') return sendJson(res, 400, { ok: false, code: 'bad-request', message: 'API Key 必须是字符串。' })
          ops.push({ op: 'set', path: ['apiKey'], value: op.value.trim() })
        } else if (key === 'disabled') {
          if (typeof op.value !== 'boolean') return sendJson(res, 400, { ok: false, code: 'bad-request', message: '开关值必须是布尔值。' })
          ops.push({ op: 'set', path: ['disabled'], value: op.value })
        } else if (key === 'imageDir' || key === 'videoDir') {
          if (typeof op.value !== 'string' || op.value.length > MAX_DIRECTORY_LENGTH) {
            return sendJson(res, 400, { ok: false, code: 'bad-request', message: `输出目录必须是不超过 ${MAX_DIRECTORY_LENGTH} 个字符的字符串。` })
          }
          ops.push({ op: 'set', path: [key], value: op.value.trim() })
        } else {
          return sendJson(res, 400, { ok: false, code: 'bad-request', message: '不允许修改该配置项。' })
        }
      }
      const descriptor = findOwnForm(svc)
      if (!descriptor) return sendJson(res, 404, { ok: false, code: 'ns-not-registered', message: 'DSH 设置服务中还没有 Agnes 的配置项。' })
      liveSettings = svc
      liveNamespace = descriptor.ns
      await svc.mutate(descriptor.ns, ops, expectedRevision)
      const fresh = findOwnForm(svc)
      if (!fresh) return sendJson(res, 500, { ok: false, code: 'internal', message: '配置已写入但 Agnes 配置项暂时不可读，请刷新页面确认。' })
      sendJson(res, 200, { ok: true, value: { ...formValue(fresh), writable: svc.writable !== false } })
    } catch (error) {
      const message = error?.message || String(error)
      const status = error?.status || (/conflict|revision|已被.*修改|冲突/i.test(message) ? 409 : 500)
      const code = status === 409 ? 'settings-conflict' : (status === 400 || status === 413 ? 'bad-request' : 'internal')
      sendJson(res, status, { ok: false, code, message })
    }
  }
  disposers.push(webServer.register({
    kind: 'exact', path: `${BRIDGE_PREFIX}/describe`, auth: 'required', handler: describeHandler,
  }))
  disposers.push(webServer.register({
    kind: 'exact', path: `${BRIDGE_PREFIX}/mutate`, auth: 'required', handler: mutateHandler,
  }))
}

// ---------------------------------------------------------------------------
// 插件入口
// ---------------------------------------------------------------------------

export function apply(ctx, config = {}) {
  const disposers = []

  // 工具注册在 tools 的注入作用域内；裸 ctx 注入在部分宿主版本上会导致工具不出现。
  ctx.inject(['tools'], (scoped) => {
    disposers.push(scoped.tools.register(imageTool(config)))
    disposers.push(scoped.tools.register(videoTool(config)))
    disposers.push(scoped.tools.register(statusTool(config)))
  })

  // 设置服务（可选）：既用于关闭自动生成表单，也作为非 volatile 配置形态下的实时值回退。
  try {
    if (typeof ctx.inject === 'function') {
      ctx.inject(['settings'], (sctx) => {
        const svc = sctx.settings ?? (typeof sctx.get === 'function' ? sctx.get('settings') : undefined) ?? (typeof ctx.get === 'function' ? ctx.get('settings') : undefined)
        if (svc && typeof svc.describe === 'function') {
          liveSettings = svc
          try {
            const list = svc.describe()
            const names = ['agnes', 'dsh-agens', 'include:agnes', 'include:dsh-agens']
            const own = Array.isArray(list) ? list.find((d) => d && names.includes(String(d.ns))) : undefined
            if (own) liveNamespace = own.ns
          } catch { /* describe is optional for this fallback */ }
        }
        try {
          if (svc && typeof svc.configure === 'function') {
            ctx.effect(() => svc.configure({ auto: false }, ctx.fiber), 'dsh-agens: settings page policy')
          }
        } catch (error) {
          log(ctx, `dsh-agens: 无法关闭自动设置页（不影响自定义设置页）：${error?.message || error}`)
        }
      })
    }
  } catch (error) {
    log(ctx, `dsh-agens: 无法订阅 settings 服务：${error?.message || error}`)
  }

  // 状态与配置桥：仅供同源已登录的 DSH 设置页使用。
  if (typeof ctx.inject === 'function') {
    ctx.inject(['webServer'], (wctx) => {
      const server = wctx.webServer ?? wctx.get?.('webServer')
      if (server?.register) {
        const local = []
        try {
          registerSettingsBridge(ctx, server, local)
        } catch (error) {
          log(ctx, `dsh-agens: 注册设置桥路由失败：${error?.message || error}`)
        }
        const host = typeof wctx.effect === 'function' ? wctx : ctx
        host.effect(() => () => {
          for (const dispose of local.splice(0)) {
            try { dispose() } catch { /* already disposed */ }
          }
        }, 'dsh-agens: settings bridge')
      } else {
        log(ctx, 'dsh-agens: webServer 服务不可用，设置页将无法读写配置（工具仍可使用 Config 中的配置）。')
      }
    })
  } else {
    log(ctx, 'dsh-agens: 宿主不支持 inject，设置页桥接不可用。')
  }

  ctx.effect(() => () => {
    for (const dispose of disposers.splice(0)) {
      try { dispose() } catch { /* already disposed */ }
    }
  })

  log(ctx, 'dsh-agens: 已加载（工具 agnes_image / agnes_video / agnes_video_status，设置桥 /api/dsh-agens/settings/*）')
}

export const __internals = { readField, snapshot, requestJson, generateImage, createVideo, getVideoStatus, formValue, findOwnForm, registerSettingsBridge, outputDirectory, IMAGE_MODEL, VIDEO_MODEL, API_BASE, DEFAULT_IMAGE_DIR, DEFAULT_VIDEO_DIR, MAX_DIRECTORY_LENGTH }
