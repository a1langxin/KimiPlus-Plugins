const CORE_URL = 'http://127.0.0.1:48177/v1/session-title'
const CREDENTIAL = 'session-title-local'
const SETTINGS_EVENT = 'kimipp-session-title-settings'
const UPGRADE_HINT = '请双击「公共增强核心」文件夹中的「更新公共核心.vbs」，将公共增强核心升级到 1.12 及以上。'
const RECONNECT_HINT = '公共增强核心未连接或未配对：请双击「公共增强核心」下的「更新公共核心.vbs」升级；首次使用请在运行「启用公共核心.vbs」后的 10 分钟内打开本页完成配对，或先运行「停用公共核心.vbs」再运行「启用公共核心.vbs」。'

function mergePrefs(raw) {
  return {
    autoFirstTurn: typeof raw?.autoFirstTurn === 'boolean' ? raw.autoFirstTurn : true,
    model: typeof raw?.model === 'string' ? raw.model : '',
  }
}

const CRED_LOCK = Symbol.for('kimipp.session-title.credential-lock')

async function withCredentialLock(win, fn) {
  if (!win) return fn()
  const prev = win[CRED_LOCK] || Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  win[CRED_LOCK] = next.catch(() => {})
  return next
}

function createBridge(ctx, signal) {
  let initialized = false
  async function ensureCredential() {
    const win = typeof globalThis.window !== 'undefined' ? globalThis.window : null
    await withCredentialLock(win, async () => {
      const list = async () => (await ctx.core.request('credentials.list', {}))?.items?.find(x => x.name === CREDENTIAL)
      let current = await list()
      if (current?.usable) return
      if (current?.stored) throw Error('请先解锁 KimiCode+ 凭据库后再加载模型列表。')
      const value = Array.from(crypto.getRandomValues(new Uint8Array(32)), x => x.toString(16).padStart(2, '0')).join('')
      signal.throwIfAborted()
      await ctx.core.request('credentials.save', {name: CREDENTIAL, value})
      current = await list()
      if (!current?.usable) throw Error('凭据保存后仍不可用，请检查凭据库状态。')
    })
  }
  async function post(payload) {
    const res = await ctx.net.fetch(CORE_URL, {
      method: 'POST', credential: CREDENTIAL,
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload),
    }, {signal})
    let data = null
    try { data = JSON.parse(res.body) } catch {}
    return {status: res.status, data}
  }
  async function init() {
    await ensureCredential()
    const res = await post({action: 'initialize'})
    if (res.status === 401) throw Error(RECONNECT_HINT)
    if (res.status !== 200) throw Error(UPGRADE_HINT)
    const version = String(res.data?.value || '')
    const [major, minor] = version.split('.').map(Number)
    if (!(major > 1 || (major === 1 && minor >= 12))) throw Error('公共增强核心版本为 ' + (version || '未知') + '，需要 1.12 及以上。' + UPGRADE_HINT)
    initialized = true
  }
  return async action => {
    if (!initialized) await init()
    signal.throwIfAborted()
    let res = await post({action})
    if (res.status === 401) {
      initialized = false
      await init()
      res = await post({action})
      if (res.status === 401) { initialized = false; throw Error(RECONNECT_HINT) }
    }
    if (res.status !== 200 || res.data?.error) throw Error(res.data?.error || UPGRADE_HINT)
    return res.data?.value
  }
}

