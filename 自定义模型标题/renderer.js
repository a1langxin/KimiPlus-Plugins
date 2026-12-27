const CORE_URL = 'http://127.0.0.1:48177/v1/session-title'
const CREDENTIAL = 'session-title-local'
const SETTINGS_EVENT = 'kimipp-session-title-settings'
const COOLDOWN_MS = 60000
const DEFAULT_TIMEOUT_SEC = 20
const MAX_CACHE = 200
const MAX_MANUAL = 500
const MAX_PAGES = 20
const CRED_LOCK = Symbol.for('kimipp.session-title.credential-lock')
const TOAST_MS = 2000
const UPGRADE_HINT = '请双击「公共增强核心」文件夹中的「更新公共核心.vbs」，将公共增强核心升级到 1.12 及以上。'
const RECONNECT_HINT = '请先运行「公共增强核心」中的「停用公共核心.vbs」和「启用公共核心.vbs」，确认启用后 10 分钟内完成首次配对。'

export function mergePrefs(raw) {
  const n = Number(raw?.timeoutSec)
  return {
    autoFirstTurn: typeof raw?.autoFirstTurn === 'boolean' ? raw.autoFirstTurn : true,
    model: typeof raw?.model === 'string' ? raw.model : '',
    fallbackModels: Array.isArray(raw?.fallbackModels)
      ? [raw.fallbackModels[0], raw.fallbackModels[1]].map(x => typeof x === 'string' ? x : '') : ['', ''],
    timeoutSec: Number.isInteger(n) && n >= 5 && n <= 120 ? n : DEFAULT_TIMEOUT_SEC,
  }
}

