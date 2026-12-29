import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync, readFileSync} from 'node:fs'
import {activate, buildDigest, buildFirstTurn, cleanTitle, matchTitleRequest} from '../../自定义模型标题/renderer.js'

const PLUGIN_DIR = new URL('../../自定义模型标题/', import.meta.url)
const CORE_URL = 'http://127.0.0.1:48177/v1/session-title'
const TITLE_URL = 'http://kap.example.test:8765/api/v1/sessions/s1/title/generate'

function makeWindow() {
  const listeners = new Map()
  return {
    fetch: async () => { throw Error('unexpected original fetch') },
    location: {href: 'http://kap.example.test:8765/chat'},
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn) },
    dispatchEvent(event) {
      for (const fn of [...(listeners.get(event.type) || [])]) fn(event)
      return true
    },
  }
}

function setup(t, {prefs, history, coreAction, profile, origFetch, onDisposeRegister = true} = {}) {
  const previousWindow = globalThis.window
  const win = makeWindow()
  globalThis.window = win
  t.after(() => { globalThis.window = previousWindow })

  const store = new Map()
  if (prefs !== undefined) store.set('preferences', structuredClone(prefs))
  const coreCalls = [], netCalls = [], historyCalls = [], originalCalls = [], disposers = []
  win.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input.url
    originalCalls.push({input, init, url})
    if (origFetch) return origFetch(input, init, url)
    return new Response(JSON.stringify({code: 0, msg: 'success', data: {title: '原版标题'}}), {status: 200})
  }

  const ctx = {
    assets: {readText: async path => readFileSync(new URL(path, PLUGIN_DIR), 'utf8')},
    storage: {
      async get(key) { return store.has(key) ? structuredClone(store.get(key)) : undefined },
      async set(key, value) { store.set(key, structuredClone(value)) },
    },
    core: {
      async request(action, params, opts) {
        coreCalls.push({action, params, opts})
        if (action === 'credentials.list') {
          return {items: [{name: 'session-title-local', stored: true, usable: true}], unlocked: true}
        }
        if (action === 'credentials.save') return {ok: true}
        if (action === 'sessions.history') {
          historyCalls.push(params)
          return history(params)
        }
        throw Error('未预期的 core action: ' + action)
      },
    },
    net: {
      async fetch(url, init, opts) {
        const payload = JSON.parse(init.body)
        netCalls.push({url, init, opts, payload})
        assert.equal(url, CORE_URL)
        assert.equal(init.credential, 'session-title-local')
        if (payload.action === 'initialize') return {status: 200, body: JSON.stringify({value: '1.12.0'})}
        const out = await coreAction(payload, url, init)
        if (out && 'status' in out && 'body' in out) return out
        return {status: 200, body: JSON.stringify(out)}
      },
    },
  }
  if (onDisposeRegister) ctx.onDispose = fn => disposers.push(fn)
  return {win, ctx, store, coreCalls, netCalls, historyCalls, originalCalls, disposers}
}

function titleInit(source = 'first_turn') {
  return {
    method: 'POST',
    headers: {Authorization: 'Bearer test-token', 'X-Client': 'kap-desktop', Cookie: 'sid=secret'},
    body: JSON.stringify({source}),
  }
}

test('plugin.json 必填字段、入口文件与权限声明', () => {
  const manifest = JSON.parse(readFileSync(new URL('plugin.json', PLUGIN_DIR), 'utf8'))
  assert.equal(manifest.id, 'kimipp.session-title')
  assert.equal(manifest.apiVersion, 2)
  assert.equal(manifest.executionMode, 'inline')
  assert.equal(manifest.minCoreVersion, '0.2.31')
  assert.deepEqual(manifest.entry, {renderer: 'renderer.js', settings: 'settings.js'})
  for (const name of [...Object.values(manifest.entry), 'assets/core.mjs', 'LICENSE']) {
    assert.ok(existsSync(new URL(name, PLUGIN_DIR)), name + ' 应存在')
  }
  for (const cap of ['ui:settings', 'storage', 'net:127.0.0.1', 'credentials:session-title-local', 'sessions:history']) {
    assert.ok(manifest.capabilities.includes(cap), '缺少能力 ' + cap)
  }
})

