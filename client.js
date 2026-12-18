/**
 * dsh-agens — browser half.
 *
 * Adds one page to the Settings dialog (`settings.section`): "Agnes AI".
 * The page reads and writes this plugin's own Config fields (`apiKey`, `disabled`,
 * `imageDir`, `videoDir`)
 * through the host bridge `/api/dsh-agens/settings/{describe,mutate}`, so edits
 * land in the profile's cordis.patch.yml and take effect live (both fields are
 * volatile and read on every tool call by the host half).
 */
window.__ModuleLoader__.load({
  id: 'dsh-agens',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports

    var React = require('react')
    var h = React.createElement

    var SETTINGS_SLOT = 'settings.section'
    var SETTINGS_ICON_SLOT = 'settings.section.icon'
    var SETTINGS_ENTRY_ID = 'dsh-agens-settings'
    var SETTINGS_ORDER = 215
    var DESCRIBE_PATH = '/api/dsh-agens/settings/describe'
    var MUTATE_PATH = '/api/dsh-agens/settings/mutate'

    var STRINGS = {
      zh: {
        nav: 'Agnes AI',
        title: 'Agnes AI',
        subtitle: '生图与生视频工具：agnes_image、agnes_video、agnes_video_status',
        loading: '正在读取配置…',
        loadFailed: '读取配置失败',
        retry: '重试',
        refresh: '重新读取',
        switchGroup: '插件开关',
        switchLabel: '启用 Agnes 工具',
        switchOnHint: '已启用：工具可正常调用 Agnes API。',
        switchOffHint: '已暂停：插件仍保持加载，但工具不会调用外部 API。重新开启即可恢复。',
        pillOn: '运行中',
        pillOff: '已暂停',
        keyGroup: 'API 填写栏',
        keyLabel: 'API Key',
        keyPlaceholder: 'sk-...',
        show: '显示',
        hide: '隐藏',
        save: '保存',
        saving: '保存中…',
        reset: '撤销修改',
        saved: 'API Key 已保存，立即生效。',
        saveFailed: '保存失败',
        keyRequired: 'API Key 不能为空。',
        outputGroup: '输出目录',
        outputHint: '分别选择图片和视频的保存位置；点击“选择目录”打开系统文件夹弹窗，清空后使用默认目录。',
        imageDirLabel: '图片输出目录',
        videoDirLabel: '视频输出目录',
        imageDirPlaceholder: '默认：用户的 Pictures/AgnesOutputs',
        videoDirPlaceholder: '默认：用户的 Videos/AgnesOutputs',
        chooseDir: '选择目录',
        clearDir: '清空（使用默认）',
        pickFailed: '打开目录选择弹窗失败',
        pickCancelled: '已取消选择',
        pickBusy: '正在等待目录选择…',
        saveDirs: '保存目录',
        dirsSaved: '输出目录已保存，后续生成立即使用新位置。',
        dirsFailed: '保存输出目录失败',
        switchSavedOn: '插件已启用，立即生效。',
        switchSavedOff: '插件已暂停，立即生效。',
        switchFailed: '切换失败',
        conflict: '配置已被其他地方修改，已重新读取，请再试一次。',
        readOnly: '当前 profile 不允许写入配置。',
        footer: '密钥保存在本机 DSH profile 配置中，仅本机已登录的 DSH 界面可读写。',
        configured: '已配置',
        notConfigured: '未配置 API Key',
      },
      en: {
        nav: 'Agnes AI',
        title: 'Agnes AI',
        subtitle: 'Image & video tools: agnes_image, agnes_video, agnes_video_status',
        loading: 'Loading configuration…',
        loadFailed: 'Failed to load configuration',
        retry: 'Retry',
        refresh: 'Reload',
        switchGroup: 'Plugin switch',
        switchLabel: 'Enable Agnes tools',
        switchOnHint: 'Enabled: tools can call the Agnes API.',
        switchOffHint: 'Paused: the plugin stays loaded, but tools do not call the external API. Turn it back on to resume.',
        pillOn: 'Running',
        pillOff: 'Paused',
        keyGroup: 'API key',
        keyLabel: 'API Key',
        keyPlaceholder: 'sk-...',
        show: 'Show',
        hide: 'Hide',
        save: 'Save',
        saving: 'Saving…',
        reset: 'Revert',
        saved: 'API key saved and active immediately.',
        saveFailed: 'Save failed',
        keyRequired: 'API key cannot be empty.',
        outputGroup: 'Output folders',
        outputHint: 'Choose separate save locations for images and videos. Click “Choose folder” to open the system folder picker; clear a folder to use its default.',
        imageDirLabel: 'Image output folder',
        videoDirLabel: 'Video output folder',
        imageDirPlaceholder: 'Default: Pictures/AgnesOutputs',
        videoDirPlaceholder: 'Default: Videos/AgnesOutputs',
        chooseDir: 'Choose folder',
        clearDir: 'Clear (use default)',
        pickFailed: 'Failed to open the folder picker',
        pickCancelled: 'Selection cancelled',
        pickBusy: 'Waiting for folder picker…',
        saveDirs: 'Save folders',
        dirsSaved: 'Output folders saved. New generations will use them immediately.',
        dirsFailed: 'Failed to save output folders',
        switchSavedOn: 'Plugin enabled. Takes effect immediately.',
        switchSavedOff: 'Plugin paused. Takes effect immediately.',
        switchFailed: 'Switch failed',
        conflict: 'Configuration was changed elsewhere; reloaded. Please try again.',
        readOnly: 'This profile does not allow editing configuration.',
        footer: 'The key is stored in this machine\'s DSH profile and can only be read or written by the logged-in local DSH UI.',
        configured: 'Configured',
        notConfigured: 'API key not configured',
      },
    }

    function hostLang(ctx) {
      try {
        var service = ctx && typeof ctx.get === 'function' ? ctx.get('locale') : undefined
        if (service && typeof service.getLocale === 'function') {
          var snap = service.getLocale()
          if (snap && typeof snap.active === 'string' && snap.active) return snap.active
        }
      } catch (e) { /* optional service */ }
      try {
        var lang = (typeof navigator !== 'undefined' && navigator.language) || 'zh'
        return lang
      } catch (e) { return 'zh' }
    }
    function copy(ctx) { return /^zh/i.test(hostLang(ctx)) ? STRINGS.zh : STRINGS.en }

    var CSS = [
      '.dsha-page{display:flex;flex-direction:column;gap:14px;padding:4px 2px 12px;max-width:760px;font-size:13px;line-height:1.55;color:var(--dsw-alias-label-primary,#1f2329)}',
      '.dsha-head{display:flex;flex-direction:column;gap:2px}',
      '.dsha-title{margin:0;font-size:16px;font-weight:600;line-height:1.4}',
      '.dsha-sub{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dsha-card{border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.24));border-radius:12px;padding:12px 14px;display:flex;flex-direction:column;gap:8px;background:var(--dsw-alias-bg-layer-1,transparent)}',
      '.dsha-groupTitle{font-size:12px;font-weight:600;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dsha-row{display:flex;align-items:center;justify-content:space-between;gap:12px}',
      '.dsha-switchWrap{display:flex;align-items:center;gap:8px;cursor:pointer;user-select:none}',
      '.dsha-switch{appearance:none;-webkit-appearance:none;position:relative;width:36px;height:20px;margin:0;border-radius:999px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.35));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.2));cursor:pointer;transition:background-color .15s ease,border-color .15s ease;flex:0 0 auto}',
      '.dsha-switch:checked{background:var(--dsw-alias-button-info-fill,#4d6bfe);border-color:var(--dsw-alias-button-info-fill,#4d6bfe)}',
      '.dsha-switch::after{content:"";position:absolute;top:1px;left:1px;width:16px;height:16px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:transform .15s ease}',
      '.dsha-switch:checked::after{transform:translateX(16px)}',
      '.dsha-switch:focus-visible{outline:2px solid color-mix(in srgb,var(--dsw-alias-button-info-fill,#4d6bfe) 50%,transparent);outline-offset:2px}',
      '.dsha-switch:disabled{opacity:.5;cursor:not-allowed}',
      '.dsha-switchLabel{font-size:13px;font-weight:500}',
      '.dsha-pill{display:inline-flex;align-items:center;height:20px;padding:0 8px;border-radius:999px;font-size:11px;font-weight:500;white-space:nowrap}',
      '.dsha-pill--on{color:var(--dsw-alias-state-success-primary,#137333);background:color-mix(in srgb,var(--dsw-alias-state-success-primary,#137333) 14%,transparent)}',
      '.dsha-pill--off{color:var(--dsw-alias-label-secondary,#6b7280);background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.15))}',
      '.dsha-hint{margin:0;font-size:12px;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dsha-keyForm{display:flex;flex-direction:column;gap:8px}',
      '.dsha-keyRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dsha-input{flex:1 1 320px;min-width:220px;height:32px;padding:0 10px;font:inherit;font-size:13px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.32));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.08));color:inherit;outline:none;box-sizing:border-box}',
      '.dsha-input:focus{border-color:var(--dsw-alias-button-info-fill,#4d6bfe);box-shadow:0 0 0 2px color-mix(in srgb,var(--dsw-alias-button-info-fill,#4d6bfe) 22%,transparent)}',
      '.dsha-dirRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '.dsha-dirValue{flex:1 1 320px;min-width:220px;height:32px;line-height:30px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1,rgba(127,127,127,.28));background:var(--dsw-alias-bg-layer-2,rgba(127,127,127,.05));color:var(--dsw-alias-label-secondary,#6b7280);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box}',
      '.dsha-dirValue--set{color:var(--dsw-alias-label-primary,#1f2329)}',
      '.dsha-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 14px;font:inherit;font-size:12px;font-weight:500;line-height:1;cursor:pointer;border-radius:8px;border:1px solid transparent;background:var(--dsw-alias-button-primary-fill,#2f6feb);color:var(--dsw-alias-label-primary-foreground,#fff);-webkit-text-fill-color:var(--dsw-alias-label-primary-foreground,#fff);white-space:nowrap;appearance:none;transition:opacity .1s ease,background-color .1s ease}',
      '.dsha-btn:disabled{cursor:not-allowed}',
      '.dsha-btn--quiet{background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);-webkit-text-fill-color:currentColor;box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l1,rgba(127,127,127,.32))}',
      '.dsha-btn--quiet:hover:not(:disabled){color:var(--dsw-alias-label-primary,#1f2329);-webkit-text-fill-color:currentColor;background:color-mix(in srgb,var(--dsw-alias-label-primary,#1f2329) 8%,transparent);opacity:1;filter:none}',
      '.dsha-btn--quiet:disabled{opacity:.5}',
      /* 主按钮（保存/重试）：使用宿主成对的“主按钮填充色 + 主按钮前景色”。
         旧写法误把 --dsw-alias-brand-primary 当按钮填充色：深色主题里它是近白色，
         再叠加禁用态透明度就成了灰底灰字。这里显式写出成对颜色，并覆盖启用/悬停/禁用三态。 */
      '.dsha-btn:not(.dsha-btn--quiet),.dsha-btn:not(.dsha-btn--quiet):disabled{background:var(--dsw-alias-button-primary-fill,#2f6feb);color:var(--dsw-alias-label-primary-foreground,#fff);-webkit-text-fill-color:var(--dsw-alias-label-primary-foreground,#fff);opacity:1}',
      '.dsha-btn:not(.dsha-btn--quiet):hover:not(:disabled){background:var(--dsw-alias-button-primary-hover,var(--dsw-alias-button-primary-fill,#2f6feb));color:var(--dsw-alias-label-primary-foreground,#fff)}',
      '.dsha-btn:not(.dsha-btn--quiet):disabled{opacity:.55}',
      '.dsha-btn:focus-visible{outline:2px solid color-mix(in srgb,var(--dsw-alias-button-info-fill,#4d6bfe) 50%,transparent);outline-offset:2px}',
      '.dsha-notice{margin:0;font-size:12px;line-height:1.6}',
      '.dsha-notice--ok{color:var(--dsw-alias-state-success-primary,#137333)}',
      '.dsha-notice--error{color:var(--dsw-alias-state-error-primary,#c0392b)}',
      '.dsha-notice--info{color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dsha-foot{margin:0;font-size:11.5px;color:var(--dsw-alias-label-secondary,#6b7280);opacity:.85}',
      '.dsha-icon{display:inline-flex;align-items:center;justify-content:center}',
    ].join('')

    function installStyles() {
      if (typeof document === 'undefined') return
      if (document.getElementById('dsh-agens-settings-style')) return
      var el = document.createElement('style')
      el.id = 'dsh-agens-settings-style'
      el.textContent = CSS
      document.head.appendChild(el)
    }

    function AgnesIcon(props) {
      var size = props && typeof props.size === 'number' && props.size > 0 ? props.size : 16
      return h('svg', {
        xmlns: 'http://www.w3.org/2000/svg', viewBox: '0 0 24 24', width: size, height: size,
        fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', focusable: 'false',
      },
      h('path', { d: 'M11 3.5l1.9 5.1 5.1 1.9-5.1 1.9L11 17.5l-1.9-5.1L4 10.5l5.1-1.9L11 3.5z' }),
      h('path', { d: 'M18.2 14.6l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z' }))
    }

    function SettingsNavIcon(props) {
      return h('span', { className: 'dsha-icon' }, h(AgnesIcon, { size: props && typeof props.size === 'number' ? props.size : 16 }))
    }

    function requestJson(path, options) {
      return fetch(path, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, options || {})).then(function (res) {
        return res.text().then(function (text) {
          var data = null
          try { data = text ? JSON.parse(text) : null } catch (e) { data = null }
          return { status: res.status, data: data }
        })
      })
    }

    function errorText(t, fallback, body) {
      if (body && body.code === 'settings-conflict') return t.conflict
      var msg = body && typeof body.message === 'string' && body.message ? body.message : ''
      return msg ? fallback + '：' + msg : fallback
    }

    function getDirectoryPicker(ctx) {
      var uiWorkspace = ctx && typeof ctx.get === 'function' ? ctx.get('uiWorkspace') : undefined
      if (uiWorkspace && typeof uiWorkspace.pickDirectory === 'function') return uiWorkspace
      var legacy = ctx && typeof ctx.get === 'function' ? ctx.get('workspaces') : undefined
      if (!legacy || typeof legacy.pickDirectory !== 'function') legacy = ctx && ctx.workspaces
      return legacy && typeof legacy.pickDirectory === 'function' ? legacy : null
    }

    function SettingsPage(props) {
      var t = copy(props && props.ctx)
      var _state = React.useState({ phase: 'loading', value: null, error: '' })
      var state = _state[0], setState = _state[1]
      var _draft = React.useState('')
      var draft = _draft[0], setDraft = _draft[1]
      var _imageDraft = React.useState('')
      var imageDraft = _imageDraft[0], setImageDraft = _imageDraft[1]
      var _videoDraft = React.useState('')
      var videoDraft = _videoDraft[0], setVideoDraft = _videoDraft[1]
      var _show = React.useState(false)
      var show = _show[0], setShow = _show[1]
      var _busy = React.useState('')
      var busy = _busy[0], setBusy = _busy[1]
      var _notice = React.useState(null)
      var notice = _notice[0], setNotice = _notice[1]
      var _saved = React.useState(false)
      var savedFlash = _saved[0], setSavedFlash = _saved[1]
      var mounted = React.useRef(true)
      var flashTimer = React.useRef(null)

      React.useEffect(function () {
        mounted.current = true
        return function () {
          mounted.current = false
          if (flashTimer.current) clearTimeout(flashTimer.current)
        }
      }, [])

      var load = React.useCallback(function () {
        setState(function (prev) { return { phase: prev.phase === 'ready' ? 'ready' : 'loading', value: prev.value, error: '' } })
        return requestJson(DESCRIBE_PATH, { method: 'GET' }).then(function (r) {
          if (!mounted.current) return
          var body = r.data
          if (body && body.ok && body.value) {
            setState({ phase: 'ready', value: body.value, error: '' })
            setDraft(typeof body.value.apiKey === 'string' ? body.value.apiKey : '')
            setImageDraft(typeof body.value.imageDir === 'string' ? body.value.imageDir : '')
            setVideoDraft(typeof body.value.videoDir === 'string' ? body.value.videoDir : '')
          } else {
            setState({ phase: 'error', value: null, error: errorText(t, body && body.message ? body.message : t.loadFailed, body) })
          }
        }).catch(function (e) {
          if (!mounted.current) return
          setState({ phase: 'error', value: null, error: t.loadFailed + '：' + (e && e.message ? e.message : String(e)) })
        })
      }, [])

      React.useEffect(function () { load() }, [load])

      function flashSaved() {
        setSavedFlash(true)
        if (flashTimer.current) clearTimeout(flashTimer.current)
        flashTimer.current = setTimeout(function () { if (mounted.current) setSavedFlash(false) }, 1800)
      }

      function mutate(ops, okText, failText, kind) {
        var value = state.value
        if (!value) return Promise.resolve(false)
        setBusy(kind || 'mutate')
        setNotice(null)
        return requestJson(MUTATE_PATH, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ops: ops, expectedRevision: value.revision }),
        }).then(function (r) {
          if (!mounted.current) return false
          var body = r.data
          setBusy('')
          if (r.status === 200 && body && body.ok && body.value) {
            setState({ phase: 'ready', value: body.value, error: '' })
            setNotice({ tone: 'ok', text: okText })
            return body.value
          }
          if (r.status === 409 || (body && body.code === 'settings-conflict')) {
            setNotice({ tone: 'error', text: t.conflict })
            load()
            return false
          }
          setNotice({ tone: 'error', text: errorText(t, failText, body) })
          return false
        }).catch(function (e) {
          if (!mounted.current) return false
          setBusy('')
          setNotice({ tone: 'error', text: failText + '：' + (e && e.message ? e.message : String(e)) })
          return false
        })
      }

      function onToggle(e) {
        var checked = !!e.target.checked
        var value = state.value
        if (!value || busy) return
        mutate([{ op: 'set', path: ['disabled'], value: !checked }], checked ? t.switchSavedOn : t.switchSavedOff, t.switchFailed, 'switch')
      }

      function onSaveKey() {
        var value = state.value
        if (!value || busy) return
        var next = draft.trim()
        if (!next) {
          setNotice({ tone: 'error', text: t.keyRequired })
          return
        }
        mutate([{ op: 'set', path: ['apiKey'], value: next }], t.saved, t.saveFailed, 'key').then(function (ok) {
          if (ok && mounted.current) {
            setDraft(next)
            flashSaved()
          }
        })
      }

      function onSaveDirs() {
        var value = state.value
        if (!value || busy) return
        var nextImage = imageDraft.trim()
        var nextVideo = videoDraft.trim()
        mutate([
          { op: 'set', path: ['imageDir'], value: nextImage },
          { op: 'set', path: ['videoDir'], value: nextVideo },
        ], t.dirsSaved, t.dirsFailed, 'dirs').then(function (ok) {
          if (ok && mounted.current) {
            setImageDraft(nextImage)
            setVideoDraft(nextVideo)
          }
        })
      }

      function pickDir(setter) {
        if (busy) return
        var picker = getDirectoryPicker(props && props.ctx)
        if (!picker) {
          setNotice({ tone: 'error', text: t.pickFailed })
          return
        }
        var pending
        try {
          pending = picker.pickDirectory()
        } catch (e) {
          setNotice({ tone: 'error', text: t.pickFailed + '：' + (e && e.message ? e.message : String(e)) })
          return
        }
        setNotice(null)
        setBusy('pick')
        Promise.resolve(pending).then(function (selected) {
          if (!mounted.current) return
          setBusy('')
          if (typeof selected === 'string' && selected) {
            setter(selected)
          } else if (selected !== null) {
            setNotice({ tone: 'info', text: t.pickCancelled })
          }
        }).catch(function (e) {
          if (!mounted.current) return
          setBusy('')
          setNotice({ tone: 'error', text: t.pickFailed + '：' + (e && e.message ? e.message : String(e)) })
        })
      }

      if (state.phase === 'loading') {
        return h('div', { className: 'dsha-page' },
          h('div', { className: 'dsha-head' }, h('h3', { className: 'dsha-title' }, t.title), h('p', { className: 'dsha-sub' }, t.subtitle)),
          h('p', { className: 'dsha-hint' }, t.loading))
      }

      if (state.phase === 'error' || !state.value) {
        return h('div', { className: 'dsha-page' },
          h('div', { className: 'dsha-head' }, h('h3', { className: 'dsha-title' }, t.title), h('p', { className: 'dsha-sub' }, t.subtitle)),
          h('div', { className: 'dsha-card' },
            h('p', { className: 'dsha-notice dsha-notice--error' }, state.error || t.loadFailed),
            h('div', null, h('button', { type: 'button', className: 'dsha-btn', onClick: load }, t.retry))))
      }

      var value = state.value
      var enabled = value.disabled !== true
      var writable = value.writable !== false
      var dirty = draft.trim() !== (value.apiKey || '').trim()
      var dirsDirty = imageDraft.trim() !== (value.imageDir || '').trim() || videoDraft.trim() !== (value.videoDir || '').trim()
      var hasKey = typeof value.apiKey === 'string' && value.apiKey.length > 0
      var working = !!busy

      return h('div', { className: 'dsha-page' },
        h('div', { className: 'dsha-head' },
          h('h3', { className: 'dsha-title' }, t.title),
          h('p', { className: 'dsha-sub' }, t.subtitle)),
        h('div', { className: 'dsha-card' },
          h('div', { className: 'dsha-groupTitle' }, t.switchGroup),
          h('div', { className: 'dsha-row' },
            h('label', { className: 'dsha-switchWrap' },
              h('input', {
                type: 'checkbox', className: 'dsha-switch', role: 'switch',
                'aria-checked': enabled, 'aria-label': t.switchLabel,
                checked: enabled, disabled: !writable || working, onChange: onToggle,
              }),
              h('span', { className: 'dsha-switchLabel' }, t.switchLabel)),
            h('span', { className: 'dsha-pill ' + (enabled ? 'dsha-pill--on' : 'dsha-pill--off') }, enabled ? t.pillOn : t.pillOff)),
          h('p', { className: 'dsha-hint' }, enabled ? t.switchOnHint : t.switchOffHint)),
        h('div', { className: 'dsha-card' },
          h('div', { className: 'dsha-groupTitle' }, t.keyGroup),
          h('div', { className: 'dsha-keyForm' },
            h('label', { className: 'dsha-switchLabel', htmlFor: 'dsha-apiKey' }, t.keyLabel),
            h('div', { className: 'dsha-keyRow' },
              h('input', {
                id: 'dsha-apiKey', className: 'dsha-input', type: show ? 'text' : 'password',
                autoComplete: 'off', spellCheck: false,
                'aria-label': t.keyLabel, placeholder: t.keyPlaceholder,
                value: draft, disabled: !writable || working,
                onChange: function (e) { setDraft(e.target.value); if (notice && notice.tone === 'error') setNotice(null) },
                onKeyDown: function (e) { if (e.key === 'Enter' && dirty && !working) onSaveKey() },
              }),
              h('button', {
                type: 'button', className: 'dsha-btn dsha-btn--quiet',
                'aria-pressed': show, disabled: working,
                onClick: function () { setShow(!show) },
              }, show ? t.hide : t.show),
              h('button', {
                type: 'button', className: 'dsha-btn', disabled: !writable || working || !dirty,
                onClick: onSaveKey,
              }, busy === 'key' ? t.saving : t.save),
              h('button', {
                type: 'button', className: 'dsha-btn dsha-btn--quiet', disabled: working || !dirty,
                onClick: function () { setDraft(value.apiKey || ''); setNotice(null) },
              }, t.reset)),
            h('p', { className: 'dsha-hint' }, hasKey ? t.configured : t.notConfigured)),
        ),
        h('div', { className: 'dsha-card' },
          h('div', { className: 'dsha-groupTitle' }, t.outputGroup),
          h('p', { className: 'dsha-hint' }, t.outputHint),
          h('div', { className: 'dsha-keyForm' },
            h('label', { className: 'dsha-switchLabel', htmlFor: 'dsha-imageDir' }, t.imageDirLabel),
            h('div', { className: 'dsha-dirRow' },
              h('span', {
                id: 'dsha-imageDir',
                className: 'dsha-dirValue' + (imageDraft ? ' dsha-dirValue--set' : ''),
                title: imageDraft || t.imageDirPlaceholder,
                role: 'textbox', 'aria-readonly': 'true', 'aria-label': t.imageDirLabel,
              }, imageDraft || t.imageDirPlaceholder),
              h('button', {
                type: 'button', className: 'dsha-btn dsha-btn--quiet',
                disabled: !writable || working,
                onClick: function () { pickDir(setImageDraft) },
              }, busy === 'pick' ? t.pickBusy : t.chooseDir),
              h('button', {
                type: 'button', className: 'dsha-btn dsha-btn--quiet',
                disabled: !writable || working || !imageDraft,
                onClick: function () { setImageDraft(''); setNotice(null) },
              }, t.clearDir))),
          h('div', { className: 'dsha-keyForm' },
            h('label', { className: 'dsha-switchLabel', htmlFor: 'dsha-videoDir' }, t.videoDirLabel),
            h('div', { className: 'dsha-dirRow' },
              h('span', {
                id: 'dsha-videoDir',
                className: 'dsha-dirValue' + (videoDraft ? ' dsha-dirValue--set' : ''),
                title: videoDraft || t.videoDirPlaceholder,
                role: 'textbox', 'aria-readonly': 'true', 'aria-label': t.videoDirLabel,
              }, videoDraft || t.videoDirPlaceholder),
              h('button', {
                type: 'button', className: 'dsha-btn dsha-btn--quiet',
                disabled: !writable || working,
                onClick: function () { pickDir(setVideoDraft) },
              }, busy === 'pick' ? t.pickBusy : t.chooseDir),
              h('button', {
                type: 'button', className: 'dsha-btn dsha-btn--quiet',
                disabled: !writable || working || !videoDraft,
                onClick: function () { setVideoDraft(''); setNotice(null) },
              }, t.clearDir))),
          h('div', { className: 'dsha-keyRow' },
            h('button', {
              type: 'button', className: 'dsha-btn', disabled: !writable || working || !dirsDirty,
              onClick: onSaveDirs,
            }, busy === 'dirs' ? t.saving : t.saveDirs),
            h('button', {
              type: 'button', className: 'dsha-btn dsha-btn--quiet', disabled: working || !dirsDirty,
              onClick: function () {
                setImageDraft(typeof value.imageDir === 'string' ? value.imageDir : '')
                setVideoDraft(typeof value.videoDir === 'string' ? value.videoDir : '')
                setNotice(null)
              },
            }, t.reset))),
        notice || savedFlash ? h('p', {
          className: 'dsha-notice ' + (notice ? (notice.tone === 'ok' ? 'dsha-notice--ok' : notice.tone === 'error' ? 'dsha-notice--error' : 'dsha-notice--info') : 'dsha-notice--ok'),
          role: notice && notice.tone === 'error' ? 'alert' : 'status',
        }, notice ? notice.text : t.saved) : null,
        h('div', { className: 'dsha-row' },
          h('p', { className: 'dsha-foot' }, writable ? t.footer : t.readOnly),
          h('button', { type: 'button', className: 'dsha-btn dsha-btn--quiet', disabled: working, onClick: function () { setNotice(null); load() } }, t.refresh)))
    }

    function registerSettings(ctx) {
      try {
        return ctx.slots.inject(SETTINGS_SLOT, function () {
          return ctx.slots.register({
            name: SETTINGS_SLOT,
            id: SETTINGS_ENTRY_ID,
            order: SETTINGS_ORDER,
            label: function () { return copy(ctx).nav },
          }, function SettingsSection() {
            return h(SettingsPage, { ctx: ctx })
          })
        })
      } catch (error) {
        try { console.error('[dsh-agens] settings section registration failed:', error) } catch (e) {}
        return undefined
      }
    }

    function registerIcon(ctx) {
      try {
        return ctx.slots.inject(SETTINGS_ICON_SLOT, function () {
          return ctx.slots.register({
            name: SETTINGS_ICON_SLOT,
            id: SETTINGS_ENTRY_ID,
            order: SETTINGS_ORDER,
            label: function () { return copy(ctx).nav },
          }, SettingsNavIcon)
        })
      } catch (error) {
        try { console.error('[dsh-agens] settings icon registration failed:', error) } catch (e) {}
        return undefined
      }
    }

    var inject = ['slots', 'uiWorkspace', 'workspaces']

    function apply(ctx) {
      installStyles()
      registerSettings(ctx)
      registerIcon(ctx)
    }

    exports.apply = apply
    exports.inject = inject
    exports.name = 'dsh-agens'
    exports.__internals = { STRINGS: STRINGS, copy: copy }
    return module.exports
  },
})
