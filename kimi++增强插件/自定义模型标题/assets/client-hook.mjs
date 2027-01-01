const localClients = new WeakMap()
const WRAPPED_METHOD = Symbol.for('kimipp.session-title.wrapped-method')

function loadedModules(win) {
  const base = new URL(win.location.href)
  const doc = win.document
  const urls = new Set()
  const add = value => {
    if (!value) return
    try {
      const url = new URL(value, base)
      if (url.protocol === base.protocol && url.host === base.host && !url.username && !url.password
        && url.pathname.startsWith('/assets/') && url.pathname.endsWith('.js')) {
        url.hash = ''
        urls.add(url.href)
      }
    } catch {}
  }
  for (const el of doc?.querySelectorAll?.('link[rel="modulepreload"]') || []) add(el.href || el.src)
  for (const el of doc?.querySelectorAll?.('script[src]') || []) add(el.src)
  for (const el of doc?.scripts || []) add(el.src)
  add(doc?.currentScript?.src)
  const primary = new Set(urls)
  for (const entry of win.performance?.getEntriesByType?.('resource') || []) add(entry.name)
  return {urls, primary}
}

function isLocalClient(client) {
  return typeof client?.generateSessionTitle === 'function' && typeof client.updateSession === 'function'
    && typeof client.http?.post === 'function'
}

function probeFactory(fn) {
  try {
    const router = fn()
    if (!router || typeof router !== 'object' || typeof router.deviceApi !== 'function') return null
    const client = router.deviceApi()
    return isLocalClient(client) ? client : null
  } catch { return null }
}