test('URL 匹配与纯函数辅助规则', () => {
  assert.equal(matchTitleRequest(TITLE_URL, {method: 'GET'}), null)
  assert.equal(matchTitleRequest('https://other.test/api/v1/sessions/s1/messages', {method: 'POST'}), null)
  const hit = matchTitleRequest(new Request(TITLE_URL + '/', {method: 'POST'}), undefined)
  assert.equal(hit.sessionId, 's1')
  assert.equal(buildFirstTurn([
    {role: 'assistant', text: '开场'}, {role: 'user', text: '  问 '}, {role: 'assistant', text: ' 答 '},
  ]), '用户：问\n\n助手：答')
  assert.equal(buildFirstTurn([]), '')
  assert.equal(cleanTitle('  「好标题」\n第二行 '), '好标题')
  const digestText = buildDigest([{role: 'user', text: '甲'.repeat(1500)}, {role: 'assistant', text: '乙'.repeat(800)}, {role: 'user', text: '尾'}])
  assert.ok(digestText.length <= 3200 && digestText.endsWith('用户：尾'))
})

test('非匹配请求、GET、未知 source 与关闭自动开关均放行原版', async t => {
  const s = setup(t, {prefs: {autoFirstTurn: false, model: 'm1'}, history: () => ({messages: []}), coreAction: () => ({})})
  const cleanup = await activate(s.ctx)
  t.after(cleanup)
  await s.win.fetch('https://kap.example.test/api/v1/sessions/s1/messages', {method: 'POST'})
  await s.win.fetch(TITLE_URL, {method: 'GET'})
  await s.win.fetch(TITLE_URL, titleInit('other_source'))
  const r = await s.win.fetch(TITLE_URL, titleInit('first_turn'))
  assert.equal((await r.json()).data.title, '原版标题')
  assert.equal(s.originalCalls.length, 4)
  assert.equal(s.netCalls.length, 0)
  assert.equal(s.historyCalls.length, 0)
})

test('first_turn 跨页翻取最早消息、截断、调用公共核心并写回原 origin /profile', async t => {
  const userLong = 'U'.repeat(450), assistantLong = 'A'.repeat(350)
  const profileCalls = []
  const s = setup(t, {
    prefs: {autoFirstTurn: true, model: 'model-x'},
    history: params => params.beforeOrdinal === 10
      ? {messages: [{role: 'user', text: userLong}, {role: 'assistant', text: assistantLong}, {role: 'tool', text: '忽略工具消息'}], hasMore: false}
      : {messages: [{role: 'user', text: '第二轮问题'}, {role: 'assistant', text: '第二轮回答'}], hasMore: true, nextBefore: 10},
    coreAction: payload => {
      assert.equal(payload.action, 'generate')
      assert.equal(payload.model, 'model-x')
      return {value: {title: '  "修复登录问题"  '}}
    },
    origFetch: async (url, init) => {
      if (String(url).endsWith('/profile')) {
        profileCalls.push({url: String(url), init})
        return new Response(JSON.stringify({code: 0, data: {title: '修复登录问题'}}), {status: 200})
      }
      throw Error('不应回退原版 generate')
    },
  })
  const cleanup = await activate(s.ctx)
  t.after(cleanup)
  const input = new Request(TITLE_URL, titleInit('first_turn'))
  const res = await s.win.fetch(input)
  assert.equal(res.status, 200)
  const json = await res.json()
  assert.equal(json.code, 0)
  assert.equal(json.data.title, '修复登录问题')

  assert.deepEqual(s.historyCalls, [{id: 's1', pageSize: 100}, {id: 's1', pageSize: 100, beforeOrdinal: 10}])
  const gen = s.netCalls.find(c => c.payload.action === 'generate')
  assert.equal(gen.payload.text, '用户：' + 'U'.repeat(400) + '\n\n助手：' + 'A'.repeat(300))

  assert.equal(profileCalls.length, 1)
  assert.equal(profileCalls[0].url, 'http://kap.example.test:8765/api/v1/sessions/s1/profile')
  assert.equal(profileCalls[0].init.method, 'POST')
  const headers = new Headers(profileCalls[0].init.headers)
  assert.equal(headers.get('authorization'), 'Bearer test-token')
  assert.equal(headers.get('content-type'), 'application/json')
  assert.equal(headers.get('x-client'), 'kap-desktop')
  assert.equal(headers.get('cookie'), null)
  assert.deepEqual(JSON.parse(profileCalls[0].init.body), {title: '修复登录问题'})
})

test('digest 不受首回合开关限制且保留首轮与末尾并控制在 3200 字内', async t => {
  const messages = [{role: 'user', text: '首问' + '甲'.repeat(1500)}, {role: 'assistant', text: '首答' + '乙'.repeat(800)}]
  for (let i = 1; i <= 20; i++) {
    messages.push({role: 'user', text: `第${i}轮提问` + '丙'.repeat(500)})
    messages.push({role: 'assistant', text: `第${i}轮回答` + '丁'.repeat(500) + (i === 20 ? '末尾标记XYZ' : '')})
  }
  const s = setup(t, {
    prefs: {autoFirstTurn: false, model: 'm1'},
    history: () => ({messages, hasMore: false}),
    coreAction: () => ({value: {title: '长会话摘要'}}),
  })
  const cleanup = await activate(s.ctx)
  t.after(cleanup)
  const res = await s.win.fetch(TITLE_URL, titleInit('digest'))
  assert.equal((await res.json()).data.title, '长会话摘要')
  const text = s.netCalls.find(c => c.payload.action === 'generate').payload.text
  assert.ok(text.length <= 3200)
  assert.ok(text.startsWith('用户：首问' + '甲'.repeat(590)))
  assert.ok(text.includes('末尾标记XYZ'))
})

