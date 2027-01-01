import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {activate, createSidebarUi} from '../../自定义模型标题/renderer.js'
import {mergePrefs} from '../../自定义模型标题/assets/core.mjs'

const readSharedAsset = async path => readFileSync(new URL('../../自定义模型标题/' + path, import.meta.url), 'utf8')

test('mergePrefs 规范化备选与超时并兼容 1.0.0 旧配置', () => {
  assert.deepEqual(mergePrefs({autoFirstTurn: false, model: 'a'}), {
    autoFirstTurn: false, model: 'a', fallbackModels: ['', ''], timeoutSec: 20,
  })
  assert.deepEqual(mergePrefs({model: 'a', fallbackModels: ['b', 'c', 'd'], timeoutSec: 25}).fallbackModels, ['b', 'c'])
  assert.equal(mergePrefs({timeoutSec: 25}).timeoutSec, 25)
  for (const bad of [0, 4, 31, 45, 121, -1, 'abc', null, 20.5]) assert.equal(mergePrefs({timeoutSec: bad}).timeoutSec, 20)
  assert.equal(mergePrefs({timeoutSec: 5}).timeoutSec, 5)
  assert.equal(mergePrefs({timeoutSec: 30}).timeoutSec, 30)
})

function makeFakeDom() {
  const makeEl = (tag = 'div') => {
    const el = {
      tag, innerHTML: '', style: {}, dataset: {}, attrs: {}, children: [], parentElement: null, disabled: false, isConnected: true, offsetHeight: 26,
      events: new Map(), rect: {left: 20, top: 120}, className: '', value: '', textContent: '',
      classList: {
        contains: c => el.className.split(/\s+/).filter(Boolean).includes(c),
        add: (...cs) => { const set = new Set(el.className.split(/\s+/).filter(Boolean)); cs.forEach(c => set.add(c)); el.className = [...set].join(' ') },
        remove: (...cs) => { el.className = el.className.split(/\s+/).filter(c => c && !cs.includes(c)).join(' ') },
      },
      setAttribute(k, v) { this.attrs[k] = String(v) },
      getAttribute(k) { return k in this.attrs ? this.attrs[k] : null },
      append(...cs) { for (const c of cs) { this.children.push(c); c.parentElement = el } },
      contains(target) {
        if (target === el) return true
        for (const c of el.children) if (c.contains?.(target)) return true
        return false
      },
      cloneNode() {
        const copy = makeEl(tag)
        copy.className = el.className; copy.innerHTML = el.innerHTML; copy.type = el.type
        for (const [k, v] of Object.entries(el.attrs)) copy.setAttribute(k, v)
        return copy
      },
      remove() {
        this.isConnected = false
        if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== el)
      },
      before(node) {
        if (!this.parentElement) return
        const list = this.parentElement.children
        list.splice(list.indexOf(el), 0, node)
        node.parentElement = this.parentElement
      },
      addEventListener(type, fn) {
        if (!this.events.has(type)) this.events.set(type, [])
        this.events.get(type).push(fn)
      },
      async fire(type, ev = {}) {
        for (const fn of [...(this.events.get(type) || [])]) await fn({preventDefault() {}, stopPropagation() {}, type, target: el, ...ev})
      },
      dispatchEvent(ev) { ev.target ||= el; for (const fn of [...(this.events.get(ev.type) || [])]) fn(ev); if (this.parentElement && !ev.cancelBubble) this.parentElement.dispatchEvent(ev); return true },
      click() { return this.fire('click') },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null },
      querySelectorAll(sel) {
        const out = []
        const walk = node => {
          for (const c of node.children) {
            if (matches(c, sel)) out.push(c)
            walk(c)
          }
        }
        walk(this)
        return out
      },
      getBoundingClientRect() { return this.rect },
    }
    el.__vueParentComponent = null
    return el
  }
  const matches = (el, sel) => {
    if (sel.startsWith('[data-session-id="')) return el.attrs['data-session-id'] === sel.slice(18, -2)
    if (sel === '[data-session-id]') return 'data-session-id' in el.attrs
    if (sel.startsWith('.')) return sel.slice(1).split('.').every(c => el.classList.contains(c))
    return false
  }
  const doc = {
    body: makeEl('body'),
    documentElement: makeEl('html'),
    createElement: tag => makeEl(tag),
    querySelector: sel => doc.body.querySelector(sel),
    querySelectorAll: sel => doc.body.querySelectorAll(sel),
  }
  return {doc, makeEl}
}