export async function renderSettings(ctx, element) {
  const targetWindow = window
  const doc = element.ownerDocument
  const host = doc.createElement('section')
  host.dataset.ekdpOwned = ''
  element.append(host)
  const root = host.attachShadow({mode: 'open'})
  root.innerHTML = `<style>
    :host{display:block;font:14px/1.6 var(--font-ui,system-ui,sans-serif);color:inherit}
    label.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 2px}
    select,button{font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:7px;padding:5px 8px;cursor:pointer}
    select{max-width:65%;min-width:180px}
    input{width:18px;height:18px}
    small,output{display:block;color:var(--color-text-secondary,inherit);margin:6px 0}
    button{margin:8px 8px 0 0}
    :focus-visible{outline:2px solid CanvasText;outline-offset:2px}
  </style>
  <strong>自定义模型标题</strong>
  <label class="row" for="auto-first">首回合结束自动起标题<input type="checkbox" role="switch" name="autoFirstTurn" id="auto-first"></label>
  <small>仍需保持原版设置里的「自动生成标题」开启；自动仅在每个新会话首回合跑一次。手动点击「✨」摘要起名不受此开关影响。</small>
  <label class="row" for="title-model">起标题模型<select name="model" id="title-model"><option value="">自动选择第一个可用模型</option></select></label>
  <div><button type="button" id="refresh">刷新模型列表</button></div>
  <output role="status" id="save-status"></output>
  <output role="status" id="models-status"></output>`
  const switchInput = root.querySelector('input[name="autoFirstTurn"]')
  const modelSelect = root.querySelector('select[name="model"]')
  const refreshButton = root.getElementById('refresh')
  const saveStatus = root.getElementById('save-status')
  const modelsStatus = root.getElementById('models-status')
  const events = new AbortController()
  let disposed = false
  let prefs = mergePrefs(null)

  try { prefs = mergePrefs(await ctx.storage.get('preferences')) } catch {
    saveStatus.value = '无法读取插件设置，当前显示默认状态。'
  }
  const paint = () => { switchInput.checked = prefs.autoFirstTurn }
  paint()

  async function save(patch, control, previous) {
    for (const field of [switchInput, modelSelect, refreshButton]) field.disabled = true
    try {
      const latest = mergePrefs(await ctx.storage.get('preferences'))
      const next = {...latest, ...patch}
      await ctx.storage.set('preferences', next)
      const saved = mergePrefs(await ctx.storage.get('preferences'))
      if (saved.autoFirstTurn !== next.autoFirstTurn || saved.model !== next.model) throw Error('保存结果核对不一致')
      prefs = saved
      targetWindow.dispatchEvent(new CustomEvent(SETTINGS_EVENT, {detail: saved}))
      saveStatus.value = '已保存，立即生效'
      paint()
      paintModels(currentModels)
      return true
    } catch (err) {
      if (control && previous !== undefined) {
        if (control === switchInput) control.checked = previous
        else control.value = previous
      }
      saveStatus.value = '保存失败：' + (err?.message || '请检查插件存储权限。')
      return false
    } finally {
      if (!disposed) for (const field of [switchInput, modelSelect, refreshButton]) field.disabled = false
    }
  }

  const onExternalSettings = event => {
    prefs = mergePrefs(event?.detail)
    paint()
    paintModels(currentModels)
  }
  targetWindow.addEventListener(SETTINGS_EVENT, onExternalSettings, {signal: events.signal})

  switchInput.addEventListener('change', () => {
    save({autoFirstTurn: switchInput.checked}, switchInput, prefs.autoFirstTurn)
  }, {signal: events.signal})
  modelSelect.addEventListener('change', () => {
    save({model: modelSelect.value}, modelSelect, prefs.model)
  }, {signal: events.signal})

  let currentModels = []
  function paintModels(models) {
    modelSelect.textContent = ''
    const add = (value, label) => {
      const option = doc.createElement('option')
      option.value = value
      option.textContent = label
      modelSelect.append(option)
    }
    add('', '自动选择第一个可用模型')
    const ids = new Set(models.map(m => m.id))
    for (const m of models) {
      const label = m.label || m.id
      add(m.id, label === m.id ? m.id : `${label}（${m.id}）`)
    }
    if (prefs.model && !ids.has(prefs.model)) add(prefs.model, `${prefs.model}（当前保存值，未在列表中）`)
    modelSelect.value = prefs.model
  }
  paintModels([])

  const send = createBridge(ctx, events.signal)
  async function loadModels() {
    refreshButton.disabled = true
    modelsStatus.value = '正在连接公共增强核心并加载模型…'
    try {
      const value = await send('models')
      if (disposed) return
      currentModels = Array.isArray(value?.models) ? value.models : []
      paintModels(currentModels)
      modelsStatus.value = currentModels.length
        ? `已加载 ${currentModels.length} 个可用自定义模型。`
        : '未在 config.toml 找到可用的自定义模型（需 openai 或 openai_responses 类型且有 API Key）'
    } catch (err) {
      if (disposed || events.signal.aborted) return
      const msg = err?.message || ''
      modelsStatus.value = /请双击|公共增强核心/.test(msg) ? msg : `${msg || '公共增强核心连接失败。'}\n${UPGRADE_HINT}`
    } finally {
      if (!disposed) refreshButton.disabled = false
    }
  }
  refreshButton.addEventListener('click', loadModels, {signal: events.signal})
  loadModels()

  return () => {
    disposed = true
    targetWindow.removeEventListener?.(SETTINGS_EVENT, onExternalSettings)
    events.abort()
    host.remove()
  }
}
