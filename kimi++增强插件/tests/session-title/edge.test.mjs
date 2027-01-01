import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {activate, buildFirstTurn} from '../../自定义模型标题/renderer.js'
import {renderSettings} from '../../自定义模型标题/settings.js'
import {findLocalClient, wrapLocalClient} from '../../自定义模型标题/assets/client-hook.mjs'

const readSharedAsset = async path => readFileSync(new URL('../../自定义模型标题/' + path, import.meta.url), 'utf8')



function fakeWindow() {
  const listeners = new Map()
  return {
    location: {href: 'http://kap.test/'},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    dispatchEvent(event) { for (const fn of [...(listeners.get(event.type) || [])]) fn(event); return true },
  }
}

function harness(t, opts = {}) {
  const prevWin = globalThis.window
  const win = fakeWindow()
  globalThis.window = win
  t.after(() => { globalThis.window = prevWin })
  const store = new Map(opts.prefs ? [['preferences', {...opts.prefs}]] : [])
  const calls = {history: 0, generate: 0, profile: [], net: [], core: []}
  const ctx = {
    assets: {readText: readSharedAsset},
    storage: {
      async get(k) { return store.has(k) ? structuredClone(store.get(k)) : undefined },
      async set(k, v) { store.set(k, structuredClone(v)) },
    },
    core: {
      async request(action, params, o) {
        calls.core.push({action, params, opts: o})
        if (opts.onCore) return opts.onCore(action, params)
        if (action === 'credentials.list') return {items: [{name: 'session-title-local', stored: true, usable: true}]}
        if (action === 'credentials.save') return {}
        if (action === 'sessions.history') {
          calls.history++
          return opts.history ? opts.history(calls.history, params) : {messages: [{role: 'user', text: '问题'}], hasMore: false}
        }
        throw Error('unexpected ' + action)
      },
    },
    net: {
      async fetch(url, init) {
        const body = JSON.parse(init.body)
        calls.net.push({url, body, credential: init.credential})
        if (body.action === 'initialize') return {status: 200, body: JSON.stringify({value: '1.12.0'})}
        calls.generate++
        const out = await opts.onNet?.(body) ?? {value: {title: '插件标题'}}
        return {status: 200, body: JSON.stringify(out)}
      },
    },
  }
  win.fetch = () => assert.fail('没有经 window.fetch 发送标题请求')
  const client = new class {
    http = {post: (id, data) => {
      calls.profile.push(data)
      return opts.onProfile ? opts.onProfile(data, id) : data
    }}
    async generateSessionTitle(_id, options) {
      assert.equal(this, client)
      options?.signal?.throwIfAborted()
      return '原版标题'
    }
    updateSession(id, data) { return this.http.post(id, data) }
  }()
  const hook = () => activateClient(t, {win, client, ctx})
  return {win, ctx, store, calls, client, hook}
}

async function activateClient(t, {win, client, ctx, deviceApi = () => client}) {
  win.performance = {getEntriesByType: () => [{name: '/assets/shared.js'}]}
  const ready = Promise.withResolvers()
  win.addEventListener('kimipp-session-title-runtime-status', event => {
    if (event.detail !== 'checking') ready.resolve(event.detail)
  })
  const cleanup = await activate(ctx, {importModule: async () => ({cr: () => ({deviceApi})}), maxAttempts: 1})
  t.after(cleanup)
  assert.equal(await ready.promise, 'hooked')
  return cleanup
}

test('P1-1 自动 generate pending 期间用户手动改名后，写回前放弃覆盖并放行原版', async t => {
  let release, genStarted
  const started = new Promise(r => { genStarted = r })
  const gate = new Promise(r => { release = r })
  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    onNet: async () => { genStarted(); await gate; return {value: {title: '模型自动标题'}} },
  })
  await h.hook()

  const autoReq = h.client.generateSessionTitle('s1', {source: 'first_turn', force: false})
  await started
  await h.client.updateSession('s1', {title: '用户刚刚手改的名字'})
  release()
  const res = await autoReq
  assert.equal(res, '原版标题')
  assert.deepEqual(h.calls.profile, [{title: '用户刚刚手改的名字'}], '插件未再用自动标题覆盖用户改名')
})