function makeRow(makeEl, sessionId) {
  const row = makeEl('div')
  row.className = 'se'
  row.setAttribute('data-session-id', sessionId)
  const t = makeEl('span'); t.className = 't'; t.textContent = '旧标题'
  const pin = makeEl('button'); pin.className = 'pin-btn'
  const done = makeEl('button'); done.className = 'complete-btn'
  const ha = makeEl('span'); ha.className = 'ha'
  ha.append(pin, done)
  row.append(t, ha)
  return {row, ha, pin, t}
}

test('悬浮 ✨ 注入在置顶左侧、重复扫描不重复插入、停用后移除并清理提示条与定时器', () => {
  const {doc, makeEl} = makeFakeDom()
  const {row, ha, pin} = makeRow(makeEl, 's1')
  doc.body.append(row)
  const ui = createSidebarUi({document: doc})
  ui.start()
  ui.scan()
  const btns = row.querySelectorAll('.kmpp-title-gen-btn')
  assert.equal(btns.length, 1)
  assert.equal(ha.children[0], btns[0], '✨ 在置顶左侧')
  assert.equal(ha.children[1], pin)

  ui.toast('s1', '第一条失败，正在备选')
  ui.toast('s1', '第二条也失败，正在备选')
  const toastEls = doc.body.children.filter(el => el.dataset.kmppTitleToast === 's1')
  assert.equal(toastEls.length, 1, '同一会话连续失败提示复用同一条元素')
  assert.equal(toastEls[0].textContent, '第一条失败，正在备选', '先完整展示当前条，后续消息排队播放')
  assert.ok(Number.parseFloat(toastEls[0].style.top) < 120, '提示条在会话行上方')

  ui.dispose()
  assert.equal(row.querySelectorAll('.kmpp-title-gen-btn').length, 0)
  assert.equal(doc.body.children.some(el => el.dataset.kmppTitleToast), false)
})

test('悬浮 ✨ 提示条 2 秒后自动消失，连续触发重新计时', async t => {
  const prevSetTimeout = globalThis.setTimeout
  const timers = []
  globalThis.setTimeout = (fn, ms) => { const h = {fn, ms, cleared: false}; timers.push(h); return h }
  t.after(() => { globalThis.setTimeout = prevSetTimeout })
  const {doc, makeEl} = makeFakeDom()
  const {row} = makeRow(makeEl, 's1')
  doc.body.append(row)
  const ui = createSidebarUi({document: doc})
  ui.toast('s1', '首次失败')
  const toastEl = doc.body.children.find(el => el.dataset.kmppTitleToast === 's1')
  assert.equal(timers.at(-1).ms, 2000)
  assert.equal(toastEl.isConnected, true)
  timers.at(-1).fn()
  assert.equal(toastEl.isConnected, false, '2 秒后提示自动移除')
  ui.toast('s1', '第二条')
  const currentTimer = timers.filter(h => h.ms === 2000).at(-1)
  const countBefore = timers.filter(h => h.ms === 2000).length
  ui.toast('s1', '第三条')
  assert.equal(timers.filter(h => h.ms === 2000).length, countBefore, '正在展示期间追加消息不打断 2 秒计时')
  currentTimer.fn()
  const currentEl = doc.body.children.find(el => el.dataset.kmppTitleToast === 's1')
  assert.equal(currentEl.textContent, '第三条', '当前条到期后播下一条排队提示')
  ui.dispose()
})

