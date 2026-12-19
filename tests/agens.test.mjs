import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'

import {
  apply,
  Config,
  generateImage,
  createVideo,
  getVideoStatus,
  __internals,
} from '../index.js'

const {
  outputDirectory,
  formValue,
  findOwnForm,
  registerSettingsBridge,
  MAX_DIRECTORY_LENGTH,
  DEFAULT_IMAGE_DIR,
  DEFAULT_VIDEO_DIR,
} = __internals
const nativeFetch = globalThis.fetch

function jsonResponse(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function binaryResponse(bytes, type) {
  return new Response(bytes, { status: 200, headers: { 'content-type': type } })
}

function useFetch(t, handler) {
  const calls = []
  globalThis.fetch = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    return handler(String(url), options, calls.length)
  }
  t.after(() => {
    globalThis.fetch = nativeFetch
  })
  return calls
}

function registerTools(config) {
  const tools = new Map()
  const disposers = []
  const ctx = {
    logger: { info() {} },
    inject(deps, callback) {
      if (!deps.includes('tools')) return
      callback({
        tools: {
          register(tool) {
            tools.set(tool.name, tool)
            return () => tools.delete(tool.name)
          },
        },
      })
    },
    effect(callback) {
      const dispose = callback()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
  }
  apply(ctx, config)
  return {
    tools,
    dispose() {
      for (const off of disposers.splice(0)) off()
    },
  }
}

test('默认输出目录跟随当前用户，而不是某台机器的固定盘符', () => {
  assert.equal(DEFAULT_IMAGE_DIR, join(homedir(), 'Pictures', 'AgnesOutputs'))
  assert.equal(DEFAULT_VIDEO_DIR, join(homedir(), 'Videos', 'AgnesOutputs'))
  assert.equal(outputDirectory('', DEFAULT_IMAGE_DIR), DEFAULT_IMAGE_DIR)
  assert.equal(outputDirectory('   ', DEFAULT_IMAGE_DIR), DEFAULT_IMAGE_DIR)
  assert.equal(outputDirectory('~', DEFAULT_IMAGE_DIR), homedir())
  assert.equal(outputDirectory('~/Pictures/test', DEFAULT_IMAGE_DIR), join(homedir(), 'Pictures', 'test'))
  assert.equal(outputDirectory('relative-output', DEFAULT_IMAGE_DIR), resolve('relative-output'))
})

test('配置声明支持实时更新与可选的图片、视频目录', () => {
  const defaults = Config({})
  assert.equal(defaults.imageDir.get(), '')
  assert.equal(defaults.videoDir.get(), '')
  assert.equal(defaults.apiKey.get(), '')
  assert.equal(defaults.disabled.get(), false)
  const selected = Config({ apiKey: 'fake-key-for-controls-test', imageDir: 'D:/out/images', videoDir: 'D:/out/videos' })
  assert.equal(selected.imageDir.get(), 'D:/out/images')
  assert.equal(selected.videoDir.get(), 'D:/out/videos')
})

test('生图：无 Key、空 prompt 和停用状态都不会请求外部接口', async (t) => {
  const calls = useFetch(t, () => {
    throw new Error('不应该发起网络请求')
  })
  await assert.rejects(generateImage({ apiKey: '', prompt: 'cat' }), /未配置 Agnes API Key/)
  await assert.rejects(generateImage({ apiKey: 'fake-key-for-controls-test', prompt: '   ' }), /prompt 不能为空/)
  const missingKey = registerTools({ apiKey: '', disabled: false })
  try {
    const result = await missingKey.tools.get('agnes_image').execute({ prompt: 'cat' })
    assert.equal(result.isError, true)
    assert.match(result.value.error, /尚未配置 Agnes API Key/)
  } finally {
    missingKey.dispose()
  }
  const disabled = registerTools({ apiKey: { get: () => 'fake-key-for-controls-test' }, disabled: { get: () => true } })
  try {
    const result = await disabled.tools.get('agnes_image').execute({ prompt: 'cat' })
    assert.equal(result.isError, true)
    assert.match(result.value.error, /当前已停用/)
  } finally {
    disabled.dispose()
  }
  assert.equal(calls.length, 0)
})

test('生图：URL 结果写入自定义目录，请求头和参数正确，密钥不进入返回对象', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-agens-test-image-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4])
  const calls = useFetch(t, (url) => {
    if (url === 'https://api.agnes-ai.cn/v1/images/generations') {
      return jsonResponse({ data: [{ url: 'https://cdn.example.invalid/generated.png' }] })
    }
    if (url === 'https://cdn.example.invalid/generated.png') {
      return binaryResponse(png, 'image/png')
    }
    throw new Error(`unexpected URL: ${url}`)
  })
  const apiKey = 'fake-key-for-controls-test'
  const result = await generateImage({
    apiKey,
    prompt: '  一只橘猫坐在窗台上  ',
    size: '3K',
    ratio: '16:9',
    imageDir: root,
  })
  assert.equal(result.ok, true)
  assert.equal(result.tool, 'agnes_image')
  assert.equal(result.mode, 'text-to-image')
  assert.equal(result.savedTo, result.localPath)
  assert.equal(result.bytes, png.length)
  assert.equal(result.remoteUrl, 'https://cdn.example.invalid/generated.png')
  assert.equal(JSON.stringify(result).includes(apiKey), false)
  const files = await readdir(root)
  assert.equal(files.length, 1)
  assert.match(files[0], /^agnes-\d{8}-\d{6}-[0-9a-f]{6}\.png$/)
  assert.equal(join(root, files[0]), result.savedTo)
  assert.deepEqual(new Uint8Array(await readFile(result.savedTo)), png)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.headers.Authorization, `Bearer ${apiKey}`)
  const body = JSON.parse(calls[0].options.body)
  assert.deepEqual(body, {
    model: 'agnes-image-2.5-flash',
    prompt: '一只橘猫坐在窗台上',
    size: '3K',
    ratio: '16:9',
    extra_body: { response_format: 'url' },
  })
  assert.equal(calls[1].options.method, undefined)
})

