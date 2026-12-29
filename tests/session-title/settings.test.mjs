import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {renderSettings} from '../../自定义模型标题/settings.js'

const readSharedAsset = async path => readFileSync(new URL('../../自定义模型标题/' + path, import.meta.url), 'utf8')

function makeElement(tag, doc) {
  const listeners = new Map()
  return {
    tag, ownerDocument: doc, children: [], dataset: {}, value: '', checked: false, disabled: false, textContent: '',
    append(...nodes) {
      for (const node of nodes) {
        if (!this.children.includes(node)) this.children.push(node)
        node.parentElement = this
      }
    },
    addEventListener(type, fn, opts) {
      if (!listeners.has(type)) listeners.set(type, [])
      listeners.get(type).push({fn, signal: opts?.signal})
    },
    removeEventListener(type, fn) {
      listeners.set(type, (listeners.get(type) || []).filter(x => x.fn !== fn))
    },
    async fire(type) {
      for (const item of [...(listeners.get(type) || [])]) {
        if (item.signal?.aborted) continue
        await item.fn({type, target: this})
      }
    },
    listenerCount() {
      return [...listeners.values()].reduce((sum, list) => sum + list.filter(x => !x.signal?.aborted).length, 0)
    },
    remove() {
      if (this.parentElement) this.parentElement.children = this.parentElement.children.filter(c => c !== this)
      this.removed = true
    },
    attachShadow() {
      const shadow = createShadowRoot(doc)
      this.shadowRoot = shadow
      return shadow
    },
  }
}

function createShadowRoot(doc) {
  const controls = {}
  for (const name of ['autoFirstTurn', 'timeoutSec']) {
    controls['input[name="' + name + '"]'] = makeElement('input', doc)
  }
  for (const name of ['model', 'fallbackModel1', 'fallbackModel2']) {
    controls['select[name="' + name + '"]'] = makeElement('select', doc)
  }
  controls.switch = controls['input[name="autoFirstTurn"]']
  controls.select = controls['select[name="model"]']
  controls.fallback1 = controls['select[name="fallbackModel1"]']
  controls.fallback2 = controls['select[name="fallbackModel2"]']
  controls.timeout = controls['input[name="timeoutSec"]']
  controls.buttons = makeElement('button', doc)
  controls.refresh = makeElement('button', doc)
  controls.saveOutput = makeElement('output', doc)
  controls.modelsOutput = makeElement('output', doc)
  const selectorMap = {
    'input[name="autoFirstTurn"]': controls.switch,
    'input[name="timeoutSec"]': controls.timeout,
    'select[name="model"]': controls.select,
    'select[name="fallbackModel1"]': controls.fallback1,
    'select[name="fallbackModel2"]': controls.fallback2,
    '#save-status': controls.saveOutput,
    '#models-status': controls.modelsOutput,
    '#refresh': controls.refresh,
    'button': controls.buttons,
  }
  const idMap = {refresh: controls.refresh, 'save-status': controls.saveOutput, 'models-status': controls.modelsOutput}
  return {
    controls,
    querySelector(sel) { return selectorMap[sel] || null },
    getElementById(id) { return idMap[id] || null },
  }
}

function createFakeDom() {
  const doc = {
    createElement(tag) { return makeElement(tag, doc) },
  }
  return doc
}

async function settle(ms = 20) {
  await new Promise(resolve => setTimeout(resolve, ms))
}

