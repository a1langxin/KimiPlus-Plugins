import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {activate, buildFirstTurn, matchProfileRequest, matchTitleRequest, readRequestBody} from '../../自定义模型标题/renderer.js'
import {renderSettings} from '../../自定义模型标题/settings.js'

const readSharedAsset = async path => readFileSync(new URL('../../自定义模型标题/' + path, import.meta.url), 'utf8')

const TITLE_URL = 'http://kap.test/api/v1/sessions/s1/title/generate'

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
  win.fetch = async (input, init) => {
    const url = String(typeof input === 'string' ? input : input.url)
    if (url.endsWith('/profile') && !url.endsWith('/title/generate')) {
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {}
      calls.profile.push(body)
      if (opts.onProfile) return opts.onProfile(body, input, init)
      return new Response(JSON.stringify({code: 0}), {status: 200})
    }
    if (init?.signal?.aborted) return Promise.reject(init.signal.reason || new DOMException('Aborted', 'AbortError'))
    return new Response(JSON.stringify({code: 0, data: {title: '原版标题'}}), {status: 200})
  }
  return {win, ctx, store, calls}
}

test('P1-1 自动 generate pending 期间用户手动改名后，写回前放弃覆盖并放行原版', async t => {
  let release, genStarted
  const started = new Promise(r => { genStarted = r })
  const gate = new Promise(r => { release = r })
  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    onNet: async () => { genStarted(); await gate; return {value: {title: '模型自动标题'}} },
  })
  const cleanup = await activate(h.ctx)
  t.after(cleanup)

  const autoReq = h.win.fetch(TITLE_URL, {method: 'POST', body: JSON.stringify({source: 'first_turn', force: false})})
  await started
  await h.win.fetch('http://kap.test/api/v1/sessions/s1/profile', {method: 'POST', body: JSON.stringify({title: '用户刚刚手改的名字'})})
  release()
  const res = await autoReq
  assert.equal((await res.json()).data.title, '原版标题')
  assert.deepEqual(h.calls.profile, [{title: '用户刚刚手改的名字'}], '插件未再用自动标题覆盖用户改名')
})

test('P1-2 caller 预先 abort 直接放行 origFetch，首调用者取消不影响共享任务的第二等待者', async t => {
  let release
  const gate = new Promise(r => { release = r })
  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    onNet: async () => { await gate; return {value: {title: '共享成功标题'}} },
  })
  const cleanup = await activate(h.ctx)
  t.after(cleanup)

  const pre = new AbortController()
  pre.abort()
  await assert.rejects(h.win.fetch(TITLE_URL, {method: 'POST', signal: pre.signal, body: '{"source":"first_turn"}'}))
  assert.equal(h.calls.generate, 0, '预先 abort 不进入自定义流程')

  const c1 = new AbortController()
  const first = h.win.fetch(TITLE_URL, {method: 'POST', signal: c1.signal, body: '{"source":"first_turn"}'})
  await new Promise(r => setTimeout(r, 20))
  const second = h.win.fetch(TITLE_URL, {method: 'POST', body: '{"source":"first_turn"}'})
  c1.abort()
  await assert.rejects(first, e => e?.name === 'AbortError')
  release()
  const r2 = await second
  assert.equal((await r2.json()).data.title, '共享成功标题')
  assert.equal(h.calls.generate, 1, '首调用者取消未中断共享任务')
})

test('P1-3 带远端 /hosts/.../proxy 前缀的 URL 不匹配本机拦截', () => {
  assert.equal(matchTitleRequest('http://kap.test/api/v1/hosts/h1/proxy/api/v1/sessions/s1/title/generate', {method: 'POST'}), null)
  assert.equal(matchTitleRequest('http://kap.test/api/v1/proxy/api/v1/sessions/s1/title/generate', {method: 'POST'}), null)
  assert.ok(matchTitleRequest('http://kap.test/api/v1/sessions/s1/title/generate/', {method: 'POST'}))
  assert.equal(matchProfileRequest('http://kap.test/api/v1/hosts/h1/proxy/api/v1/sessions/s1/profile', {method: 'POST'}), null)
  assert.ok(matchProfileRequest('http://kap.test/api/v1/sessions/s1/profile', {method: 'POST'}))
})