test('点击悬浮 ✨ 保留重命名输入框与生成动画、拦截外部 pointerdown 取消，多个会话可并行各自完成', async t => {
  const prevMouse = globalThis.MouseEvent, prevKey = globalThis.KeyboardEvent
  globalThis.MouseEvent = class { constructor(type, init) { this.type = type; Object.assign(this, init) } }
  globalThis.KeyboardEvent = globalThis.MouseEvent
  t.after(() => { globalThis.MouseEvent = prevMouse; globalThis.KeyboardEvent = prevKey })

  const {doc, makeEl} = makeFakeDom()
  const {row: r1, pin: pin1} = makeRow(makeEl, 's1')
  const {row: r2} = makeRow(makeEl, 's2')
  doc.body.append(r1, r2)
  pin1.className = 'ui-icon-btn pin-btn'

  const docListeners = []
  doc.addEventListener = (type, fn) => { if (type === 'pointerdown') docListeners.push(fn) }
  const winListeners = []
  const win = {document: doc, addEventListener: (type, fn) => { if (type === 'pointerdown') winListeners.push(fn) }, removeEventListener: () => {}}

  const flow = setupFlow(t, {
    prefs: {model: 'm1'},
    onNet: async (_model, n) => {
      await new Promise(resolve => setTimeout(resolve, n === 1 ? 180 : 320))
      return {value: {title: `自定义标题 ${n}`}}
    },
  })
  Object.assign(flow.win, {document: doc})
  const router = {deviceApi: () => flow.client, generateSessionTitle(id, options) {
    const instance = this.deviceApi()
    return instance.generateSessionTitle(id, options)
  }}
  // 模拟原版 SessionRow 的重命名行为（每行独立状态）
  function simulateOriginal(row, sessionId) {
    const state = {renaming: false, generating: false, cancelled: 0, finished: 0}
    row.addEventListener('dblclick', () => {
      state.renaming = true; state.generating = false
      const wrap = makeEl('div'); wrap.className = 'rename-wrap'
      const input = makeEl('input'); input.className = 'rename-input'
      input.value = '旧标题'; input.select = () => { state.selected = input.value }
      const inner = makeEl('button'); inner.className = 'gen-title-btn'
      wrap.append(input, inner)
      row.append(wrap)
      input.dispatchEvent = ev => {
        for (const fn of input.events.get(ev.type) || []) fn(ev)
      }
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Escape') { state.renaming = false; state.generating = false; wrap.remove() }
      })
      inner.addEventListener('click', async () => {
        state.generating = true; wrap.className = 'rename-wrap generating'
        input.readOnly = true; input.value = ''
        const title = await router.generateSessionTitle(sessionId, {force: true, source: 'digest'})
        input.value = title; input.select()
        state.generating = false; state.finished++
        input.readOnly = false; wrap.className = 'rename-wrap'
      })
    })
    // 原版 document 捕获监听：点到框外且正在生成则立即取消
    docListeners.push(ev => {
      if (state.renaming && !ev.target?.contains?.(row.querySelector('.rename-wrap')) && !row.querySelector('.rename-wrap')?.contains(ev.target)) {
        const w = row.querySelector('.rename-wrap')
        if (state.generating) { state.cancelled++; state.renaming = false; state.generating = false; w?.remove() }
        else { state.renaming = false; w?.remove() }
      }
    })
    return state
  }
  let wrap1
  const s1 = simulateOriginal(r1, 's1'), s2 = simulateOriginal(r2, 's2')
  // 绑定 wrap 引用
  const origRowAppend1 = r1.append.bind(r1)
  r1.append = (...cs) => { for (const c of cs) if (c.className?.includes('rename-wrap')) wrap1 = c; origRowAppend1(...cs) }

  const add = flow.win.addEventListener
  flow.win.addEventListener = (type, fn) => { add(type, fn); win.addEventListener(type, fn) }
  const {status, cleanup} = await hookFlow(t, flow, {importModule: async () => ({cr: () => router})})
  assert.equal(status, 'hooked')
  const btn1 = r1.querySelector('.kmpp-title-gen-btn'), btn2 = r2.querySelector('.kmpp-title-gen-btn')
  assert.ok(!btn1.className.includes('pin-btn'), '克隆后不残留置顶行为类名')
  assert.ok(btn1.className.includes('kmpp-title-gen-btn') && btn1.className.includes('ui-icon-btn'))

  await btn1.fire('click')
  await new Promise(r => setTimeout(r, 80))
  assert.equal(s1.generating, true, 's1 已打开输入框并开始转圈生成')
  assert.ok(wrap1.className.includes('generating'), '保留原版蓝色转圈样式类')
  assert.equal(wrap1.querySelector('.rename-input').readOnly, true)
  assert.equal(wrap1.querySelector('.rename-input').value, '')

  // 用户在 s1 转圈期间去点 s2 的 ✨（pointerdown 在外部）
  const externalPointer = {type: 'pointerdown', target: btn2, stopPropagation() { this.stopped = true }}
  winListeners.forEach(fn => fn(externalPointer)) // window 捕获阶段先执行拦截
  assert.equal(externalPointer.stopped, true, '外部点击被取消传播，原版 document 监听收不到')
  if (!externalPointer.stopped) docListeners.forEach(fn => fn(externalPointer))
  await btn2.fire('click')
  await new Promise(r => setTimeout(r, 80))
  assert.equal(s1.cancelled, 0, '点击第二个会话后 s1 未被取消')
  assert.equal(s2.generating, true, 's2 也在独立转圈生成')

  await new Promise(r => setTimeout(r, 500))
  assert.equal(s1.finished, 1, 's1 独立完成')
  assert.equal(s2.finished, 1, 's2 独立完成')
  assert.equal(s1.selected, '自定义标题 1')
  assert.equal(s2.selected, '自定义标题 2')
  assert.deepEqual(flow.originalCalls, [
    {id: 's1', data: {title: '自定义标题 1'}},
    {id: 's2', data: {title: '自定义标题 2'}},
  ])
  assert.equal(r1.querySelector('.rename-input'), null, 's1 完成后自动收起输入框')
  assert.equal(r2.querySelector('.rename-input'), null, 's2 完成后自动收起输入框')
  cleanup()
})