function setupSettings(t, {initialPrefs, netImpl, failSet = false, mismatchRead = false} = {}) {
  const prevWindow = globalThis.window
  const prevCustomEvent = globalThis.CustomEvent
  const events = []
  const listeners = new Map()
  globalThis.CustomEvent = class CustomEvent {
    constructor(type, init = {}) { this.type = type; this.detail = init.detail }
  }
  globalThis.window = {
    dispatchEvent(event) {
      events.push(event)
      for (const fn of [...listeners.keys()]) {
        if (listeners.get(fn) === event.type) fn(event)
      }
      return true
    },
    addEventListener(type, fn) { listeners.set(fn, type) },
    removeEventListener(type, fn) { listeners.delete(fn) },
  }
  t.after(() => { globalThis.window = prevWindow; globalThis.CustomEvent = prevCustomEvent })

  const store = new Map()
  if (initialPrefs !== undefined) store.set('preferences', structuredClone(initialPrefs))
  const setCalls = [], netCalls = []
  let locked = false
  const ctx = {
    assets: {readText: readSharedAsset},
    storage: {
      async get(key) {
        const value = store.has(key) ? structuredClone(store.get(key)) : undefined
        if (mismatchRead && mismatchRead.pending) return {...value, model: 'wrong-model'}
        return value
      },
      async set(key, value) {
        setCalls.push(structuredClone(value))
        if (failSet) throw Error('存储配额不足')
        if (mismatchRead) {
          store.set(key, {...value, model: 'wrong-model'})
          mismatchRead.pending = true
          return
        }
        store.set(key, structuredClone(value))
      },
    },
    core: {
      async request(action) {
        if (action === 'credentials.list') return {items: [{name: 'session-title-local', stored: true, usable: true}]}
        if (action === 'credentials.save') return {ok: true}
        throw Error('unexpected core action ' + action)
      },
    },
    net: {
      async fetch(url, init, opts) {
        const payload = JSON.parse(init.body)
        netCalls.push({url, init, opts, payload})
        if (netImpl) return netImpl(payload, {netCalls})
        return {status: 200, body: JSON.stringify({value: payload.action === 'initialize' ? '1.12.0' : {models: [{id: 'm1', label: '模型一'}, {id: 'm2', label: '模型二'}]}})}
      },
    },
  }
  return {ctx, store, setCalls, netCalls, events}
}

test('初始 preferences 渲染到开关与模型下拉，并自动加载核心 models 填充选项', async t => {
  const s = setupSettings(t, {initialPrefs: {autoFirstTurn: false, model: 'm2'}})
  const doc = createFakeDom()
  const mount = doc.createElement('div')
  const cleanup = await renderSettings(s.ctx, mount)
  t.after(cleanup)
  await settle()

  const host = mount.children[0]
  assert.ok(host && host.shadowRoot, '已挂载 Shadow DOM')
  const root = host.shadowRoot
  assert.equal(root.controls.switch.checked, false)
  assert.equal(root.controls.select.value, 'm2')
  const options = root.controls.select.children.map(o => ({value: o.value, text: o.textContent}))
  assert.ok(options.some(o => o.value === 'm1' && o.text.includes('模型一')))
  assert.ok(options.some(o => o.value === 'm2'))
  assert.ok(root.controls.modelsOutput.value.includes('2 个可用自定义模型'))
  assert.ok(s.netCalls.some(c => c.payload.action === 'models' && c.init.credential === 'session-title-local'))
})

test('切换 autoFirstTurn 开关保存到 storage、广播事件并在 output 提示已保存', async t => {
  const s = setupSettings(t, {initialPrefs: {autoFirstTurn: true, model: 'm1'}})
  const doc = createFakeDom()
  const mount = doc.createElement('div')
  const cleanup = await renderSettings(s.ctx, mount)
  t.after(cleanup)
  await settle()

  const sw = mount.children[0].shadowRoot.controls.switch
  sw.checked = false
  await sw.fire('change')
  await settle()

  assert.equal(s.store.get('preferences').autoFirstTurn, false)
  assert.equal(s.setCalls.length, 1)
  assert.equal(s.events.length, 1)
  assert.equal(s.events[0].type, 'kimipp-session-title-settings')
  assert.equal(s.events[0].detail.autoFirstTurn, false)
  assert.equal(mount.children[0].shadowRoot.controls.saveOutput.value, '已保存，立即生效')
})

test('保存失败时恢复控件原值、显示失败原因且不派发成功事件', async t => {
  const s = setupSettings(t, {initialPrefs: {autoFirstTurn: true, model: 'm1'}, failSet: true})
  const doc = createFakeDom()
  const mount = doc.createElement('div')
  const cleanup = await renderSettings(s.ctx, mount)
  t.after(cleanup)
  await settle()

  const root = mount.children[0].shadowRoot
  root.controls.switch.checked = false
  await root.controls.switch.fire('change')
  await settle()

  assert.equal(root.controls.switch.checked, true, '失败后开关恢复原值 true')
  assert.ok(root.controls.saveOutput.value.includes('保存失败'))
  assert.ok(root.controls.saveOutput.value.includes('存储配额不足'))
  assert.equal(s.events.length, 0)
  assert.equal(s.store.get('preferences').autoFirstTurn, true)
})