test('生图：base64 结果解码落盘，图生图使用文档规定的返回格式', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-agens-test-base64-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const jpeg = Buffer.from([255, 216, 255, 224, 1, 2, 3, 4, 255, 217])
  const calls = useFetch(t, () => jsonResponse({
    data: [{ b64_json: `data:image/jpeg;base64,${jpeg.toString('base64')}` }],
  }))
  const result = await generateImage({
    apiKey: 'fake-key-for-controls-test',
    prompt: '把背景改成海边',
    image: ['https://example.invalid/reference.png'],
    returnBase64: true,
    imageDir: root,
  })
  assert.equal(result.source, 'base64')
  assert.equal(result.mode, 'image-to-image')
  assert.equal(result.remoteUrl, null)
  assert.equal(result.bytes, jpeg.length)
  assert.match(result.savedTo, /\.jpg$/)
  assert.deepEqual(await readFile(result.savedTo), jpeg)
  const body = JSON.parse(calls[0].options.body)
  assert.deepEqual(body.extra_body, {
    image: ['https://example.invalid/reference.png'],
    response_format: 'b64_json',
  })
  assert.equal(body.return_base64, undefined)
})

test('API 错误被转换成包含状态码的明确错误，已有密钥不会出现在错误中', async (t) => {
  useFetch(t, () => jsonResponse({ error: { message: 'invalid token' } }, 401))
  await assert.rejects(
    generateImage({ apiKey: 'fake-key-for-controls-test', prompt: 'cat' }),
    (error) => /Agnes API 请求失败（HTTP 401）.*invalid token/.test(error.message)
      && !error.message.includes('fake-key-for-controls-test'),
  )
})

