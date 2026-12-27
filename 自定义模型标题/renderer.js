const CORE_URL = 'http://127.0.0.1:48177/v1/session-title'
const CREDENTIAL = 'session-title-local'
const SETTINGS_EVENT = 'kimipp-session-title-settings'
const COOLDOWN_MS = 60000
const TASK_TIMEOUT_MS = 23000
const MAX_CACHE = 200
const MAX_MANUAL = 500
const MAX_PAGES = 20
const CRED_LOCK = Symbol.for('kimipp.session-title.credential-lock')
const UPGRADE_HINT = '请双击「公共增强核心」文件夹中的「更新公共核心.vbs」，将公共增强核心升级到 1.12 及以上。'
const RECONNECT_HINT = '请先运行「公共增强核心」中的「停用公共核心.vbs」和「启用公共核心.vbs」，确认启用后 10 分钟内完成首次配对。'

function matchLocalSession(url, tailPattern) {
  const m = url.pathname.match(tailPattern)
  if (!m || m.index === undefined) return null
  if (m.index !== url.pathname.lastIndexOf('/api/v1/')) return null
  if (url.pathname.includes('/proxy/')) return null
  return m[1]
}

export function matchTitleRequest(input, init, baseHref = 'http://127.0.0.1/') {
  const method = String(init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase()
  const rawUrl = typeof input === 'string' ? input : input?.url
  if (typeof rawUrl !== 'string' || !rawUrl || method !== 'POST') return null
  let url
  try { url = new URL(rawUrl, baseHref) } catch { return null }
  const rawId = matchLocalSession(url, /\/api\/v1\/sessions\/([^/]+)\/title\/generate\/?$/)
  if (!rawId) return null
  let sessionId = rawId
  try { sessionId = decodeURIComponent(rawId) } catch {}
  return {url, sessionId}
}

export function matchProfileRequest(input, init, baseHref = 'http://127.0.0.1/') {
  const method = String(init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase()
  const rawUrl = typeof input === 'string' ? input : input?.url
  if (typeof rawUrl !== 'string' || !rawUrl || method !== 'POST') return null
  let url
  try { url = new URL(rawUrl, baseHref) } catch { return null }
  const rawId = matchLocalSession(url, /\/api\/v1\/sessions\/([^/]+)\/profile\/?$/)
  if (!rawId) return null
  let sessionId = rawId
  try { sessionId = decodeURIComponent(rawId) } catch {}
  return {url, sessionId}
}

export function mergePrefs(raw) {
  return {
    autoFirstTurn: typeof raw?.autoFirstTurn === 'boolean' ? raw.autoFirstTurn : true,
    model: typeof raw?.model === 'string' ? raw.model : '',
  }
}

export function cleanTitle(value) {
  if (typeof value !== 'string') return ''
  return value.trim().split(/\r?\n/)[0].trim()
    .replace(/^["'“「『《]+|["'”」』》。]+$/g, '').trim().slice(0, 80)
}

function firstAssistantIndex(messages, ui) {
  const userTurn = messages[ui]?.turnId
  return messages.findIndex((m, i) => {
    if (i <= ui || m.role !== 'assistant') return false
    if (typeof userTurn === 'string' && userTurn && typeof m.turnId === 'string' && m.turnId) return m.turnId === userTurn
    return true
  })
}

export function buildFirstTurn(messages) {
  const ui = messages.findIndex(m => m.role === 'user')
  if (ui < 0) return ''
  const parts = ['用户：' + messages[ui].text.trim().slice(0, 400)]
  const ai = firstAssistantIndex(messages, ui)
  if (ai >= 0) parts.push('助手：' + messages[ai].text.trim().slice(0, 300))
  return parts.join('\n\n')
}

export function buildDigest(messages) {
  const ui = messages.findIndex(m => m.role === 'user')
  if (ui < 0) return ''
  const used = new Set([ui])
  const head = ['用户：' + messages[ui].text.trim().slice(0, 600)]
  const ai = firstAssistantIndex(messages, ui)
  if (ai >= 0) {
    used.add(ai)
    head.push('助手：' + messages[ai].text.trim().slice(0, 300))
  }
  const headText = head.join('\n\n')
  let budget = 3000 - headText.length - 2
  const tail = []
  for (let i = messages.length - 1; i > ui && budget > 10; i--) {
    if (used.has(i)) continue
    const label = messages[i].role === 'user' ? '用户：' : '助手：'
    let text = messages[i].text.trim().slice(0, 600)
    if (label.length + text.length > budget) text = text.slice(0, Math.max(0, budget - label.length))
    if (!text) break
    tail.unshift(label + text)
    budget -= label.length + text.length + 2
  }
  return (headText + (tail.length ? '\n\n' + tail.join('\n\n') : '')).slice(0, 3200)
}

export function buildTitleSummary(messages, source) {
  return source === 'digest' ? buildDigest(messages) : buildFirstTurn(messages)
}

function makeTitleResponse(title) {
  return new Response(JSON.stringify({
    code: 0, msg: 'success', data: {title},
    request_id: globalThis.crypto?.randomUUID?.() || String(Date.now()),
  }), {status: 200, headers: {'Content-Type': 'application/json'}})
}

function abortError(reason) {
  return reason || new DOMException('The operation was aborted.', 'AbortError')
}

function buildProfileHeaders(input, init) {
  const merged = init?.headers !== undefined
    ? new Headers(init.headers)
    : new Headers(input && typeof input === 'object' && input.headers ? input.headers : undefined)
  const headers = new Headers({'Content-Type': 'application/json'})
  merged.forEach((value, key) => {
    const k = key.toLowerCase()
    if (k === 'authorization' || (k.startsWith('x-') && !k.startsWith('x-forwarded-'))) headers.set(k, value)
  })
  if (!headers.has('x-request-id')) headers.set('x-request-id', globalThis.crypto?.randomUUID?.() || String(Date.now()))
  return headers
}

function parseJsonText(text) {
  if (typeof text !== 'string' || !text.trim()) return {}
  try { return JSON.parse(text) || {} } catch { return {} }
}

export async function readRequestBody(input, init) {
  const body = init?.body
  if (body !== undefined && body !== null) {
    if (typeof body === 'string') return parseJsonText(body)
    if (typeof body.text === 'function') {
      try { return parseJsonText(await body.text()) } catch { return {} }
    }
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) {
      return parseJsonText(new TextDecoder().decode(body))
    }
    return parseJsonText(String(body))
  }
  if (input && typeof input.clone === 'function') {
    try { return parseJsonText(await input.clone().text()) } catch { return {} }
  }
  return {}
}

async function withCredentialLock(win, fn) {
  if (!win) return fn()
  const prev = win[CRED_LOCK] || Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  win[CRED_LOCK] = next.catch(() => {})
  return next
}

async function ensureUsableCredential(ctx, win, signal) {
  return withCredentialLock(win, async () => {
    const list = async () => (await ctx.core.request('credentials.list', {}))?.items?.find(x => x.name === CREDENTIAL)
    let current = await list()
    if (current?.usable) return
    if (current?.stored) throw Error('请先解锁 KimiCode+ 凭据库后再使用自定义模型标题。')
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32))
    const value = Array.from(bytes, x => x.toString(16).padStart(2, '0')).join('')
    signal?.throwIfAborted?.()
    await ctx.core.request('credentials.save', {name: CREDENTIAL, value})
    current = await list()
    if (!current?.usable) throw Error('凭据保存后仍不可用，请检查凭据库状态与凭据权限。')
  })
}

function createCoreBridge(ctx, win) {
  let initialized = false, initPromise = null
  async function post(payload, signal) {
    const res = await ctx.net.fetch(CORE_URL, {
      method: 'POST', credential: CREDENTIAL,
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload),
    }, {signal})
    let data = null
    try { data = JSON.parse(res.body) } catch {}
    return {status: res.status, data}
  }
  async function runInitialize(signal) {
    await ensureUsableCredential(ctx, win, signal)
    const res = await post({action: 'initialize'}, signal)
    if (res.status === 401) throw Error(RECONNECT_HINT)
    if (res.status !== 200) throw Error(UPGRADE_HINT)
    const version = String(res.data?.value || '')
    const [major, minor] = version.split('.').map(Number)
    if (!(major > 1 || (major === 1 && minor >= 12))) throw Error('公共增强核心版本过低（当前 ' + (version || '未知') + '）。' + UPGRADE_HINT)
    initialized = true
  }
  function ensureChannel(signal) {
    if (initialized) return Promise.resolve()
    initPromise ??= runInitialize(signal).finally(() => { initPromise = null })
    return initPromise
  }
  async function send(action, params = {}, signal) {
    await ensureChannel(signal)
    signal?.throwIfAborted?.()
    let res = await post({action, ...params}, signal)
    if (res.status === 401) {
      initialized = false
      await ensureChannel(signal)
      res = await post({action, ...params}, signal)
      if (res.status === 401) { initialized = false; throw Error(RECONNECT_HINT) }
    }
    if (res.status !== 200) throw Error(res.data?.error || UPGRADE_HINT)
    if (res.data?.error) throw Error(String(res.data.error))
    return res.data?.value
  }
  return {send}
}