test('P1-2 caller 预先 abort 直接放行官方方法，首调用者取消不影响共享任务的第二等待者', async t => {
  let release
  const gate = new Promise(r => { release = r })
  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    onNet: async () => { await gate; return {value: {title: '共享成功标题'}} },
  })
  await h.hook()

  const pre = new AbortController()
  pre.abort()
  await assert.rejects(h.client.generateSessionTitle('s1', {source: 'first_turn', signal: pre.signal}))
  assert.equal(h.calls.generate, 0, '预先 abort 不进入自定义流程')

  const c1 = new AbortController()
  const first = h.client.generateSessionTitle('s1', {source: 'first_turn', signal: c1.signal})
  await new Promise(r => setTimeout(r, 20))
  const second = h.client.generateSessionTitle('s1', {source: 'first_turn'})
  c1.abort()
  await assert.rejects(first, e => e?.name === 'AbortError')
  release()
  const r2 = await second
  assert.equal(r2, '共享成功标题')
  assert.equal(h.calls.generate, 1, '首调用者取消未中断共享任务')
})

test('P1-3 只调用无参数 deviceApi，远端实例与直接传输都保持原样', async t => {
  const h = harness(t, {prefs: {model: 'm1'}})
  const remote = {generateSessionTitle: () => '远端原版标题', updateSession: (_id, data) => data}
  const remoteGenerate = remote.generateSessionTitle, remoteUpdate = remote.updateSession
  const routed = []
  const deviceApi = (...args) => { routed.push(args); return args.length ? remote : h.client }
  const originalFetch = h.win.fetch
  await activateClient(t, {...h, deviceApi})
  assert.deepEqual(routed, [[]])
  assert.equal(h.win.fetch, originalFetch)
  assert.equal(deviceApi('host').generateSessionTitle, remoteGenerate)
  assert.equal(remote.updateSession, remoteUpdate)
  assert.equal(await remote.generateSessionTitle('s1', {source: 'digest'}), '远端原版标题')
  assert.deepEqual(remote.updateSession('s1', {title: '远端手改'}), {title: '远端手改'})
  assert.equal(await h.client.generateSessionTitle('s1', {source: 'first_turn'}), '插件标题')
  assert.equal(h.calls.generate, 1)
})

test('P1-4 renderer 与 settings 并发首次配对共享 window 锁，凭据只生成保存一次', async t => {
  const prevWin = globalThis.window
  const win = fakeWindow()
  const client = {http: {post() {}}, generateSessionTitle: () => '原版标题', updateSession() {}}
  globalThis.window = win
  t.after(() => { globalThis.window = prevWin })

  let vaultValue = null, saves = 0
  const ctx = {
    assets: {readText: readSharedAsset},
    storage: {async get() { return {autoFirstTurn: true, model: 'm1'} }, async set() {}},
    core: {
      async request(action, params) {
        if (action === 'credentials.list') {
          await new Promise(r => setTimeout(r, 5))
          return {items: [{name: 'session-title-local', stored: !!vaultValue, usable: !!vaultValue}]}
        }
        if (action === 'credentials.save') {
          saves++
          await new Promise(r => setTimeout(r, 25))
          vaultValue = params.value
          return {}
        }
        return {messages: [{role: 'user', text: '需要标题'}]}
      },
    },
    net: {
      async fetch(url, init) {
        const b = JSON.parse(init.body)
        assert.equal(init.credential, 'session-title-local')
        const value = b.action === 'initialize' ? '1.12.0' : b.action === 'generate' ? {title: '并发标题'} : {models: [{id: 'm1'}]}
        return {status: 200, body: JSON.stringify({value})}
      },
    },
  }

  const doc = {createElement(tag) {
    const el = {tag, ownerDocument: doc, children: [], dataset: {}, value: '', checked: false, append(...cs) { this.children.push(...cs) }, addEventListener() {}, remove() {}}
    el.attachShadow = () => {
      const mk = () => ({checked: false, value: '', disabled: false, type: '', textContent: '', children: [], append() {}, addEventListener() {}})
      const map = {'input[name="autoFirstTurn"]': mk(), 'input[name="timeoutSec"]': mk(), 'select[name="model"]': mk(), 'select[name="fallbackModel1"]': mk(), 'select[name="fallbackModel2"]': mk()}
      map['input[name="autoFirstTurn"]'].type = 'checkbox'
      map['input[name="timeoutSec"]'].type = 'number'
      return {querySelector: s => map[s] || mk(), getElementById: () => mk()}
    }
    return el
  }}
  await activateClient(t, {win, client, ctx})
  const c2 = await renderSettings(ctx, doc.createElement('div'))
  t.after(c2)
  assert.equal(await client.generateSessionTitle('s1', {source: 'digest'}), '并发标题')
  await new Promise(r => setTimeout(r, 40))
  assert.equal(saves, 1, '共享锁内重新查库，并发只生成保存一次凭据')
})

