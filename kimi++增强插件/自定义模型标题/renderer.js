const SETTINGS_EVENT = 'kimipp-session-title-settings'
const RUNTIME_STATUS_EVENT = 'kimipp-session-title-runtime-status'
const COOLDOWN_MS = 60000
const MAX_CACHE = 200
const MAX_MANUAL = 500
const MAX_PAGES = 20
const TOAST_MS = 2000
let sharedCorePromise, clientHookPromise, settingsPromise
async function importSharedSource(source) {
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
  try { return await import(url) } catch (blobErr) {
    try { return await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(source)) } catch { throw blobErr }
  } finally { URL.revokeObjectURL(url) }
}
function loadSharedCore(ctx) {
  if (!sharedCorePromise) {
    if (typeof ctx?.assets?.readText !== 'function') throw new Error('当前核心不支持读取插件共享模块，请升级 KimiCode+ 到 0.2.31 及以上。')
    sharedCorePromise = ctx.assets.readText('assets/core.mjs').then(importSharedSource).catch(err => { sharedCorePromise = null; throw err })
  }
  return sharedCorePromise
}

function loadClientHook(ctx) {
  return clientHookPromise ??= ctx.assets.readText('assets/client-hook.mjs').then(importSharedSource)
    .catch(err => { clientHookPromise = null; throw err })
}

