const CORE_URL = 'http://127.0.0.1:48177/v1/session-title'
const CREDENTIAL = 'session-title-local'
const SETTINGS_EVENT = 'kimipp-session-title-settings'
const UPGRADE_HINT = '请双击「公共增强核心」文件夹中的「更新公共核心.vbs」，将公共增强核心升级到 1.12 及以上。'
const RECONNECT_HINT = '公共增强核心未连接或未配对：请双击「公共增强核心」下的「更新公共核心.vbs」升级；首次使用请在运行「启用公共核心.vbs」后的 10 分钟内打开本页完成配对，或先运行「停用公共核心.vbs」再运行「启用公共核心.vbs」。'

function mergePrefs(raw) {
  const n = Number(raw?.timeoutSec)
  return {
    autoFirstTurn: typeof raw?.autoFirstTurn === 'boolean' ? raw.autoFirstTurn : true,
    model: typeof raw?.model === 'string' ? raw.model : '',
    fallbackModels: Array.isArray(raw?.fallbackModels)
      ? [raw.fallbackModels[0], raw.fallbackModels[1]].map(x => typeof x === 'string' ? x : '') : ['', ''],
    timeoutSec: Number.isInteger(n) && n >= 5 && n <= 120 ? n : 20,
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
    label.row,.row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 2px}
    select,button,.num{font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:7px;padding:5px 8px}
    select{max-width:65%;min-width:180px;cursor:pointer}
    button{cursor:pointer}
    .num{width:84px;text-align:center}
    input[type="checkbox"]{width:18px;height:18px}
    small,output{display:block;color:var(--color-text-secondary,inherit);margin:6px 0}
    button{margin:8px 8px 0 0}
    .help{position:relative;display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;margin-left:6px;border-radius:50%;border:1px solid color-mix(in srgb,currentColor 40%,transparent);font-size:12px;cursor:help;vertical-align:middle}
    .help .tip{position:absolute;bottom:calc(100% + 8px);left:0;transform:none;width:280px;padding:9px 11px;border-radius:8px;background:#2d3138;color:#ffffff;border:1px solid rgba(255,255,255,0.14);box-shadow:0 6px 20px rgba(0,0,0,0.25);font-size:12px;line-height:1.55;font-weight:400;visibility:hidden;opacity:0;transition:opacity .12s;pointer-events:none;z-index:1000}
    .help:hover .tip,.help:focus .tip{visibility:visible;opacity:1}
    :focus-visible{outline:2px solid CanvasText;outline-offset:2px}
  </style>
  <strong>自定义模型标题</strong>
  <label class="row" for="auto-first">首回合结束自动起标题<input type="checkbox" role="switch" name="autoFirstTurn" id="auto-first"></label>
  <small>仍需保持原版设置里的「自动生成标题」开启；自动仅在每个新会话首回合跑一次。手动点击「✨」摘要起名不受此开关影响。</small>
  <label class="row" for="title-model">起标题模型<select name="model" id="title-model"><option value="">自动选择第一个可用模型</option></select></label>
  <label class="row" for="fallback-model-1">备选模型 1<select name="fallbackModel1" id="fallback-model-1"></select></label>
  <label class="row" for="fallback-model-2">备选模型 2<select name="fallbackModel2" id="fallback-model-2"></select></label>
  <small>按「起标题模型 → 备选 1 → 备选 2」顺序接力，留空的自动跳过；全部失败才回退原版起名，并在左侧会话上方弹出红色提醒（约 2 秒消失）。</small>
  <div class="row"><span>单个模型超时切换（秒）<span class="help" tabindex="0" aria-label="超时切换说明">?<span class="tip" role="tooltip">模型明确报错（连不上、接口报错、返回空标题）时会立即切换下一个，不用等满时间。秒数只是防止模型一直卡住不动的兜底：默认 20 秒，8 秒切换更快、12 秒适中、15 秒更宽容，慢模型可调到 60 秒（可填 5–120 秒）。</span></span></span><input type="number" class="num" name="timeoutSec" min="5" max="120" step="1"></div>
  <div><button type="button" id="refresh">刷新模型列表</button></div>
  <output role="status" id="save-status"></output>
  <output role="status" id="models-status"></output>`
  const switchInput = root.querySelector('input[name="autoFirstTurn"]')
  const modelSelect = root.querySelector('select[name="model"]')
  const fallbackSelects = [root.querySelector('select[name="fallbackModel1"]'), root.querySelector('select[name="fallbackModel2"]')]
  const timeoutInput = root.querySelector('input[name="timeoutSec"]')
  const refreshButton = root.getElementById('refresh')
  const saveStatus = root.getElementById('save-status')
  const modelsStatus = root.getElementById('models-status')
  const allControls = [switchInput, modelSelect, ...fallbackSelects, timeoutInput, refreshButton]
  const events = new AbortController()
  let disposed = false
  let prefs = mergePrefs(null)
  let currentModels = []

  try { prefs = mergePrefs(await ctx.storage.get('preferences')) } catch {
    saveStatus.value = '无法读取插件设置，当前显示默认状态。'
  }
  const paint = () => {
    switchInput.checked = prefs.autoFirstTurn
    timeoutInput.value = String(prefs.timeoutSec)
    paintModels(currentModels)
  }
  paint()

  async function save(patch, control, previous) {
    for (const field of allControls) if (field) field.disabled = true
    try {
      const raw = await ctx.storage.get('preferences')
      const latest = raw && typeof raw === 'object' ? raw : {}
      const next = {...latest, ...patch}
      await ctx.storage.set('preferences', next)
      const saved = await ctx.storage.get('preferences')
      if (!saved || Object.keys(patch).some(key => JSON.stringify(saved[key]) !== JSON.stringify(next[key]))) throw Error('保存结果核对不一致')
      prefs = mergePrefs(saved)
      targetWindow.dispatchEvent(new CustomEvent(SETTINGS_EVENT, {detail: saved}))
      saveStatus.value = '已保存，立即生效'
      paint()
      return true
    } catch (err) {
      if (control && previous !== undefined) {
        if (control === switchInput) control.checked = previous
        else control.value = control === timeoutInput ? String(previous) : previous
      }
      saveStatus.value = '保存失败：' + (err?.message || '请检查插件存储权限。')
      return false
    } finally {
      if (!disposed) for (const field of allControls) if (field) field.disabled = false
    }
  }

  const onExternalSettings = event => {
    prefs = mergePrefs(event?.detail)
    paint()
  }
  targetWindow.addEventListener(SETTINGS_EVENT, onExternalSettings, {signal: events.signal})

  switchInput.addEventListener('change', () => {
    save({autoFirstTurn: switchInput.checked}, switchInput, prefs.autoFirstTurn)
  }, {signal: events.signal})
  modelSelect.addEventListener('change', () => {
    save({model: modelSelect.value}, modelSelect, prefs.model)
  }, {signal: events.signal})
  fallbackSelects.forEach((sel, idx) => sel?.addEventListener('change', () => {
    const next = [...prefs.fallbackModels]
    next[idx] = sel.value
    save({fallbackModels: next}, sel, prefs.fallbackModels[idx])
  }, {signal: events.signal}))
  timeoutInput.addEventListener('change', () => {
    const n = Number(timeoutInput.value)
    if (!Number.isInteger(n) || n < 5 || n > 120) {
      timeoutInput.value = String(prefs.timeoutSec)
      saveStatus.value = '超时时间需为 5–120 的整数秒，已恢复原值。'
      return
    }
    if (n !== prefs.timeoutSec) save({timeoutSec: n}, timeoutInput, prefs.timeoutSec)
  }, {signal: events.signal})

  function fillOptions(select, items, emptyLabel, current) {
    if (!select) return
    select.textContent = ''
    const add = (value, label) => {
      const option = doc.createElement('option')
      option.value = value
      option.textContent = label
      select.append(option)
    }
    add('', emptyLabel)
    const ids = new Set(items.map(m => m.id))
    for (const m of items) {
      const label = m.label || m.id
      add(m.id, label === m.id ? m.id : `${label}（${m.id}）`)
    }
    if (current && !ids.has(current)) add(current, `${current}（当前保存值，未在列表中）`)
    select.value = current
  }

  function paintModels(models) {
    fillOptions(modelSelect, models, '自动选择第一个可用模型', prefs.model)
    fallbackSelects.forEach((sel, idx) => fillOptions(sel, models, '不启用（留空）', prefs.fallbackModels[idx] || ''))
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