test('P1-6 自动选模型不写 storage，设置页保存前合并最新值并同步外部变更', async t => {
  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: ''},
    onNet: body => body.action === 'models' ? {value: {models: [{id: 'm-first'}, {id: 'm-user'}]}} : {value: {title: '自动首模标题'}},
  })
  await h.hook()
  const r = await h.client.generateSessionTitle('s1', {source: 'first_turn'})
  assert.equal(r, '自动首模标题')
  assert.equal(h.store.get('preferences').model, '', '自动选模不污染 preferences.model')

  const prevWin = globalThis.window, prevCE = globalThis.CustomEvent
  globalThis.CustomEvent = class { constructor(type, init = {}) { this.type = type; this.detail = init.detail } }
  globalThis.window = h.win
  t.after(() => { globalThis.window = prevWin; globalThis.CustomEvent = prevCE })
  h.store.set('preferences', {autoFirstTurn: true, model: 'm-old'})

  const doc = {createElement(tag) {
    const el = {tag, ownerDocument: doc, children: [], dataset: {}, value: '', checked: false, append(...cs) { this.children.push(...cs) }, addEventListener() {}, remove() {}}
    el.attachShadow = () => {
      const mk = type => { const fns = {}; return {type, checked: false, value: '', disabled: false, textContent: '', children: [], append(c) { this.children.push(c) }, addEventListener(type, fn) { fns[type] = fn }, async fire(type) { await fns[type]?.() }} }
      const map = {
        'input[name="autoFirstTurn"]': mk('checkbox'), 'input[name="timeoutSec"]': mk('number'),
        'select[name="model"]': mk('select-one'), 'select[name="fallbackModel1"]': mk('select-one'), 'select[name="fallbackModel2"]': mk('select-one'),
      }
      el._sw = map['input[name="autoFirstTurn"]']; el._sel = map['select[name="model"]']
      return {querySelector: s => map[s] || mk(''), getElementById: () => mk('button')}
    }
    return el
  }}
  const mount = doc.createElement('div')
  const disposeSettings = await renderSettings(h.ctx, mount)
  t.after(disposeSettings)
  await new Promise(r => setTimeout(r, 15))

  h.store.set('preferences', {autoFirstTurn: false, model: 'm-user'})
  const host = mount.children[0]
  host._sel.value = 'm-user'
  await host._sel.fire('change')
  assert.deepEqual(h.store.get('preferences'), {autoFirstTurn: false, model: 'm-user'}, '保存 model 时保留 storage 最新 autoFirstTurn=false')

  h.win.dispatchEvent(new CustomEvent('kimipp-session-title-settings', {detail: {autoFirstTurn: false, model: 'm-first'}}))
  assert.equal(host._sw.checked, false, '收到外部设置事件后开关同步刷新')
  assert.equal(host._sel.value, 'm-first', '收到外部设置事件后下拉框同步刷新')
})

test('P1-7 超过 20 页仍未到底则放弃自定义并放行原版；跨 turnId 不接助手回复', async t => {
  assert.equal(buildFirstTurn([
    {role: 'user', text: '第一回合问题', turnId: 't1'},
    {role: 'assistant', text: '第二回合回答', turnId: 't2'},
  ]), '用户：第一回合问题')
  assert.equal(buildFirstTurn([
    {role: 'user', text: '第一回合问题', turnId: 't1'},
    {role: 'assistant', text: '本回合回答', turnId: 't1'},
  ]), '用户：第一回合问题\n\n助手：本回合回答')

  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    history: (_n, params) => ({
      messages: [{role: 'user', text: params.beforeOrdinal ? '旧页' : '最新页'}],
      hasMore: true, nextBefore: (params.beforeOrdinal || 2000) - 100,
    }),
  })
  await h.hook()
  const res = await h.client.generateSessionTitle('s1', {source: 'first_turn'})
  assert.equal(res, '原版标题')
  assert.equal(h.calls.history, 20)
  assert.equal(h.calls.generate, 0, '未翻到首轮不调 generate')
})