test('视频：创建请求、模式校验与完成下载使用可配置目录和按目录隔离的缓存', async (t) => {
  const firstDir = await mkdtemp(join(tmpdir(), 'dsh-agens-test-video-a-'))
  const secondDir = await mkdtemp(join(tmpdir(), 'dsh-agens-test-video-b-'))
  t.after(async () => {
    await rm(firstDir, { recursive: true, force: true })
    await rm(secondDir, { recursive: true, force: true })
  })
  const mp4 = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112, 109, 112, 52, 50])
  let cdnDownloads = 0
  const calls = useFetch(t, (url) => {
    if (url === 'https://api.agnes-ai.cn/v1/videos') {
      return jsonResponse({ video_id: 'video-test-1', status: 'queued' })
    }
    if (url.startsWith('https://api.agnes-ai.cn/agnesapi?')) {
      return jsonResponse({ status: 'completed', progress: 100, url: 'https://cdn.example.invalid/result.mp4' })
    }
    if (url === 'https://cdn.example.invalid/result.mp4') {
      cdnDownloads += 1
      return binaryResponse(mp4, 'video/mp4')
    }
    throw new Error(`unexpected URL: ${url}`)
  })
  await assert.rejects(createVideo({ apiKey: '', prompt: 'sea' }), /未配置 Agnes API Key/)
  await assert.rejects(createVideo({ apiKey: 'fake-key-for-controls-test', prompt: 'sea', mode: 'keyframe' }), /至少需要 first_frame 或 last_frame/)
  const task = await createVideo({
    apiKey: 'fake-key-for-controls-test',
    prompt: '日落时的海浪',
    mode: 'text',
    seconds: '7',
    size: '1080P',
    aspectRatio: '16:9',
    seed: 42,
  })
  assert.equal(task.video_id, 'video-test-1')
  assert.equal(task.status, 'queued')
  assert.equal(task.seconds, '7')
  assert.equal(task.aspect_ratio, '16:9')
  const createBody = JSON.parse(calls[0].options.body)
  assert.equal(createBody.model, 'agnes-video-2.5')
  assert.equal(createBody.mode, 'text')
  assert.equal(createBody.seed, 42)
  const saved = await getVideoStatus({ apiKey: 'fake-key-for-controls-test', videoId: 'video-test-1', videoDir: firstDir })
  assert.equal(calls[1].url, 'https://api.agnes-ai.cn/agnesapi?video_id=video-test-1&model_name=agnes-video-2.5')
  assert.equal(saved.savedTo, saved.localPath)
  assert.equal(saved.bytes, mp4.length)
  assert.equal(saved.cached, undefined)
  assert.match(saved.savedTo, /\.mp4$/)
  assert.deepEqual(new Uint8Array(await readFile(saved.savedTo)), mp4)
  const cached = await getVideoStatus({ apiKey: 'fake-key-for-controls-test', videoId: 'video-test-1', videoDir: firstDir })
  assert.equal(cached.cached, true)
  assert.equal(cached.savedTo, saved.savedTo)
  assert.equal(cdnDownloads, 1)
  const otherDir = await getVideoStatus({ apiKey: 'fake-key-for-controls-test', videoId: 'video-test-1', videoDir: secondDir })
  assert.equal(otherDir.cached, undefined)
  assert.equal(otherDir.savedTo.startsWith(secondDir), true)
  assert.notEqual(otherDir.savedTo, saved.savedTo)
  assert.equal(cdnDownloads, 2)
  const otherFiles = await readdir(secondDir)
  assert.equal(otherFiles.length, 1)
  assert.equal(join(secondDir, otherFiles[0]), otherDir.savedTo)
  assert.deepEqual(new Uint8Array(await readFile(otherDir.savedTo)), mp4)
})

test('视频：失败任务与不下载选项不会写文件', async (t) => {
  const calls = useFetch(t, (url) => {
    if (url.includes('video_id=bad-task')) return jsonResponse({ status: 'failed', error: { message: 'upstream rejected' } })
    return jsonResponse({ status: 'completed', url: 'https://cdn.example.invalid/should-not-download.mp4' })
  })
  const failed = await getVideoStatus({ apiKey: 'fake-key-for-controls-test', videoId: 'bad-task' })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.error, 'upstream rejected')
  const noDownload = await getVideoStatus({ apiKey: 'fake-key-for-controls-test', videoId: 'good-task', download: false })
  assert.equal(noDownload.savedTo, null)
  assert.equal(noDownload.remoteUrl, 'https://cdn.example.invalid/should-not-download.mp4')
  assert.equal(calls.some(call => call.url.startsWith('https://cdn.')), false)
})