function makeWindow() {
  const listeners = new Map()
  return {
    location: {href: 'http://kap.test/'},
    addEventListener(type, fn) { listeners.set(type, [...(listeners.get(type) || []), fn]) },
    removeEventListener(type, fn) { listeners.set(type, (listeners.get(type) || []).filter(f => f !== fn)) },
    dispatchEvent(ev) { for (const fn of listeners.get(ev.type) || []) fn(ev); return true },
  }
}

function setupFlow(t, {prefs, onNet}) {
  const prevWin = globalThis.window
  const win = makeWindow()
  globalThis.window = win
  t.after(() => { globalThis.window = prevWin })
  const netModels = [], originalCalls = [], warnings = []
  const prevWarn = console.warn
  console.warn = (...a) => warnings.push(a.join(' '))
  t.after(() => { console.warn = prevWarn })
  const ctx = {
    assets: {readText: readSharedAsset},
    storage: {async get(k) { return k === 'preferences' ? structuredClone(prefs) : undefined }, async set() {}},
    core: {async request(action) {
      if (action === 'credentials.list') return {items: [{name: 'session-title-local', stored: true, usable: true}]}
      if (action === 'sessions.history') return {messages: [{role: 'user', text: '帮我起标题'}], hasMore: false}
      return {}
    }},
    net: {async fetch(url, init, opts) {
      const body = JSON.parse(init.body)
      if (body.action === 'initialize') return {status: 200, body: JSON.stringify({value: '1.12.0'})}
      netModels.push({model: body.model, signal: opts?.signal})
      const out = await onNet(body.model, netModels.length, opts?.signal)
      return {status: 200, body: JSON.stringify(out)}
    }},
  }
  const client = new class {
    http = {post: (id, data) => { originalCalls.push({id, data}) }}
    generateSessionTitle() { assert.equal(this, client); return '原版标题' }
    updateSession(id, data) { return this.http.post(id, data) }
  }()
  win.performance = {getEntriesByType: () => [{name: '/assets/shared.js'}]}
  return {win, ctx, netModels, originalCalls, warnings, client}
}