test('P2 原生调用选项与更新数据透传，只有非空字符串标题记录手改', async t => {
  const updates = []
  const h = harness(t, {
    prefs: {model: 'm1'},
    onProfile: (data, id) => { updates.push({id, data}); return data },
  })
  await h.hook()
  const metadata = {pinned: true, title: '   '}
  assert.equal(h.client.updateSession('s1', metadata), metadata)
  assert.equal(h.client.updateSession('s1', {title: 42}).title, 42)
  assert.equal(h.client.updateSession('s1', undefined), undefined)
  assert.equal(h.client.updateSession('s1', null), null)
  assert.equal(await h.client.generateSessionTitle('s1', {source: 'first_turn'}), '插件标题')
  assert.deepEqual(updates, [metadata, {title: 42}, undefined, null, {title: '插件标题'}].map(data => ({id: 's1', data})))
})

test('兼容探测优先 cr，严格限制模块 URL、候选特征，并快速重试和复用本机实例', async () => {
  const win = fakeWindow()
  win.location.href = 'app://renderer/chat/s1'
  const client = {http: {post() {}}, generateSessionTitle() {}, updateSession() {}}
  const router = {deviceApi: (...args) => { assert.deepEqual(args, []); return client }}
  let loaded = false
  win.document = {querySelectorAll: () => loaded ? [
    {src: '/assets/main.js'}, {href: 'app://renderer/assets/shared.js#ignored'},
    {href: 'app://other/assets/foreign.js'}, {src: 'https://renderer/assets/foreign.js'},
    {src: '/hosts/remote/assets/main.js'}, {src: '/assets/style.css'},
  ] : []}
  win.performance = {getEntriesByType: () => loaded ? [{name: '/assets/shared.js'}, {name: '/assets/extra.js'}] : []}
  const imported = [], called = [], sleeps = []
  const found = await findLocalClient(win, {
    retryMs: 1, maxAttempts: 3,
    sleep: async ms => { sleeps.push(ms); loaded = true },
    async importModule(url) {
      imported.push(url)
      if (url.endsWith('main.js')) return {
        cr: () => { called.push('cr'); return {deviceApi: () => ({...client, http: {}})} },
        ab: () => router,
        zz: () => { called.push('side effect'); return null },
        longExportName: () => { called.push('long export'); return router },
      }
      if (url.endsWith('shared.js')) return {cr: () => { called.push('throws'); throw Error('bad factory') }}
      throw Error('unavailable module')
    },
  })
  assert.deepEqual(sleeps, [1])
  assert.deepEqual(imported, ['app://renderer/assets/main.js', 'app://renderer/assets/shared.js', 'app://renderer/assets/extra.js'])
  assert.deepEqual(called, ['cr'])
  assert.equal(found, client)
  assert.equal(findLocalClient(win, {importModule: () => assert.fail('成功后应直接用缓存实例')}), client)
})

test('兼容探测最多试调 20 个备用函数，已知 cr 找到时不试调备用函数', async () => {
  const win = fakeWindow()
  win.document = {scripts: [{src: '/assets/one.js'}, {src: '/assets/two.js'}]}
  let fallbackCalls = 0
  const candidates = Object.fromEntries(Array.from({length: 24}, (_, i) => ['a' + String.fromCharCode(97 + i), () => {
    const deviceApi = () => { fallbackCalls++; return null }
    return {deviceApi}
  }]))
  assert.equal(await findLocalClient(win, {maxAttempts: 1, importModule: async () => candidates}), null)
  assert.equal(fallbackCalls, 20)
  const client = {http: {post() {}}, generateSessionTitle() {}, updateSession() {}}
  assert.equal(await findLocalClient(win, {
    maxAttempts: 1, importModule: async url => url.endsWith('two.js') ? {cr: () => ({deviceApi: () => client})} : candidates,
  }), client)
  assert.equal(fallbackCalls, 20)
})