test('插件工具包装把实时目录配置传给下载函数，并可正常注销', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-agens-test-tool-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const png = new Uint8Array([137, 80, 78, 71, 1, 2, 3])
  useFetch(t, (url) => {
    if (url === 'https://api.agnes-ai.cn/v1/images/generations') return jsonResponse({ data: [{ url: 'https://cdn.example.invalid/tool.png' }] })
    return binaryResponse(png, 'image/png')
  })
  const registered = registerTools({
    apiKey: { get: () => 'fake-key-for-controls-test' },
    disabled: { get: () => false },
    imageDir: { get: () => root },
    videoDir: { get: () => root },
  })
  try {
    assert.deepEqual([...registered.tools.keys()].sort(), ['agnes_image', 'agnes_video', 'agnes_video_status'])
    const result = await registered.tools.get('agnes_image').execute({ prompt: 'tool test' })
    assert.equal(result.isError, false)
    assert.equal(result.value.savedTo.startsWith(root), true)
    assert.equal((await readdir(root)).length, 1)
  } finally {
    registered.dispose()
  }
  assert.equal(registered.tools.size, 0)
})

function createSettingsService(initial = {}) {
  let revision = 1
  const value = {
    apiKey: 'fake-key-for-controls-test',
    disabled: false,
    imageDir: '',
    videoDir: '',
    ...initial,
  }
  const calls = []
  return {
    writable: true,
    calls,
    get value() { return value },
    get revision() { return revision },
    describe() {
      return [{
        ns: 'agnes',
        value: { ...value },
        revision,
        schema: { dict: { apiKey: {}, disabled: {}, imageDir: {}, videoDir: {} } },
      }]
    },
    async mutate(ns, ops, expectedRevision) {
      calls.push({ ns, ops, expectedRevision })
      if (expectedRevision !== revision) throw Object.assign(new Error('revision conflict'), { status: 409 })
      for (const op of ops) {
        assert.equal(op.op, 'set')
        assert.equal(op.path.length, 1)
        value[op.path[0]] = op.value
      }
      revision += 1
    },
  }
}

async function callBridge(handler, { method = 'GET', body } = {}) {
  const request = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  request.method = method
  const response = {
    status: 0,
    headers: {},
    body: undefined,
    writableEnded: false,
    writeHead(status, headers) { this.status = status; this.headers = headers },
    end(payload) {
      this.writableEnded = true
      if (payload !== undefined) this.body = JSON.parse(payload)
    },
  }
  await handler(request, response)
  return response
}

function mountSettingsBridge(service) {
  const routes = new Map()
  const disposers = []
  const ctx = { get(name) { return name === 'settings' ? service : undefined } }
  const webServer = { register(route) { routes.set(route.path, route.handler); return () => routes.delete(route.path) } }
  registerSettingsBridge(ctx, webServer, disposers)
  return { routes, dispose() { for (const off of disposers.splice(0)) off() } }
}

test('设置表单值包含两个独立目录，且可通过配置字段定位', () => {
  const descriptor = {
    ns: 'custom-agnes-namespace',
    value: { apiKey: 'fake-key-for-controls-test', disabled: false, imageDir: 'D:/out/images', videoDir: 'D:/out/videos' },
    revision: 7,
    schema: { dict: { apiKey: {}, disabled: {}, imageDir: {}, videoDir: {} } },
  }
  const svc = { describe: () => [descriptor] }
  assert.equal(findOwnForm(svc), descriptor)
  assert.deepEqual(formValue(descriptor), {
    apiKey: 'fake-key-for-controls-test',
    disabled: false,
    imageDir: 'D:/out/images',
    videoDir: 'D:/out/videos',
    revision: 7,
  })
  assert.deepEqual(formValue(null), { apiKey: '', disabled: false, imageDir: '', videoDir: '', revision: 0 })
})

