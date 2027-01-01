const CORE_URL = 'http://127.0.0.1:48177/v1/session-title'
const CREDENTIAL = 'session-title-local'
const CRED_LOCK = Symbol.for('kimipp.session-title.credential-lock')
export const DEFAULT_TIMEOUT_SEC = 20
export const MIN_TIMEOUT_SEC = 5
export const MAX_TIMEOUT_SEC = 30
export const UPGRADE_HINT = '请双击「公共增强核心」文件夹中的「更新公共核心.vbs」，将公共增强核心升级到 1.12 及以上。'
export const DEFAULT_RECONNECT_HINT = '公共增强核心未配对。请双击「公共增强核心」中的「更新公共核心.vbs」，10 分钟内回到插件重试。需要登录自启时再运行「启用公共核心.vbs」。'
export const HOST_HINT = '无法核实本机 KimiCode+。请核对套件中的上游程序与版本锁，按需运行「同步上游.cmd --locked」，再用「启动上游.cmd」接入并运行「更新公共核心.vbs」。'
const coded = (msg, code) => Object.assign(new Error(msg), {code})
const rejectedHost = res => res.status === 403 && res.data?.code === 'HOST'

export function mergePrefs(raw) {
  const n = Number(raw?.timeoutSec)
  return {
    autoFirstTurn: typeof raw?.autoFirstTurn === 'boolean' ? raw.autoFirstTurn : true,
    model: typeof raw?.model === 'string' ? raw.model : '',
    fallbackModels: Array.isArray(raw?.fallbackModels)
      ? [raw.fallbackModels[0], raw.fallbackModels[1]].map(x => typeof x === 'string' ? x : '') : ['', ''],
    timeoutSec: Number.isInteger(n) && n >= MIN_TIMEOUT_SEC && n <= MAX_TIMEOUT_SEC ? n : DEFAULT_TIMEOUT_SEC,
  }
}

function withCredentialLock(win, fn) {
  if (!win) return fn()
  const prev = win[CRED_LOCK] || Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  win[CRED_LOCK] = next.catch(() => {})
  return next
}

export function createCoreBridge(ctx, win, {reconnectHint = DEFAULT_RECONNECT_HINT, lockedHint = '请先解锁 KimiCode+ 凭据库后再使用自定义模型标题。'} = {}) {
  let initialized = false, initPromise = null
  async function post(payload, signal) {
    signal?.throwIfAborted?.()
    const res = await ctx.net.fetch(CORE_URL, {method: 'POST', credential: CREDENTIAL,
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)}, {signal})
    let data = null
    try { data = JSON.parse(res.body) } catch {}
    return {status: res.status, data}
  }
  async function runInitialize(signal) {
    await withCredentialLock(win, async () => {
      signal?.throwIfAborted?.()
      const list = async () => (await ctx.core.request('credentials.list', {}))?.items?.find(x => x.name === CREDENTIAL)
      let current = await list()
      if (current?.usable) return
      if (current?.stored) throw Error(lockedHint)
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32))
      const value = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
      signal?.throwIfAborted?.()
      await ctx.core.request('credentials.save', {name: CREDENTIAL, value})
      current = await list()
      if (!current?.usable) throw Error('凭据保存后仍不可用，请检查凭据库状态与凭据权限。')
    })
    const res = await post({action: 'initialize'}, signal)
    if (res.status === 401) throw coded(reconnectHint, 'CONNECT')
    if (rejectedHost(res)) throw coded(HOST_HINT, 'HOST')
    if (res.status !== 200) throw coded(UPGRADE_HINT, 'UPGRADE')
    const version = String(res.data?.value || ''), [major, minor] = version.split('.').map(Number)
    if (!(major > 1 || (major === 1 && minor >= 12))) throw Error('公共增强核心版本过低（当前 ' + (version || '未知') + '）。' + UPGRADE_HINT)
    initialized = true
  }
  const ensureChannel = signal => initialized ? Promise.resolve() : (initPromise ??= runInitialize(signal).finally(() => { initPromise = null }))
  return {
    async send(action, params = {}, signal) {
      await ensureChannel(signal)
      signal?.throwIfAborted?.()
      let res = await post({action, ...params}, signal)
      if (res.status === 401) {
        initialized = false; await ensureChannel(signal)
        res = await post({action, ...params}, signal)
        if (res.status === 401) { initialized = false; throw coded(reconnectHint, 'CONNECT') }
      }
      if (rejectedHost(res)) throw coded(HOST_HINT, 'HOST')
      if (res.status !== 200 || res.data?.error) throw Error(res.data?.error || UPGRADE_HINT)
      return res.data?.value
    },
  }
}