function factorySource(fn) {
  if (typeof fn !== 'function' || fn.length !== 0) return ''
  const source = Function.prototype.toString.call(fn)
  return /^(?:(?:function\s*[\w$]*|[\w$]+)\s*\(\s*\)\s*\{|\(\s*\)\s*=>)/.test(source) ? source : ''
}

function clientGetter(source) {
  if (!source.includes('app-client') && !source.includes('initClientApi')) return false
  const body = source.slice(source.indexOf('{') + 1, source.lastIndexOf('}')).trim()
  const match = /^if\s*\(\s*([$A-Za-z_][\w$]*)\s*===?\s*null\s*\)\s*\{?\s*throw\s+new\s+Error\s*\(\s*(["'])((?:\\.|(?!\2)[^\\\r\n])*)\2\s*\)\s*;?\s*\}?\s*return\s+\1\s*;?$/.exec(body)
  return !!match && /app-client|initClientApi/.test(match[3])
}

function looksLikeFactory(source) {
  return /\bdeviceApi\b/.test(source) || /^(?:\(\s*\)\s*=>\s*[\w$]+|(?:function\s*[\w$]*|[\w$]+)\s*\(\s*\)\s*\{\s*return\s+[\w$]+\s*;?\s*\})$/.test(source)
}

function within(ms, signal, work) {
  if (signal?.aborted) return Promise.resolve(null)
  return new Promise(resolve => {
    const controller = new AbortController()
    const finish = value => {
      if (controller.signal.aborted) return
      clearTimeout(timer)
      signal?.removeEventListener('abort', stop)
      controller.abort()
      resolve(value)
    }
    const stop = () => finish(null)
    const timer = setTimeout(stop, ms)
    signal?.addEventListener('abort', stop, {once: true})
    if (work) Promise.resolve().then(() => !controller.signal.aborted && work(controller.signal)).then(finish, stop)
  })
}

export function findLocalClient(win, {signal, importModule = url => import(url), sleep,
  retryMs = 1000, maxAttempts = 10} = {}) {
  if (signal?.aborted) return null
  const cached = localClients.get(win)
  if (isLocalClient(cached)) return cached
  const loaded = new Map()
  const candidates = new Set()
  return (async () => {
    for (let attempt = 0; attempt < maxAttempts && !signal?.aborted; attempt++) {
      const client = await within(1000, signal, async scanSignal => {
        const {urls, primary} = loadedModules(win)
        const modules = new Map(), tried = new Set(), sources = new Map()
        const sourceOf = fn => {
          if (!sources.has(fn)) sources.set(fn, factorySource(fn))
          return sources.get(fn)
        }
        let finishStrict, strictClient
        const strict = new Promise(resolve => { finishStrict = resolve })
        const imports = [...urls].map(url => {
          let pending = loaded.get(url)
          if (!pending) {
            pending = Promise.resolve().then(() => importModule(url)).catch(() => { loaded.delete(url); return null })
            loaded.set(url, pending)
          }
          return pending.then(module => {
            if (!module || scanSignal.aborted || strictClient) return
            modules.set(url, module)
            for (const fn of Object.values(module)) {
              if (tried.has(fn) || !clientGetter(sourceOf(fn))) continue
              tried.add(fn)
              strictClient = probeFactory(fn)
              if (strictClient) { finishStrict(strictClient); return }
            }
          })
        })
        const settled = Promise.all(imports)
        const ready = primary.size && primary.size < imports.length
          ? Promise.race([settled, Promise.all(imports.slice(0, primary.size)).then(() => within(100, scanSignal))])
          : settled
        return Promise.race([strict, ready.then(() => {
          if (scanSignal.aborted || strictClient) return strictClient || null
          const entries = [...urls].map(url => modules.get(url)).filter(Boolean)
          for (const [name, fn] of [...entries.map(module => ['cr', module.cr]), ...entries.flatMap(Object.entries)]) {
            if (scanSignal.aborted) return null
            if (tried.has(fn) || !/^[A-Za-z]{1,3}$/.test(name) || !looksLikeFactory(sourceOf(fn))) continue
            if (!candidates.has(fn) && candidates.size >= 20) continue
            candidates.add(fn)
            tried.add(fn)
            const found = probeFactory(fn)
            if (found) return found
          }
          return null
        })])
      })
      if (signal?.aborted) return null
      if (client) { localClients.set(win, client); return client }
      if (attempt + 1 < maxAttempts) {
        if (sleep) await sleep(retryMs, signal)
        else await within(retryMs, signal)
      }
    }
    return null
  })()
}

function wrapMethod(client, name, handle) {
  const descriptor = Object.getOwnPropertyDescriptor(client, name)
  const method = client[name]
  const original = method[WRAPPED_METHOD]?.original || method
  const bound = original.bind(client)
  const state = {original, descriptor, active: true}
  const wrapper = (...args) => state.active ? handle(bound, ...args) : bound(...args)
  Object.defineProperty(wrapper, WRAPPED_METHOD, {value: state})
  Object.defineProperty(client, name, {
    value: wrapper, configurable: descriptor?.configurable ?? true,
    writable: descriptor?.writable ?? true, enumerable: descriptor?.enumerable ?? false,
  })
  return () => {
    state.active = false
    if (client[name] !== wrapper) return
    let restore = descriptor
    let previous = restore?.value?.[WRAPPED_METHOD]
    while (previous && !previous.active) {
      restore = previous.descriptor
      previous = restore?.value?.[WRAPPED_METHOD]
    }
    if (restore) Object.defineProperty(client, name, restore)
    else delete client[name]
  }
}

export function wrapLocalClient(client, {generate, onManualRename}) {
  const originalUpdate = client.updateSession[WRAPPED_METHOD]?.original || client.updateSession
  const updateTitle = originalUpdate.bind(client)
  const restoreUpdate = wrapMethod(client, 'updateSession', (update, sessionId, data) => {
    if (typeof data?.title === 'string' && data.title.trim()) onManualRename(sessionId)
    return update(sessionId, data)
  })
  try {
    const restoreGenerate = wrapMethod(client, 'generateSessionTitle', (original, sessionId, options) =>
      generate(sessionId, options, original, updateTitle))
    return () => { restoreGenerate(); restoreUpdate() }
  } catch (err) {
    restoreUpdate()
    throw err
  }
}