test('并发去重与同会话成功缓存避免重复扣费', async t => {
  let generateCount = 0, profileCount = 0
  const s = setup(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    history: async () => {
      await new Promise(r => setTimeout(r, 10))
      return {messages: [{role: 'user', text: '帮我起名'}], hasMore: false}
    },
    coreAction: async payload => {
      if (payload.action === 'generate') {
        generateCount++
        await new Promise(r => setTimeout(r, 15))
        return {value: {title: '并发标题'}}
      }
      return {}
    },
    origFetch: async url => {
      if (String(url).endsWith('/profile')) {
        profileCount++
        return new Response(JSON.stringify({code: 0}), {status: 200})
      }
      throw Error('unexpected fallback')
    },
  })
  const cleanup = await activate(s.ctx)
  t.after(cleanup)
  const [r1, r2] = await Promise.all([s.win.fetch(TITLE_URL, titleInit()), s.win.fetch(TITLE_URL, titleInit())])
  assert.equal((await r1.json()).data.title, '并发标题')
  assert.equal((await r2.json()).data.title, '并发标题')
  assert.equal(generateCount, 1)
  assert.equal(profileCount, 1)

  const r3 = await s.win.fetch(TITLE_URL, titleInit())
  assert.equal((await r3.json()).data.title, '并发标题')
  assert.equal(generateCount, 1)
  assert.equal(profileCount, 1)
})

test('核心报错与 /profile 500 时回退原版并进入 60 秒冷却', async t => {
  const warns = []
  const origWarn = console.warn
  console.warn = (...args) => warns.push(args)
  t.after(() => { console.warn = origWarn })

  let genCount = 0
  const s1 = setup(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    history: () => ({messages: [{role: 'user', text: '你好'}], hasMore: false}),
    coreAction: () => { genCount++; return {error: '模型失败'} },
  })
  const orig1 = s1.win.fetch
  const c1 = await activate(s1.ctx)
  const r1 = await s1.win.fetch(TITLE_URL, titleInit())
  assert.equal((await r1.json()).data.title, '原版标题')
  assert.equal(genCount, 1)
  await s1.win.fetch(TITLE_URL, titleInit())
  assert.equal(genCount, 1)
  assert.ok(warns.some(args => String(args[1]).includes('模型失败')))
  c1()
  assert.equal(s1.win.fetch, orig1)

  let profileHits = 0, gen2 = 0
  const s2 = setup(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    history: () => ({messages: [{role: 'user', text: '你好'}], hasMore: false}),
    coreAction: () => { gen2++; return {value: {title: '写回失败标题'}} },
    origFetch: async (url, init) => {
      if (String(url).endsWith('/profile')) {
        profileHits++
        return new Response('server error', {status: 500})
      }
      return new Response(JSON.stringify({code: 0, data: {title: '原版兜底'}}), {status: 200})
    },
  })
  const c2 = await activate(s2.ctx)
  const r2 = await s2.win.fetch(TITLE_URL, titleInit())
  assert.equal((await r2.json()).data.title, '原版兜底')
  assert.equal(profileHits, 1)
  assert.equal(gen2, 1)
  await s2.win.fetch(TITLE_URL, titleInit())
  assert.equal(profileHits, 1)
  assert.equal(gen2, 1)
  c2()
})

test('停用清理还原 window.fetch、移除监听并幂等执行', async t => {
  const s = setup(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    history: () => ({messages: [{role: 'user', text: '你好'}], hasMore: false}),
    coreAction: () => ({value: {title: '不应生成'}}),
  })
  const originalBound = s.win.fetch
  const cleanup = await activate(s.ctx)
  assert.notEqual(s.win.fetch, originalBound)
  assert.equal(s.disposers.length, 1)
  cleanup()
  s.disposers[0]()
  cleanup()
  assert.equal(s.netCalls.length, 0)
  assert.equal(s.win.fetch, originalBound)
  const res = await s.win.fetch(TITLE_URL, titleInit())
  assert.equal((await res.json()).data.title, '原版标题')
  assert.equal(s.netCalls.length, 0)
  assert.equal(s.historyCalls.length, 0)
})