test('核心不可用或版本低于 1.12 时给出更新引导且不抛异常，清理函数移除 DOM 并中止请求', async t => {
  const oldCore = setupSettings(t, {
    netImpl: payload => payload.action === 'initialize'
      ? {status: 200, body: JSON.stringify({value: '1.11.0'})}
      : {status: 200, body: JSON.stringify({value: {models: []}})},
  })
  const doc = createFakeDom()
  const mount = doc.createElement('div')
  const cleanup = await renderSettings(oldCore.ctx, mount)
  await settle()
  const host = mount.children[0]
  const root = host.shadowRoot
  assert.ok(root.controls.modelsOutput.value.includes('更新公共核心.vbs'))
  assert.equal(root.controls.switch.disabled, false)

  cleanup()
  assert.equal(mount.children.length, 0, '清理后移除挂载 DOM')
  assert.equal(root.controls.switch.listenerCount(), 0, 'abort 信号后监听器不再触发')
  await root.controls.switch.fire('change')
  assert.equal(oldCore.setCalls.length, 0, '清理后控件操作不再保存')

  const offline = setupSettings(t, {netImpl: () => { throw new TypeError('fetch failed') }})
  const mount2 = doc.createElement('div')
  const cleanup2 = await renderSettings(offline.ctx, mount2)
  t.after(cleanup2)
  await settle()
  assert.ok(mount2.children[0].shadowRoot.controls.modelsOutput.value.includes('更新公共核心.vbs'))
  assert.ok(mount2.children[0].shadowRoot.controls.modelsOutput.value.includes('启用公共核心.vbs') || mount2.children[0].shadowRoot.controls.modelsOutput.value.includes('公共增强核心'))
})

test('备选模型下拉与超时秒数：默认 20 秒、保存、外部同步、非法值与失败回滚', async t => {
  const s = setupSettings(t, {initialPrefs: {autoFirstTurn: true, model: 'm1', timeoutSec: 15}})
  const doc = createFakeDom()
  const mount = doc.createElement('div')
  const cleanup = await renderSettings(s.ctx, mount)
  t.after(cleanup)
  await settle()
  const c = mount.children[0].shadowRoot.controls
  assert.equal(c.timeout.value, '15')
  assert.deepEqual([c.fallback1.value, c.fallback2.value], ['', ''])
  assert.ok(c.fallback1.children.some(o => o.value === '') && c.fallback1.children.some(o => o.value === 'm2'))

  c.fallback1.value = 'm2'
  await c.fallback1.fire('change')
  await settle()
  assert.deepEqual(s.store.get('preferences').fallbackModels, ['m2', ''])
  assert.equal(s.store.get('preferences').timeoutSec, 15, '保存备选模型时保留已有 timeoutSec')

  c.timeout.value = '30'
  await c.timeout.fire('change')
  await settle()
  assert.equal(s.store.get('preferences').timeoutSec, 30)
  assert.equal(c.timeout.value, '30')

  c.timeout.value = '31'
  await c.timeout.fire('change')
  assert.equal(s.store.get('preferences').timeoutSec, 30, '超过代理 30s 上限不写入 storage')
  assert.equal(c.timeout.value, '30')
  assert.ok(c.saveOutput.value.includes('5–30'))

  s.winDispatch?.()
  s.events.length = 0
  c.fallback2.value = 'm1'
  await c.fallback2.fire('change')
  await settle()
  assert.deepEqual(s.store.get('preferences').fallbackModels, ['m2', 'm1'])
  assert.equal(s.events.length, 1)

  const sFail = setupSettings(t, {initialPrefs: {autoFirstTurn: true, model: 'm1', fallbackModels: ['m2', ''], timeoutSec: 20}, failSet: true})
  const m2 = doc.createElement('div')
  const c2Cleanup = await renderSettings(sFail.ctx, m2)
  t.after(c2Cleanup)
  await settle()
  const fc = m2.children[0].shadowRoot.controls
  fc.timeout.value = '8'
  await fc.timeout.fire('change')
  await settle()
  assert.equal(fc.timeout.value, '20', '超时保存失败恢复原值')
  fc.fallback1.value = ''
  await fc.fallback1.fire('change')
  await settle()
  assert.equal(fc.fallback1.value, 'm2', '备选保存失败恢复原值')
})