test('P1-4 renderer 与 settings 并发首次配对共享 window 锁，凭据只生成保存一次', async t => {
  const prevWin = globalThis.window
  const win = fakeWindow()
  win.fetch = async () => new Response(JSON.stringify({code: 0}), {status: 200})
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
        return {messages: []}
      },
    },
    net: {
      async fetch(url, init) {
        const b = JSON.parse(init.body)
        assert.equal(b.action === 'initialize' ? 'init' : 'other', b.action === 'initialize' ? 'init' : 'other')
        return {status: 200, body: JSON.stringify(b.action === 'initialize' ? {value: '1.12.0'} : {models: [{id: 'm1'}]})}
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
  const c1 = await activate(ctx)
  t.after(c1)
  const c2 = await renderSettings(ctx, doc.createElement('div'))
  t.after(c2)
  await Promise.all([
    win.fetch(TITLE_URL, {method: 'POST', body: JSON.stringify({source: 'digest'})}),
    new Promise(r => setTimeout(r, 40)),
  ])
  assert.equal(saves, 1, '共享锁内重新查库，并发只生成保存一次凭据')
})

test('P1-6 自动选模型不写 storage，设置页保存前合并最新值并同步外部变更', async t => {
  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: ''},
    onNet: body => body.action === 'models' ? {value: {models: [{id: 'm-first'}, {id: 'm-user'}]}} : {value: {title: '自动首模标题'}},
  })
  const cleanup = await activate(h.ctx)
  t.after(cleanup)
  const r = await h.win.fetch(TITLE_URL, {method: 'POST', body: JSON.stringify({source: 'first_turn'})})
  assert.equal((await r.json()).data.title, '自动首模标题')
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
  const cleanup = await activate(h.ctx)
  t.after(cleanup)
  const res = await h.win.fetch(TITLE_URL, {method: 'POST', body: JSON.stringify({source: 'first_turn'})})
  assert.equal((await res.json()).data.title, '原版标题')
  assert.equal(h.calls.history, 20)
  assert.equal(h.calls.generate, 0, '未翻到首轮不调 generate')
})

test('P2 readRequestBody 优先 init.body 覆盖 Request body，headers 替换而非合并', async t => {
  assert.deepEqual(await readRequestBody(new Request(TITLE_URL, {method: 'POST', body: '{"source":"digest"}'}), {body: '{"source":"first_turn"}'}), {source: 'first_turn'})
  assert.deepEqual(await readRequestBody(new Request(TITLE_URL, {method: 'POST', body: '{"source":"digest"}'}), {}), {source: 'digest'})
  assert.deepEqual(await readRequestBody('x', {body: new Blob(['{"force":true}'])}), {force: true})
  assert.deepEqual(await readRequestBody('x', {body: 'not json'}), {})

  let writtenHeaders = null
  const h = harness(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    onProfile: (_b, _i, init) => { writtenHeaders = new Headers(init.headers); return new Response('{"code":0}', {status: 200}) },
  })
  const cleanup = await activate(h.ctx)
  t.after(cleanup)
  await h.win.fetch(new Request(TITLE_URL, {
    method: 'POST', headers: {Authorization: 'Bearer should-be-replaced', 'X-Old': '1'},
  }), {method: 'POST', headers: {Authorization: 'Bearer new-token', 'X-Forwarded-For': '1.2.3.4'}, body: '{"source":"first_turn"}'})
  assert.equal(writtenHeaders.get('authorization'), 'Bearer new-token')
  assert.equal(writtenHeaders.get('x-old'), null, 'init.headers 整体替换 input.headers')
  assert.equal(writtenHeaders.get('x-forwarded-for'), null)
})