test('未配置模型时自动用第一个可用模型但不写回 storage；models 为空则放行', async t => {
  const s = setup(t, {
    history: () => ({messages: [{role: 'user', text: '你好'}], hasMore: false}),
    coreAction: payload => {
      if (payload.action === 'models') return {value: {models: [{id: 'auto-a', label: '自动A'}, {id: 'auto-b', label: '自动B'}]}}
      assert.equal(payload.model, 'auto-a')
      return {value: {title: '自动模型标题'}}
    },
  })
  const cleanup = await activate(s.ctx)
  t.after(cleanup)
  const res = await s.win.fetch(TITLE_URL, titleInit())
  assert.equal((await res.json()).data.title, '自动模型标题')
  assert.equal(s.store.get('preferences')?.model, undefined)

  const empty = setup(t, {
    history: () => ({messages: [{role: 'user', text: '你好'}], hasMore: false}),
    coreAction: payload => payload.action === 'models' ? {value: {models: []}} : {value: {title: '不应调用'}},
  })
  const c2 = await activate(empty.ctx)
  t.after(c2)
  const r2 = await empty.win.fetch(TITLE_URL, titleInit())
  assert.equal((await r2.json()).data.title, '原版标题')
  assert.ok(!empty.netCalls.some(c => c.payload.action === 'generate'))
  assert.equal(empty.store.get('preferences')?.model, undefined)
})


test('先自动 first_turn 成功，再手动 digest 重新生成而不命中 first_turn 缓存', async t => {
  const texts = []
  const s = setup(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    history: () => ({
      messages: [
        {role: 'user', text: '最早的问题'}, {role: 'assistant', text: '最早的回答'},
        {role: 'user', text: '中间追问'}, {role: 'assistant', text: '最新结论细节'},
      ],
      hasMore: false,
    }),
    coreAction: payload => {
      texts.push(payload.text)
      return {value: {title: '标题' + (texts.length === 1 ? '一' : '二')}}
    },
  })
  const cleanup = await activate(s.ctx)
  t.after(cleanup)

  const r1 = await s.win.fetch(TITLE_URL, titleInit('first_turn'))
  assert.equal((await r1.json()).data.title, '标题一')
  const r2 = await s.win.fetch(TITLE_URL, titleInit('digest'))
  assert.equal((await r2.json()).data.title, '标题二')
  assert.equal(texts.length, 2)
  assert.notEqual(texts[0], texts[1])
  assert.ok(texts[1].includes('用户：最早的问题') && texts[1].includes('最新结论细节'))
  const r3 = await s.win.fetch(TITLE_URL, titleInit('digest'))
  assert.equal((await r3.json()).data.title, '标题二')
  assert.equal(texts.length, 2, '同 source 重复请求才命中缓存')
})

test('用户手动 /profile 改名后非 force first_turn 放行原版，force digest 仍生成', async t => {
  let genCount = 0
  const profileBodies = []
  const s = setup(t, {
    prefs: {autoFirstTurn: true, model: 'm1'},
    history: () => ({
      messages: [{role: 'user', text: '首轮问题'}, {role: 'assistant', text: '首轮回答'}, {role: 'user', text: '后续讨论'}, {role: 'assistant', text: '后续总结'}],
      hasMore: false,
    }),
    coreAction: () => { genCount++; return {value: {title: '自定义生成标题'}} },
    origFetch: async (url, init) => {
      if (String(url).endsWith('/profile')) {
        profileBodies.push(JSON.parse(init.body))
        return new Response(JSON.stringify({code: 0, data: {title: JSON.parse(init.body).title}}), {status: 200})
      }
      return new Response(JSON.stringify({code: 0, data: {title: '原版未自定义标题'}}), {status: 200})
    },
  })
  const cleanup = await activate(s.ctx)
  t.after(cleanup)

  const manual = await s.win.fetch('http://kap.example.test:8765/api/v1/sessions/s1/profile', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({title: '用户手改标题'}),
  })
  assert.equal((await manual.json()).data.title, '用户手改标题')
  assert.deepEqual(profileBodies, [{title: '用户手改标题'}], '手动改名请求原样放行')

  const beforeGen = genCount
  const r1 = await s.win.fetch(TITLE_URL, {method: 'POST', body: JSON.stringify({source: 'first_turn', force: false})})
  assert.equal((await r1.json()).data.title, '原版未自定义标题')
  assert.equal(genCount, beforeGen, '非 force first_turn 不调自定义模型')

  const r2 = await s.win.fetch(TITLE_URL, {method: 'POST', body: JSON.stringify({source: 'digest', force: true})})
  assert.equal((await r2.json()).data.title, '自定义生成标题')
  assert.equal(genCount, beforeGen + 1)
  assert.deepEqual(profileBodies, [{title: '用户手改标题'}, {title: '自定义生成标题'}])
})