async function hookFlow(t, s, probeOptions) {
  const ready = Promise.withResolvers()
  s.win.addEventListener('kimipp-session-title-runtime-status', event => {
    if (event.detail !== 'checking') ready.resolve(event.detail)
  })
  const cleanup = await activate(s.ctx, {importModule: async () => ({cr: () => ({deviceApi: () => s.client})}), maxAttempts: 1, ...probeOptions})
  t.after(cleanup)
  return {status: await ready.promise, cleanup}
}

test('首选报错立即切备选 1 成功（不等超时），剩余备选不再调用', async t => {
  const order = []
  const s = setupFlow(t, {
    prefs: {model: 'prov-a/first', fallbackModels: ['prov-b/second', 'prov-c/third'], timeoutSec: 20},
    onNet: async model => {
      order.push(model)
      if (model.startsWith('prov-a')) return {error: '标题模型请求失败（HTTP 502）'}
      return {value: {title: '备选成功标题'}}
    },
  })
  assert.equal((await hookFlow(t, s)).status, 'hooked')
  const res = await s.client.generateSessionTitle('s1', {source: 'digest', force: true})
  assert.equal(res, '备选成功标题')
  assert.deepEqual(order, ['prov-a/first', 'prov-b/second'])
  assert.ok(s.warnings.some(w => w.includes('模型失败切换备选')))
})

test('首选与备选 1 都失败再切备选 2；全部失败才回退原版并进入冷却', async t => {
  const order = []
  const s = setupFlow(t, {
    prefs: {model: 'm1', fallbackModels: ['m2', 'm3'], timeoutSec: 20},
    onNet: async (model, n) => {
      order.push(model)
      if (n === 3) return {value: {title: '备选2成功'}}
      return {error: model + ' 挂了'}
    },
  })
  assert.equal((await hookFlow(t, s)).status, 'hooked')
  const r1 = await s.client.generateSessionTitle('s1', {source: 'digest', force: true})
  assert.equal(r1, '备选2成功')
  assert.deepEqual(order, ['m1', 'm2', 'm3'])

  const failOrder = []
  const s2 = setupFlow(t, {
    prefs: {model: 'm1', fallbackModels: ['m2', 'm3'], timeoutSec: 20},
    onNet: async model => { failOrder.push(model); return {error: model + ' 挂了'} },
  })
  assert.equal((await hookFlow(t, s2)).status, 'hooked')
  const r2 = await s2.client.generateSessionTitle('s1', {source: 'digest', force: true})
  assert.equal(r2, '原版标题')
  assert.deepEqual(failOrder, ['m1', 'm2', 'm3'])
  await s2.client.generateSessionTitle('s1', {source: 'digest', force: true})
  assert.equal(failOrder.length, 3, '全部失败后进入冷却，60 秒内不再调用自定义模型')
})

test('重复模型自动去重；单模型卡住达到超时上限后切换备选并取消前一个请求信号', {timeout: 15000}, async t => {
  const started = [], aborted = []
  const s = setupFlow(t, {
    prefs: {model: 'm1', fallbackModels: ['m1', 'm2'], timeoutSec: 5},
    onNet: async (model, n, signal) => {
      started.push(model)
      if (n === 1) {
        signal.addEventListener('abort', () => aborted.push(model))
        await new Promise(r => signal.addEventListener('abort', r, {once: true}))
      }
      return {value: {title: '超时备选成功'}}
    },
  })
  assert.equal((await hookFlow(t, s)).status, 'hooked')
  const res = await s.client.generateSessionTitle('s1', {source: 'digest', force: true})
  assert.equal(res, '超时备选成功')
  assert.deepEqual(started, ['m1', 'm2'], 'm1 在 fallbackModels 重复时不重试')
  assert.deepEqual(aborted, ['m1'], '超时后前一个模型请求收到 abort 取消信号')
})