test('1.9 严格 getter 优先，变名、未初始化和缓慢外围模块均不误调日志', async () => {
  const win = fakeWindow()
  win.document = {querySelectorAll: selector => selector.includes('modulepreload') ? [{href:'/assets/getter.js'}] : []}
  win.performance = {getEntriesByType: () => [{name:'/assets/noise.js'}, {name:'/assets/slow.js'}]}
  const client = {http:{post() {}}, generateSessionTitle() {}, updateSession() {}}
  let IT = null, calls = 0, weak = 0, retries = 0
  function je(){if(IT===null)throw new Error('[@moonshot-ai/app-client] client api not initialized — call initClientApi() at app bootstrap');return IT}
  function cr(message, ...rest) { calls++; throw Error([message,...rest].join(' ')) }
  const noise = Object.fromEntries(Array.from({length:24}, (_,i)=>['a'+String.fromCharCode(97+i),()=>{
    const deviceApi = () => { weak++; return null }
    return {deviceApi}
  }]))
  const slow = Promise.withResolvers()
  const result = await findLocalClient(win, {maxAttempts:2, sleep:async()=>{retries++; IT={deviceApi:()=>client}},
    importModule:async url=>url.endsWith('getter.js') ? {ez:je, cr} : url.endsWith('noise.js') ? noise : slow.promise})
  assert.equal(result,client)
  assert.equal(calls,0)
  assert.equal(weak,20)
  assert.equal(retries,1)
  slow.resolve({})

  const renamed = fakeWindow()
  renamed.document = {scripts:[{src:'/assets/other.js'}]}
  const $r = IT
  function getterWithWhitespace ( ) {
    if ( $r == null ) throw new Error ( 'call initClientApi()' )
    return $r
  }
  const method = await findLocalClient(renamed,{maxAttempts:1,importModule:async()=>({arbitraryExportName:getterWithWhitespace,cr})})
  assert.equal(method,client)
  assert.equal(calls,0)
})

test('同一工厂引用只试一次，默认与 rest 形参不试调，过期导入不执行 getter', async () => {
  const win = fakeWindow()
  win.document = {scripts:[{src:'/assets/one.js'},{src:'/assets/two.js'}]}
  let called = 0
  const validShape = () => ({deviceApi: () => { called++; return null }})
  const defaultArg = (value = null) => ({deviceApi: () => { called++; return value }})
  const restArgs = (...args) => ({deviceApi: () => { called++; return args }})
  assert.equal(await findLocalClient(win,{maxAttempts:1,importModule:async()=>({cr:defaultArg,ab:restArgs,ac:validShape,ad:validShape})}),null)
  assert.equal(called,1)
  const controller = new AbortController(), entered = Promise.withResolvers(), pending = Promise.withResolvers()
  const result = findLocalClient(win,{signal:controller.signal,maxAttempts:1,importModule:()=>{entered.resolve();return pending.promise}})
  await entered.promise
  controller.abort()
  pending.resolve({cr:validShape})
  assert.equal(await result,null)
  assert.equal(called,1)
})

test('停用时只还原仍属于本次的包装，热重载与补丁失败均保留原描述符', () => {
  const proto = {generateSessionTitle: () => '原版标题', updateSession(_id, data) { return this.http.post(data) }}
  const client = Object.assign(Object.create(proto), {http: {post: data => data}})
  const descriptor = {value: proto.updateSession, configurable: true, writable: false, enumerable: true}
  Object.defineProperty(client, 'updateSession', descriptor)
  const handler = label => ({generate: () => label, onManualRename() {}})
  const old = wrapLocalClient(client, handler('旧包装'))
  const newer = wrapLocalClient(client, handler('新包装'))
  const generate = client.generateSessionTitle, update = client.updateSession
  old(); old()
  assert.equal(client.generateSessionTitle, generate)
  assert.equal(client.updateSession, update)
  assert.equal(client.generateSessionTitle(), '新包装')
  newer(); newer()
  assert.equal(Object.hasOwn(client, 'generateSessionTitle'), false)
  assert.deepEqual(Object.getOwnPropertyDescriptor(client, 'updateSession'), descriptor)
  const locked = Object.create(client, {generateSessionTitle: {value: proto.generateSessionTitle}})
  assert.throws(() => wrapLocalClient(locked, handler('不会生效')), TypeError)
  assert.equal(Object.hasOwn(locked, 'updateSession'), false)
  assert.equal(locked.generateSessionTitle(), '原版标题')
})