async function collectHistory(ctx, sessionId, signal) {
  const pages = [], seenCursors = new Set()
  let beforeOrdinal
  for (let i = 0; i < MAX_PAGES; i++) {
    const params = {id: sessionId, pageSize: 100}
    if (beforeOrdinal !== undefined) params.beforeOrdinal = beforeOrdinal
    const res = await ctx.core.request('sessions.history', params, {signal})
    const page = Array.isArray(res?.messages) ? res : (res?.value || {})
    pages.unshift(Array.isArray(page.messages) ? page.messages : [])
    if (!page.hasMore) {
      return pages.flat().filter(m => (m?.role === 'user' || m?.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    }
    const next = page.nextBefore
    if (next === undefined || next === null || next === beforeOrdinal || seenCursors.has(next)) {
      return pages.flat().filter(m => (m?.role === 'user' || m?.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
    }
    seenCursors.add(next)
    beforeOrdinal = next
  }
  return null
}

function waitForCaller(taskPromise, callerSignal, disposeSignal) {
  if (callerSignal?.aborted) return Promise.reject(abortError(callerSignal.reason))
  if (disposeSignal?.aborted) return Promise.reject(abortError())
  return new Promise((resolve, reject) => {
    const onCaller = () => { cleanup(); reject(abortError(callerSignal?.reason)) }
    const onDispose = () => { cleanup(); reject(abortError()) }
    const cleanup = () => {
      callerSignal?.removeEventListener?.('abort', onCaller)
      disposeSignal?.removeEventListener?.('abort', onDispose)
    }
    callerSignal?.addEventListener?.('abort', onCaller, {once: true})
    disposeSignal?.addEventListener?.('abort', onDispose, {once: true})
    taskPromise.then(value => { cleanup(); resolve(value) }, err => { cleanup(); reject(err) })
  })
}

export async function activate(ctx) {
  const targetWindow = globalThis.window
  const originalFetchRef = targetWindow.fetch
  const origFetch = originalFetchRef.bind(targetWindow)
  const bridge = createCoreBridge(ctx, targetWindow)
  const disposeController = new AbortController()
  const cache = new Map(), cooldowns = new Map(), inflight = new Map(), timers = new Set()
  const manualRenamed = new Set(), renameRevisions = new Map()
  let disposed = false
  let prefs
  try { prefs = mergePrefs(await ctx.storage.get('preferences')) } catch { prefs = mergePrefs(null) }

  const onSettings = event => { prefs = mergePrefs(event?.detail) }
  targetWindow.addEventListener(SETTINGS_EVENT, onSettings)
  const revisionOf = id => renameRevisions.get(id) || 0

  async function ensureModel(signal) {
    if (prefs.model) return prefs.model
    const value = await bridge.send('models', {}, signal)
    const first = Array.isArray(value?.models) ? value.models[0] : null
    return first?.id || ''
  }

  async function generateTitle(sessionId, source, force, startRevision, url, headers, taskController) {
    const isStale = () => taskController.signal.aborted || revisionOf(sessionId) !== startRevision
    const model = await ensureModel(taskController.signal)
    if (!model) return null
    const messages = await collectHistory(ctx, sessionId, taskController.signal)
    if (!messages || isStale()) return null
    const text = buildTitleSummary(messages, source)
    if (!text) return null
    const value = await bridge.send('generate', {model, text}, taskController.signal)
    if (isStale()) return null
    const title = cleanTitle(value?.title)
    if (!title) throw Error('模型返回的标题为空')
    if (taskController.signal.aborted || (source === 'first_turn' && !force && manualRenamed.has(sessionId))) return null
    const profileUrl = new URL('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/profile', url).href
    const res = await origFetch(profileUrl, {
      method: 'POST', headers, body: JSON.stringify({title}), signal: taskController.signal,
    })
    if (!res.ok) throw Error('写回标题失败（HTTP ' + res.status + '）')
    let json = null
    try { json = await res.json() } catch {}
    if (!json || ('code' in json && json.code !== 0)) throw Error('写回标题接口未确认成功')
    if (isStale()) return null
    cache.set(sessionId + ':' + source, title)
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value)
    return title
  }

  function runFlow(sessionId, source, force, url, input, init) {
    const taskController = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => { timedOut = true; taskController.abort() }, TASK_TIMEOUT_MS)
    timers.add(timer)
    const abortFromDispose = () => taskController.abort()
    disposeController.signal.addEventListener('abort', abortFromDispose, {once: true})
    const startRevision = revisionOf(sessionId)
    const headers = buildProfileHeaders(input, init)
    return generateTitle(sessionId, source, force, startRevision, url, headers, taskController)
      .catch(err => {
        if (disposed || disposeController.signal.aborted) return null
        cooldowns.set(sessionId, Date.now() + COOLDOWN_MS)
        console.warn('[session-title]', timedOut ? '标题生成超时，已回退原版' : (err?.message || String(err)))
        return null
      })
      .finally(() => {
        clearTimeout(timer)
        timers.delete(timer)
        disposeController.signal.removeEventListener('abort', abortFromDispose)
      })
  }

  const patchedFetch = async function (input, init) {
    const callerSignal = init?.signal || (input && typeof input === 'object' ? input.signal : undefined)
    if (callerSignal?.aborted) return origFetch(input, init)
    const baseHref = targetWindow.location?.href || 'http://127.0.0.1/'
    const profileHit = matchProfileRequest(input, init, baseHref)
    if (profileHit) {
      const noteManual = body => {
        if (typeof body?.title !== 'string' || !body.title.trim()) return
        manualRenamed.add(profileHit.sessionId)
        renameRevisions.set(profileHit.sessionId, revisionOf(profileHit.sessionId) + 1)
        while (manualRenamed.size > MAX_MANUAL) {
          const oldest = manualRenamed.values().next().value
          manualRenamed.delete(oldest)
          renameRevisions.delete(oldest)
        }
        for (const key of [...cache.keys()]) {
          if (key.startsWith(profileHit.sessionId + ':')) cache.delete(key)
        }
        cooldowns.delete(profileHit.sessionId)
      }
      if (typeof init?.body === 'string') {
        let parsed = null
        try { parsed = JSON.parse(init.body) } catch {}
        noteManual(parsed)
      } else {
        readRequestBody(input, init).then(noteManual, () => {})
      }
      return origFetch(input, init)
    }
    const matched = matchTitleRequest(input, init, baseHref)
    if (!matched) return origFetch(input, init)
    const body = await readRequestBody(input, init)
    const source = body?.source || 'first_turn'
    if (source !== 'first_turn' && source !== 'digest') return origFetch(input, init)
    if (source === 'first_turn' && prefs.autoFirstTurn === false) return origFetch(input, init)
    if (source === 'first_turn' && !body.force && manualRenamed.has(matched.sessionId)) {
      return origFetch(input, init)
    }
    const cacheKey = matched.sessionId + ':' + source
    if (cache.has(cacheKey)) {
      const title = cache.get(cacheKey)
      cache.delete(cacheKey); cache.set(cacheKey, title)
      return makeTitleResponse(title)
    }
    if (cooldowns.get(matched.sessionId) > Date.now()) return origFetch(input, init)
    let pending = inflight.get(cacheKey)
    if (!pending) {
      pending = runFlow(matched.sessionId, source, !!body.force, matched.url, input, init).finally(() => inflight.delete(cacheKey))
      inflight.set(cacheKey, pending)
    }
    let title
    try {
      title = await waitForCaller(pending, callerSignal, disposeController.signal)
    } catch (err) {
      if (callerSignal?.aborted) throw err
      return origFetch(input, init)
    }
    if (typeof title === 'string' && title) return makeTitleResponse(title)
    return origFetch(input, init)
  }

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    disposed = true
    disposeController.abort()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    targetWindow.removeEventListener(SETTINGS_EVENT, onSettings)
    if (targetWindow.fetch === patchedFetch) targetWindow.fetch = originalFetchRef
    cache.clear(); cooldowns.clear(); inflight.clear(); manualRenamed.clear(); renameRevisions.clear()
  }

  targetWindow.fetch = patchedFetch
  ctx.onDispose?.(cleanup)
  return cleanup
}