function matchSessionApi(input, init, pattern, baseHref = 'http://127.0.0.1/') {
  const method = String(init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase()
  const rawUrl = typeof input === 'string' ? input : input?.url
  if (typeof rawUrl !== 'string' || !rawUrl || method !== 'POST') return null
  let url
  try { url = new URL(rawUrl, baseHref) } catch { return null }
  const m = url.pathname.match(pattern)
  if (!m || m.index !== url.pathname.lastIndexOf('/api/v1/') || url.pathname.includes('/proxy/')) return null
  let sessionId = m[1]
  try { sessionId = decodeURIComponent(sessionId) } catch {}
  return {url, sessionId}
}
export const matchTitleRequest = (input, init, baseHref) =>
  matchSessionApi(input, init, /\/api\/v1\/sessions\/([^/]+)\/title\/generate\/?$/, baseHref)

export const matchProfileRequest = (input, init, baseHref) =>
  matchSessionApi(input, init, /\/api\/v1\/sessions\/([^/]+)\/profile\/?$/, baseHref)

export function cleanTitle(value) {
  return typeof value !== 'string' ? '' : value.trim().split(/\r?\n/)[0].trim()
    .replace(/^["'“「『《]+|["'”」』》。]+$/g, '').trim().slice(0, 80)
}

function firstAssistantIndex(messages, ui) {
  const userTurn = messages[ui]?.turnId
  return messages.findIndex((m, i) => i > ui && m.role === 'assistant'
    && !(typeof userTurn === 'string' && userTurn && typeof m.turnId === 'string' && m.turnId && m.turnId !== userTurn))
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

export const buildTitleSummary = (messages, source) => source === 'digest' ? buildDigest(messages) : buildFirstTurn(messages)

function makeTitleResponse(title) {
  const body = JSON.stringify({code: 0, msg: 'success', data: {title}, request_id: globalThis.crypto?.randomUUID?.() || String(Date.now())})
  return new Response(body, {status: 200, headers: {'Content-Type': 'application/json'}})
}

const abortError = reason => reason || new DOMException('The operation was aborted.', 'AbortError')
const shortModelLabel = modelId => String(modelId || '未知').split('/').pop().slice(0, 28)

function buildProfileHeaders(input, init) {
  const merged = init?.headers !== undefined
    ? new Headers(init.headers)
    : new Headers(input && typeof input === 'object' && input.headers ? input.headers : undefined)
  const headers = new Headers({'Content-Type': 'application/json'})
  merged.forEach((value, key) => { const k = key.toLowerCase()
    if (k === 'authorization' || (k.startsWith('x-') && !k.startsWith('x-forwarded-'))) headers.set(k, value) })
  if (!headers.has('x-request-id')) headers.set('x-request-id', globalThis.crypto?.randomUUID?.() || String(Date.now()))
  return headers
}

function parseJsonText(text) {
  try { return typeof text === 'string' && text.trim() ? JSON.parse(text) || {} : {} } catch { return {} }
}

export async function readRequestBody(input, init) {
  const body = init?.body
  if (body !== undefined && body !== null) {
    if (typeof body === 'string') return parseJsonText(body)
    if (typeof body.text === 'function') {
      try { return parseJsonText(await body.text()) } catch { return {} }
    }
    if (body instanceof ArrayBuffer || ArrayBuffer.isView(body)) return parseJsonText(new TextDecoder().decode(body))
    return parseJsonText(String(body))
  }
  if (input && typeof input.clone === 'function') {
    try { return parseJsonText(await input.clone().text()) } catch {}
  }
  return {}
}

function withCredentialLock(win, fn) {
  if (!win) return fn()
  const next = (win[CRED_LOCK] || Promise.resolve()).catch(() => {}).then(fn)
  return (win[CRED_LOCK] = next.catch(() => {}), next)
}

function createCoreBridge(ctx, win) {
  let initialized = false, initPromise = null
  async function post(payload, signal) {
    const res = await ctx.net.fetch(CORE_URL, {method: 'POST', credential: CREDENTIAL,
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify(payload)}, {signal})
    let data = null
    try { data = JSON.parse(res.body) } catch {}
    return {status: res.status, data}
  }
  async function runInitialize(signal) {
    await withCredentialLock(win, async () => {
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
    const res = await post({action: 'initialize'}, signal)
    if (res.status === 401) throw Error(RECONNECT_HINT)
    if (res.status !== 200) throw Error(UPGRADE_HINT)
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
        if (res.status === 401) { initialized = false; throw Error(RECONNECT_HINT) }
      }
      if (res.status !== 200 || res.data?.error) throw Error(res.data?.error || UPGRADE_HINT)
      return res.data?.value
    },
  }
}

async function collectHistory(ctx, sessionId, signal) {
  const pages = [], seenCursors = new Set()
  let beforeOrdinal
  const collect = () => pages.flat().filter(m => (m?.role === 'user' || m?.role === 'assistant') && typeof m.text === 'string' && m.text.trim())
  for (let i = 0; i < MAX_PAGES; i++) {
    const params = beforeOrdinal !== undefined ? {id: sessionId, pageSize: 100, beforeOrdinal} : {id: sessionId, pageSize: 100}
    const res = await ctx.core.request('sessions.history', params, {signal})
    const page = Array.isArray(res?.messages) ? res : (res?.value || {})
    pages.unshift(Array.isArray(page.messages) ? page.messages : [])
    if (!page.hasMore) return collect()
    const next = page.nextBefore
    if (next === undefined || next === null || next === beforeOrdinal || seenCursors.has(next)) return collect()
    seenCursors.add(next)
    beforeOrdinal = next
  }
  return null
}

function waitForCaller(taskPromise, callerSignal, disposeSignal) {
  if (callerSignal?.aborted || disposeSignal?.aborted) return Promise.reject(abortError(callerSignal?.reason))
  return new Promise((resolve, reject) => {
    const onCaller = () => { cleanup(); reject(abortError(callerSignal?.reason)) }, onDispose = () => { cleanup(); reject(abortError()) }
    const cleanup = () => { callerSignal?.removeEventListener?.('abort', onCaller); disposeSignal?.removeEventListener?.('abort', onDispose) }
    callerSignal?.addEventListener?.('abort', onCaller, {once: true})
    disposeSignal?.addEventListener?.('abort', onDispose, {once: true})
    taskPromise.then(value => { cleanup(); resolve(value) }, err => { cleanup(); reject(err) })
  })
}

export function createSidebarUi(win) {
  const doc = win.document, rootEl = doc?.body || doc?.documentElement
  const toasts = new Map(), ownButtons = new Set(), timers = new Set(), activeTasks = new Map()
  let observer = null, styleEl = null
  const ensureStyle = () => {
    if (!doc || styleEl) return
    styleEl = doc.createElement('style')
    styleEl.textContent = '.kmpp-title-gen-btn.kmpp-title-gen-btn{border-color:transparent;background:transparent;box-shadow:none;color:var(--color-accent,#3b82f6)}.kmpp-title-gen-btn.kmpp-title-gen-btn:hover:not(:disabled){background:transparent;color:var(--color-accent-hover,#2563eb)}.kmpp-title-gen-btn.kmpp-title-gen-btn:focus,.kmpp-title-gen-btn.kmpp-title-gen-btn:focus-visible{outline:none;box-shadow:none;border-color:transparent}.kmpp-title-gen-btn:disabled{opacity:.65;cursor:default}'
    rootEl?.append(styleEl)
  }
  const findRow = sessionId => doc?.querySelector?.(`[data-session-id="${String(sessionId).replace(/"/g, '')}"]`) || null

  function toast(sessionId, text) {
    if (!doc || typeof doc.createElement !== 'function') return
    let item = toasts.get(sessionId)
    const showNext = () => {
      item.timer = null
      const nextText = item.queue.shift()
      if (!nextText) { item.el.remove?.(); toasts.delete(sessionId); return }
      item.el.textContent = nextText
      if (item.el.parentElement !== (doc.body || doc.documentElement)) (doc.body || doc.documentElement)?.append(item.el)
      const r = findRow(sessionId)?.getBoundingClientRect?.()
      item.el.style.left = (r ? Math.max(8, Math.round(r.left)) : 16) + 'px'
      item.el.style.top = (r ? Math.max(4, Math.round(r.top - (item.el.offsetHeight || 26) - 6)) : 64) + 'px'
      item.timer = setTimeout(showNext, TOAST_MS)
      timers.add(item.timer)
    }
    if (!item) {
      const el = doc.createElement('div')
      el.setAttribute('role', 'status'); el.dataset.kmppTitleToast = sessionId
      Object.assign(el.style, {position: 'fixed', zIndex: '2147483000', pointerEvents: 'none', padding: '5px 10px', borderRadius: '6px',
        fontSize: '12px', lineHeight: '1.4', color: '#fff', background: 'rgba(210, 38, 38, 0.95)', boxShadow: '0 3px 12px rgba(0,0,0,.22)', maxWidth: '340px'})
      item = {el, queue: [], timer: null}
      toasts.set(sessionId, item)
    }
    item.queue.push(text)
    if (!item.timer) showNext()
  }

  function guardPointer(ev) {
    if (!activeTasks.size || !ev.target) return
    for (const task of activeTasks.values()) if (task.wrap?.contains?.(ev.target) || task.wrap === ev.target) return
    ev.stopPropagation()
  }

  function runDirect(sessionId, btn) {
    const row = findRow(sessionId)
    if (!row || activeTasks.has(sessionId)) return
    const titleSpan = row.querySelector('.t')
    if (!titleSpan) { toast(sessionId, '当前会话正在编辑中，请稍后再试'); return }
    btn.disabled = true
    titleSpan.dispatchEvent(new MouseEvent('dblclick', {bubbles: true, cancelable: true}))
    const task = {row, input: null, wrap: null, poll: null, openTimer: null, watchdog: null}
    const finish = (keepOpen = false) => {
      if (task.openTimer) { clearTimeout(task.openTimer); timers.delete(task.openTimer) }
      if (task.poll) { clearInterval(task.poll); timers.delete(task.poll) }
      if (task.watchdog) { clearTimeout(task.watchdog); timers.delete(task.watchdog) }
      activeTasks.delete(sessionId); btn.disabled = false
      if (!keepOpen && task.input && task.row.contains(task.input)) task.input.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}))
    }
    activeTasks.set(sessionId, task)
    task.openTimer = setTimeout(() => {
      timers.delete(task.openTimer); task.openTimer = null
      task.input = row.querySelector('.rename-input')
      const inner = row.querySelector('.gen-title-btn'), wrap = task.input?.parentElement
      task.wrap = wrap || null
      if (!task.input || !inner) { finish(false); toast(sessionId, '无法打开起标题框，请重试'); return }
      try { inner.click() } catch { finish(false); return }
      let seenGenerating = false
      task.poll = setInterval(() => {
        if (!row.contains(task.input) || !row.querySelector('.rename-input')) return finish(true)
        const generating = !!row.querySelector('.rename-wrap.generating') || !!wrap?.classList?.contains('generating')
        if (generating) { seenGenerating = true; return }
        finish(!seenGenerating)
      }, 80)
      timers.add(task.poll)
      task.watchdog = setTimeout(() => finish(false), 150000); timers.add(task.watchdog)
    }, 60)
    timers.add(task.openTimer)
  }

  function attachRow(row) {
    if (!row || typeof row.querySelector !== 'function') return
    const sessionId = row.getAttribute('data-session-id')
    if (!sessionId || row.querySelector('.kmpp-title-gen-btn')) return
    const pin = row.querySelector('.pin-btn'), ha = row.querySelector('.ha')
    if (!pin || !ha) return
    let anchor = pin
    while (anchor.parentElement && anchor.parentElement !== ha) anchor = anchor.parentElement
    const btn = pin.cloneNode(true)
    btn.classList.remove('pin-btn'); btn.classList.add('kmpp-title-gen-btn')
    btn.title = '用自定义模型起标题'; btn.setAttribute('aria-label', btn.title)
    btn.dataset.kmppGenTitle = sessionId; btn.disabled = false
    btn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z"/></svg>'
    btn.addEventListener('mousedown', ev => { ev.preventDefault(); ev.stopPropagation() })
    btn.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); if (!btn.disabled) runDirect(sessionId, btn) })
    if (anchor.before) anchor.before(btn); else ha.prepend(btn)
    ownButtons.add(btn)
  }

  const scan = () => { doc?.querySelectorAll?.('[data-session-id]').forEach(row => attachRow(row)) }
  function start() {
    if (!doc) return
    ensureStyle()
    win.addEventListener?.('pointerdown', guardPointer, true)
    if (win.MutationObserver && doc.documentElement) {
      observer = new win.MutationObserver(scan)
      observer.observe(doc.documentElement, {childList: true, subtree: true})
    }
    scan()
  }
  function dispose() {
    observer?.disconnect()
    win.removeEventListener?.('pointerdown', guardPointer, true)
    for (const timer of timers) { clearTimeout(timer); clearInterval(timer) }
    timers.clear(); activeTasks.clear()
    for (const btn of ownButtons) btn.remove?.()
    for (const {el} of toasts.values()) el.remove?.()
    toasts.clear(); ownButtons.clear()
    styleEl?.remove?.()
  }
  return {start, dispose, toast, scan}
}
export async function activate(ctx) {
  const targetWindow = globalThis.window, originalFetchRef = targetWindow.fetch
  const origFetch = originalFetchRef.bind(targetWindow)
  const bridge = createCoreBridge(ctx, targetWindow), sidebar = createSidebarUi(targetWindow), disposeController = new AbortController()
  const cache = new Map(), cooldowns = new Map(), inflight = new Map(), timers = new Set()
  const manualRenamed = new Set(), renameRevisions = new Map()
  let disposed = false, prefs
  try { prefs = mergePrefs(await ctx.storage.get('preferences')) } catch { prefs = mergePrefs(null) }
  const onSettings = event => { prefs = mergePrefs(event?.detail) }
  targetWindow.addEventListener(SETTINGS_EVENT, onSettings)
  sidebar.start()
  const revisionOf = id => renameRevisions.get(id) || 0

  async function modelQueue(signal) {
    let firstAuto = prefs.model
    if (!firstAuto) {
      try { firstAuto = (await bridge.send('models', {}, signal))?.models?.[0]?.id || '' } catch { return [] }
    }
    return [...new Set([firstAuto, ...prefs.fallbackModels].filter(Boolean))]
  }

  function callAttempt(model, text, timeoutSec, outerSignal) {
    const attemptController = new AbortController()
    let timer, rejectTimeout
    const abortOuter = () => { attemptController.abort(outerSignal.reason); rejectTimeout?.(abortError(outerSignal.reason)) }
    if (outerSignal.aborted) abortOuter()
    else outerSignal.addEventListener('abort', abortOuter, {once: true})
    const timeoutRace = new Promise((_, reject) => {
      rejectTimeout = reject
      timer = setTimeout(() => { attemptController.abort(); reject(new Error(`请求超时（${timeoutSec} 秒）`)) }, timeoutSec * 1000)
      timers.add(timer)
    })
    const run = bridge.send('generate', {model, text}, attemptController.signal)
    run.catch(() => {})
    return Promise.race([run, timeoutRace]).finally(() => {
      clearTimeout(timer); timers.delete(timer); outerSignal.removeEventListener('abort', abortOuter)
    })
  }

  async function generateTitle(sessionId, source, force, startRevision, url, headers, taskController) {
    const isStale = () => taskController.signal.aborted || revisionOf(sessionId) !== startRevision
    const models = await modelQueue(taskController.signal)
    if (!models.length || isStale()) return null
    const messages = await collectHistory(ctx, sessionId, taskController.signal)
    if (!messages || isStale()) return null
    const text = buildTitleSummary(messages, source)
    if (!text) return null
    let title = '', lastError = ''
    for (let i = 0; i < models.length; i++) {
      taskController.signal.throwIfAborted()
      if (isStale()) return null
      try {
        const value = await callAttempt(models[i], text, prefs.timeoutSec, taskController.signal)
        title = cleanTitle(value?.title)
        if (title) break
        lastError = '模型返回的标题为空'
      } catch (err) {
        if (taskController.signal.aborted) throw err
        lastError = err?.message || String(err)
      }
      if (i + 1 < models.length) {
        sidebar.toast(sessionId, `${shortModelLabel(models[i])} 请求失败，正在备选（${shortModelLabel(models[i + 1])}）`)
        console.warn('[session-title] 模型失败切换备选:', models[i], lastError)
      }
    }
    if (!title) {
      sidebar.toast(sessionId, '自定义模型均请求失败，已回退原版标题')
      throw Error(lastError || '自定义模型均请求失败')
    }
    if (isStale() || (source === 'first_turn' && !force && manualRenamed.has(sessionId))) return null
    const profileUrl = new URL('/api/v1/sessions/' + encodeURIComponent(sessionId) + '/profile', url).href
    const res = await origFetch(profileUrl, {method: 'POST', headers, body: JSON.stringify({title}), signal: taskController.signal})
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
    const timer = setTimeout(() => taskController.abort(), (prefs.timeoutSec * 3 + 30) * 1000)
    timers.add(timer)
    const abortFromDispose = () => taskController.abort()
    disposeController.signal.addEventListener('abort', abortFromDispose, {once: true})
    const startRevision = revisionOf(sessionId)
    const headers = buildProfileHeaders(input, init)
    return generateTitle(sessionId, source, force, startRevision, url, headers, taskController)
      .catch(err => {
        if (disposed || disposeController.signal.aborted || taskController.signal.aborted) return null
        cooldowns.set(sessionId, Date.now() + COOLDOWN_MS)
        console.warn('[session-title]', (err?.message || String(err)) + '，已回退原版')
        return null
      })
      .finally(() => { clearTimeout(timer); timers.delete(timer); disposeController.signal.removeEventListener('abort', abortFromDispose) })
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
          manualRenamed.delete(oldest); renameRevisions.delete(oldest)
        }
        for (const key of [...cache.keys()]) if (key.startsWith(profileHit.sessionId + ':')) cache.delete(key)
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
    const body = await readRequestBody(input, init), source = body?.source || 'first_turn'
    if ((source !== 'first_turn' && source !== 'digest') || (source === 'first_turn' && prefs.autoFirstTurn === false)) return origFetch(input, init)
    if (source === 'first_turn' && !body.force && manualRenamed.has(matched.sessionId)) return origFetch(input, init)
    const cacheKey = matched.sessionId + ':' + source
    if (cache.has(cacheKey) && !(body.force && source === 'digest')) {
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
    try { title = await waitForCaller(pending, callerSignal, disposeController.signal)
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
    cleaned = disposed = true
    disposeController.abort()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    targetWindow.removeEventListener(SETTINGS_EVENT, onSettings)
    sidebar.dispose()
    if (targetWindow.fetch === patchedFetch) targetWindow.fetch = originalFetchRef
    cache.clear(); cooldowns.clear(); inflight.clear(); manualRenamed.clear(); renameRevisions.clear()
  }
  targetWindow.fetch = patchedFetch; ctx.onDispose?.(cleanup)
  return cleanup
}