test('兼容探测全部失败后保留原版，不挂载侧栏按钮，也不修改 fetch', async t => {
  const {doc, makeEl} = makeFakeDom()
  const {row} = makeRow(makeEl, 's1')
  doc.body.append(row)
  const s = setupFlow(t, {prefs: {model: 'm1'}, onNet: () => assert.fail('回退状态不请求核心')})
  const state = new Map(), retries = []
  s.ctx.storage.set = async (key, value) => state.set(key, value)
  s.win.document = doc
  const wrapper = () => 'X tools wrapper'
  s.win.fetch = wrapper
  const original = s.client.generateSessionTitle
  const {status} = await hookFlow(t, s, {
    importModule: async () => ({cr: () => ({deviceApi: () => null})}),
    sleep: async ms => { assert.equal(row.querySelector('.kmpp-title-gen-btn'), null); retries.push(ms) },
    retryMs: 1, maxAttempts: 3,
  })
  assert.deepEqual(retries, [1, 1])
  assert.equal(status, 'fallback')
  assert.equal(state.get('runtimeStatus'), 'fallback')
  assert.equal(s.win.fetch, wrapper)
  assert.equal(s.client.generateSessionTitle, original)
  assert.equal(await s.client.generateSessionTitle('s1', {source: 'digest', force: true}), '原版标题')
  assert.equal(row.querySelector('.kmpp-title-gen-btn'), null)
  assert.equal(s.netModels.length, 0)
})

test('停用中止待完成的探测，异步模块返回后不挂载', async t => {
  const s = setupFlow(t, {prefs: {model: 'm1'}, onNet: () => assert.fail('已停用')})
  const statuses = [], loading = Promise.withResolvers(), pending = Promise.withResolvers()
  s.win.addEventListener('kimipp-session-title-runtime-status', event => statuses.push(event.detail))
  const original = s.client.generateSessionTitle
  const cleanup = await activate(s.ctx, {importModule() { loading.resolve(); return pending.promise }, maxAttempts: 1})
  await loading.promise
  cleanup()
  pending.resolve({cr: () => ({deviceApi: () => s.client})})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(s.client.generateSessionTitle, original)
  assert.deepEqual(statuses, ['checking'])
})


test('1.9 路由只接管本地实例，保留远程、手改、写回、原生 fetch 与停用还原', async t => {
  const s = setupFlow(t, {prefs:{model:'m1'}, onNet:()=>({value:{title:'本地长标题'.repeat(8)}})})
  const remoteGenerate = () => '远端原版标题'
  const remote = {generateSessionTitle:remoteGenerate}
  const original = s.client.generateSessionTitle, originalUpdate = s.client.updateSession
  const fetch = s.win.fetch = () => '原 fetch'
  const api = {deviceApi: device => device ? remote : s.client, generateSessionTitle(id,options) {
    return this.deviceApi(id==='remote'?'remote-host':undefined).generateSessionTitle(id,options)
  }}
  function getter(){if(api===null)throw new Error('call initClientApi()');return api}
  let logs = 0
  const {status,cleanup} = await hookFlow(t,s,{importModule:async()=>({ez:getter,cr(message){logs++;return message}})})
  assert.equal(status,'hooked')
  assert.equal(await api.generateSessionTitle('remote',{source:'first_turn'}),'远端原版标题')
  assert.equal(s.netModels.length,0)
  s.client.updateSession('manual',{title:'手改保留'})
  assert.equal(await api.generateSessionTitle('manual',{source:'first_turn'}),'原版标题')
  const title = await api.generateSessionTitle('first',{source:'first_turn'})
  assert.equal(title,'本地长标题'.repeat(4))
  assert.deepEqual(s.originalCalls.at(-1),{id:'first',data:{title}})
  assert.equal(logs,0)
  assert.equal(s.win.fetch,fetch)
  cleanup()
  assert.equal(s.client.generateSessionTitle,original)
  assert.equal(s.client.updateSession,originalUpdate)
  assert.equal(remote.generateSessionTitle,remoteGenerate)
  assert.equal(s.win.fetch,fetch)
})