export function cleanTitle(value) {
  return typeof value !== 'string' ? '' : value.trim().split(/\r?\n/)[0].trim()
    .replace(/^["'“「『《]+|["'”」』》。]+$/g, '').trim().slice(0, 20)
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

const abortError = reason => reason || new DOMException('The operation was aborted.', 'AbortError')
const shortModelLabel = modelId => String(modelId || '未知').split('/').pop().slice(0, 28)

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
function mountSettingsPanel(ctx) {
  const title = '自定义模型标题设置'
  const hint = '无法打开自定义模型标题设置，请更新 KimiCode+ 或重新授权侧栏入口和右侧面板。'
  if ([ctx.rightPanel?.mount, ctx.entry?.add, ctx.assets?.readText].some(fn => typeof fn !== 'function')) { console.warn('[session-title]', hint); return }
  let entry, view, release, disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    try { release?.() } finally { try { entry?.dispose() } finally { view?.dispose() } }
  }
  try {
    view = ctx.rightPanel.mount({title, width: 420, render(target) {
      release?.()
      const doc = target.ownerDocument, scroll = doc.createElement('div')
      scroll.style.cssText = 'box-sizing:border-box;height:100%;overflow:auto;padding:16px'
      target.append(scroll)
      let cycle, generation = 0, released = false
      function clear() {
        generation++
        const previous = cycle
        cycle = null
        if (!previous) return
        previous.controller.abort()
        try { previous.off?.() } finally { previous.mount.remove() }
      }
      function sync() {
        if (target.hidden) { clear(); return }
        if (cycle || disposed) return
        const mount = doc.createElement('div'), controller = new AbortController(), id = ++generation
        cycle = {mount, controller}
        scroll.append(mount)
        const current = () => id === generation && !target.hidden
        void (async () => {
          try {
            const settings = await (settingsPromise ??= Promise.resolve().then(() => ctx.assets.readText('assets/settings.mjs'))
              .then(importSharedSource).catch(error => { settingsPromise = null; throw error }))
            if (!current()) return
            const off = await settings.renderSettings(ctx, mount, controller.signal)
            if (current()) cycle.off = off
            else off?.()
          } catch {
            if (!current()) return
            const retry = doc.createElement('button')
            retry.type = 'button'; retry.textContent = '重新加载'
            retry.addEventListener('click', () => { clear(); sync() }, {once: true, signal: controller.signal})
            mount.replaceChildren('无法加载自定义模型标题设置。', retry)
          }
        })()
      }
      const observer = new MutationObserver(records => {
        if (records.some(record => record.oldValue === null)) clear()
        sync()
      })
      observer.observe(target, {attributeFilter: ['hidden'], attributeOldValue: true})
      sync()
      return release = () => {
        if (released) return
        released = true
        observer.disconnect()
        try { clear() } finally { scroll.remove() }
      }
    }})
    entry = ctx.entry.add({id: 'settings', title, icon: 'M12 3l2 5 5 2-5 2-2 5-2-5-5-2 5-2 2-5zM19 15v6m-3-3h6', open: () => view.open()})
    return dispose
  } catch { dispose(); console.warn('[session-title]', hint) }
}

export async function activate(ctx, probeOptions) {
  const {mergePrefs, createCoreBridge} = await loadSharedCore(ctx)
  const targetWindow = globalThis.window
  const bridge = createCoreBridge(ctx, targetWindow), sidebar = createSidebarUi(targetWindow), disposeController = new AbortController()
  const cache = new Map(), cooldowns = new Map(), inflight = new Map(), timers = new Set()
  const manualRenamed = new Set(), renameRevisions = new Map()
  let restoreClient, prefs = mergePrefs(null), settingsChanged = false, statusWrite = Promise.resolve()
  const onSettings = event => { settingsChanged = true; prefs = mergePrefs(event?.detail) }
  targetWindow.addEventListener(SETTINGS_EVENT, onSettings)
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

  async function generateTitle(sessionId, source, force, startRevision, updateTitle, taskController) {
    const isStale = () => taskController.signal.aborted || revisionOf(sessionId) !== startRevision
    const models = await modelQueue(taskController.signal)
    if (!models.length || isStale()) return null
    const messages = await collectHistory(ctx, sessionId, taskController.signal)
    if (!messages || isStale()) return null
    const text = buildTitleSummary(messages, source)
    if (!text) return null
    let title = ''
    for (let i = 0; i < models.length; i++) {
      taskController.signal.throwIfAborted()
      if (isStale()) return null
      try {
        const value = await callAttempt(models[i], text, prefs.timeoutSec, taskController.signal)
        title = cleanTitle(value?.title)
        if (title) break
      } catch (err) {
        if (taskController.signal.aborted) throw err
      }
      if (isStale()) return null
      if (i + 1 < models.length) {
        sidebar.toast(sessionId, `${shortModelLabel(models[i])} 请求失败，正在备选（${shortModelLabel(models[i + 1])}）`)
        console.warn('[session-title] 模型失败切换备选:', i + 1)
      }
    }
    if (!title) {
      sidebar.toast(sessionId, '自定义模型均请求失败，已回退原版标题')
      throw Error('自定义模型失败')
    }
    if (isStale() || (source === 'first_turn' && !force && manualRenamed.has(sessionId))) return null
    await updateTitle(sessionId, {title})
    if (isStale()) return null
    cache.set(sessionId + ':' + source, title)
    while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value)
    return title
  }

  function runFlow(sessionId, source, force, updateTitle) {
    const taskController = new AbortController()
    const timer = setTimeout(() => taskController.abort(), (prefs.timeoutSec * 3 + 30) * 1000)
    timers.add(timer)
    const abortFromDispose = () => taskController.abort()
    disposeController.signal.addEventListener('abort', abortFromDispose, {once: true})
    const startRevision = revisionOf(sessionId)
    return generateTitle(sessionId, source, force, startRevision, updateTitle, taskController)
      .catch(() => {
        if (taskController.signal.aborted || revisionOf(sessionId) !== startRevision) return null
        cooldowns.set(sessionId, Date.now() + COOLDOWN_MS)
        console.warn('[session-title]', '模型失败或标题写回失败，已回退原版')
        return null
      })
      .finally(() => { clearTimeout(timer); timers.delete(timer); disposeController.signal.removeEventListener('abort', abortFromDispose) })
  }

  function onManualRename(sessionId) {
    manualRenamed.add(sessionId)
    renameRevisions.set(sessionId, revisionOf(sessionId) + 1)
    while (manualRenamed.size > MAX_MANUAL) {
      const oldest = manualRenamed.values().next().value
      manualRenamed.delete(oldest); renameRevisions.delete(oldest)
    }
    cache.delete(sessionId + ':first_turn'); cache.delete(sessionId + ':digest')
    cooldowns.delete(sessionId)
  }

  async function generate(sessionId, options, original, updateTitle) {
    const fallback = () => original(sessionId, options)
    const callerSignal = options?.signal, source = options?.source || 'user_prompts', force = !!options?.force
    if (callerSignal?.aborted || disposeController.signal.aborted || (source !== 'first_turn' && source !== 'digest')) return fallback()
    if (source === 'first_turn' && (prefs.autoFirstTurn === false || (!force && manualRenamed.has(sessionId)))) return fallback()
    const cacheKey = sessionId + ':' + source
    if (cache.has(cacheKey) && !(force && source === 'digest')) {
      const title = cache.get(cacheKey)
      cache.delete(cacheKey); cache.set(cacheKey, title)
      return title
    }
    if (cooldowns.get(sessionId) > Date.now()) return fallback()
    let pending = inflight.get(cacheKey)
    if (!pending) {
      pending = runFlow(sessionId, source, force, updateTitle).finally(() => inflight.delete(cacheKey))
      inflight.set(cacheKey, pending)
    }
    let title
    try { title = await waitForCaller(pending, callerSignal, disposeController.signal) } catch { return fallback() }
    return title || fallback()
  }

  const releaseSettings = mountSettingsPanel(ctx)
  const cleanup = () => {
    if (disposeController.signal.aborted) return
    disposeController.abort()
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    targetWindow.removeEventListener(SETTINGS_EVENT, onSettings)
    sidebar.dispose()
    restoreClient?.()
    cache.clear(); cooldowns.clear(); inflight.clear(); manualRenamed.clear(); renameRevisions.clear()
    releaseSettings?.()
  }
  const publishStatus = status => {
    statusWrite = statusWrite.then(async () => {
      if (disposeController.signal.aborted) return
      try { await ctx.storage.set('runtimeStatus', status) } catch {
        console.warn('[session-title]', '无法保存客户端接管状态')
      }
      if (!disposeController.signal.aborted) targetWindow.dispatchEvent(new CustomEvent(RUNTIME_STATUS_EVENT, {detail: status}))
    })
  }
  async function connect() {
    let status = 'fallback'
    try {
      const {findLocalClient, wrapLocalClient} = await loadClientHook(ctx)
      if (disposeController.signal.aborted) return
      const result = findLocalClient(targetWindow, {...probeOptions, signal: disposeController.signal})
      const client = result instanceof Promise ? await result : result
      if (disposeController.signal.aborted) return
      if (client) {
        restoreClient = wrapLocalClient(client, {generate, onManualRename})
        sidebar.start()
        status = 'hooked'
      }
    } catch {
      restoreClient?.()
      sidebar.dispose()
      console.warn('[session-title]', '无法接管客户端标题方法，已回退原版')
    }
    if (!disposeController.signal.aborted) publishStatus(status)
  }
  ctx.onDispose?.(cleanup)
  try {
    const saved = await ctx.storage.get('preferences')
    if (!settingsChanged) prefs = mergePrefs(saved)
  } catch {}
  if (!disposeController.signal.aborted) {
    publishStatus('checking')
    void connect()
  }
  return cleanup
}