test('设置桥可分别保存图片和视频目录，保留密钥并支持清空恢复默认', async () => {
  const service = createSettingsService({ imageDir: 'D:/old/images', videoDir: 'D:/old/videos' })
  const bridge = mountSettingsBridge(service)
  try {
    const base = '/api/dsh-agens/settings'
    const described = await callBridge(bridge.routes.get(`${base}/describe`))
    assert.equal(described.status, 200)
    assert.equal(described.body.ok, true)
    assert.equal(described.body.value.writable, true)
    assert.equal(described.body.value.imageDir, 'D:/old/images')
    assert.equal(described.body.value.videoDir, 'D:/old/videos')

    const saved = await callBridge(bridge.routes.get(`${base}/mutate`), {
      method: 'POST',
      body: {
        expectedRevision: 1,
        ops: [
          { op: 'set', path: ['imageDir'], value: '  D:/AI/images  ' },
          { op: 'set', path: ['videoDir'], value: '~/Videos/Agnes' },
        ],
      },
    })
    assert.equal(saved.status, 200)
    assert.equal(saved.body.ok, true)
    assert.equal(saved.body.value.imageDir, 'D:/AI/images')
    assert.equal(saved.body.value.videoDir, '~/Videos/Agnes')
    assert.equal(saved.body.value.apiKey, 'fake-key-for-controls-test')
    assert.equal(service.value.imageDir, 'D:/AI/images')
    assert.equal(service.value.videoDir, '~/Videos/Agnes')
    assert.equal(service.value.apiKey, 'fake-key-for-controls-test')
    assert.deepEqual(service.calls[0], {
      ns: 'agnes',
      expectedRevision: 1,
      ops: [
        { op: 'set', path: ['imageDir'], value: 'D:/AI/images' },
        { op: 'set', path: ['videoDir'], value: '~/Videos/Agnes' },
      ],
    })

    const cleared = await callBridge(bridge.routes.get(`${base}/mutate`), {
      method: 'POST',
      body: { expectedRevision: 2, ops: [{ op: 'set', path: ['imageDir'], value: '' }] },
    })
    assert.equal(cleared.status, 200)
    assert.equal(cleared.body.value.imageDir, '')
    assert.equal(cleared.body.value.videoDir, '~/Videos/Agnes')
    assert.equal(cleared.body.value.revision, 3)
  } finally {
    bridge.dispose()
  }
})

test('settings UI uses a directory picker instead of text inputs for output folders', async () => {
  const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

  assert.match(source, /uiWorkspace/)
  assert.match(source, /pickDirectory\(\)/)
  assert.match(source, /chooseDir:/)
  assert.match(source, /clearDir:/)
  assert.doesNotMatch(source, /id: 'dsha-imageDir', className: 'dsha-input', type: 'text'/)
  assert.doesNotMatch(source, /id: 'dsha-videoDir', className: 'dsha-input', type: 'text'/)
})

test('manifest declares host-provided schemastery as a peer dependency', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))

  assert.equal(pkg.name, 'dsh-agens')
  assert.equal(pkg.private, undefined)
  assert.equal(pkg.license, 'MIT')
  assert.equal(pkg.peerDependencies['@deepseek-ai/schemastery'], '^3.20.0')
  assert.equal(pkg.dependencies, undefined)
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
})

test('设置桥拒绝非字符串或过长的输出目录，且不写入配置', async () => {
  const service = createSettingsService()
  const bridge = mountSettingsBridge(service)
  try {
    const mutate = bridge.routes.get('/api/dsh-agens/settings/mutate')
    for (const value of [123, null, 'x'.repeat(MAX_DIRECTORY_LENGTH + 1)]) {
      const response = await callBridge(mutate, {
        method: 'POST',
        body: { expectedRevision: 1, ops: [{ op: 'set', path: ['videoDir'], value }] },
      })
      assert.equal(response.status, 400)
      assert.equal(response.body.ok, false)
      assert.equal(response.body.code, 'bad-request')
    }
    const unknown = await callBridge(mutate, {
      method: 'POST',
      body: { expectedRevision: 1, ops: [{ op: 'set', path: ['other'], value: 'x' }] },
    })
    assert.equal(unknown.status, 400)
    assert.equal(service.calls.length, 0)
    assert.equal(service.value.videoDir, '')
    assert.equal(service.revision, 1)
  } finally {
    bridge.dispose()
  }
})
