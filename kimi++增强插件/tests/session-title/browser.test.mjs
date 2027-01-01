import test from 'node:test'
import {readFileSync} from 'node:fs'
import {runPanel} from '../../../工程工具/验证组件/panel_browser.mjs'

const clientFixture = `
let api = null
export let logCalls = 0
export const local = {http: {post() {}}, generateSessionTitle: () => '原版标题', updateSession() {}}
export const ready = () => { api = {deviceApi: () => local} }
function je(){if(api===null)throw new Error('[@moonshot-ai/app-client] client api not initialized — call initClientApi() at app bootstrap');return api}
export {je as ez}
export function cr(message, ...extra) { logCalls++ }
`

async function run(activate, hooked) {
  const check = (ok, why) => { if (!ok) throw Error(why) }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function until(read, why) {
    for (let i = 0; i < 130; i++) {
      const value = read()
      if (value) return value
      await pause(20)
    }
    throw Error(why)
  }
  const preload = document.createElement('link')
  preload.rel = 'modulepreload'; preload.href = '/assets/client.js'; document.head.append(preload)
  const client = await import(preload.href)
  const originalGenerate = client.local.generateSessionTitle, originalFetch = window.fetch
  if (hooked) client.ready()
  const sharedSource = await (await fetch('/core.mjs')).text()
  const hookSource = await (await fetch('/client-hook.mjs')).text()
  const formSource = await (await fetch('/settings.mjs')).text()
  const moduleSource = formSource.replace('export async function renderSettings', 'async function originalSettings') +
    '; export const renderSettings = (...args) => window.trackTitleForm(originalSettings,...args)'
  const settingsUrl = URL.createObjectURL(new Blob([await (await fetch('/settings.js')).text()], {type: 'text/javascript'}))
  const {renderSettings} = await import(settingsUrl)
  URL.revokeObjectURL(settingsUrl)
  const store = new Map(), netCalls = []
  let entry, host, close, reopen, cleanup, reads = 0, assetGate, statusGate, formGate, netGate, lateCleanup = 0, mounts = 0
  window.trackTitleForm = async (render, ctx, mount, signal) => {
    const gate = signal && formGate
    const release = await render(ctx,mount,signal)
    if (gate) { await gate.promise; return () => { lateCleanup++; release?.() } }
    return release
  }
  const ctx = {
    onDispose(fn) { cleanup = fn },
    assets: {async readText(path) {
      if (path === 'assets/core.mjs') return sharedSource
      if (path === 'assets/client-hook.mjs') return hookSource
      check(path === 'assets/settings.mjs', 'bad asset ' + path)
      reads++
      return assetGate ? assetGate.promise : moduleSource
    }},
    entry: {add(item) {
      check(item.id === 'settings' && item.title === '自定义模型标题设置' && item.icon, '入口定义')
      entry = item
      return {dispose() { entry = null }}
    }},
    rightPanel: {mount({title, width, render}) {
      check(title === '自定义模型标题设置' && width === 420, '右栏定义')
      mounts++
      host = document.createElement('div'); host.hidden = true; host.style.cssText = 'height:260px;width:292px'
      document.getElementById('app').append(host)
      const release = render(host)
      close = () => { host.hidden = true }
      reopen = () => { host.hidden = false }
      return {open: reopen, dispose() {release();host.remove()}}
    }},
    storage: {
      async get(k) { if (statusGate && k === 'runtimeStatus') return statusGate.promise; return store.get(k) },
      async set(k, v) { store.set(k, structuredClone(v)) },
    },
    core: {async request(action) {
      check(action === 'credentials.list', '模型列表只读取凭据')
      return {items: [{name: 'session-title-local', stored: true, usable: true}]}
    }},
    net: {async fetch(url, init, {signal}) {
      const body = JSON.parse(init.body)
      check(url === 'http://127.0.0.1:48177/v1/session-title' && init.credential === 'session-title-local', '隔离标题请求')
      netCalls.push({body, signal})
      if (body.action === 'models' && netGate) {
        const request = netGate; netGate = null; request.signal = signal; return request.promise
      }
      return {status: 200, body: JSON.stringify({value: body.action === 'initialize' ? '1.13.2' : {models: [{id: 'm1', label: '模型一'}, {id: 'm2', label: '模型二'}]}})}
    }},
  }
  const unprivileged = await activate({...ctx, entry: undefined}, {maxAttempts: 1})
  check(mounts === 0 && !entry, '能力缺失不占用右栏')
  unprivileged()
  const dispose = await activate(ctx, {maxAttempts: 1})
  await until(() => store.get('runtimeStatus') === (hooked ? 'hooked' : 'fallback'), '接管状态未就绪')
  check(client.logCalls === 0 && window.fetch === originalFetch, '未触发日志且 fetch 身份保留')
  check((client.local.generateSessionTitle !== originalGenerate) === hooked, '仅接管识别出的本地客户端')
  check(mounts === 1 && entry && host.hidden && reads === 0 && netCalls.length === 0 && !host.querySelector('section'), '激活隐藏零设置请求')
  const shadow = () => host.querySelector('section')?.shadowRoot
  const loaded = () => until(() => shadow()?.querySelector('#models-status').value.includes('2 个可用') && shadow(), '模型列表未加载')
  const field = (form, name) => form.querySelector('[name=' + name + ']')
  async function change(form, name, value, saved) {
    const input = field(form, name)
    input.value = value; input.dispatchEvent(new Event('change'))
    if (saved) await until(saved, '设置项未保存: ' + name)
  }
  assetGate = Promise.withResolvers(); entry.open()
  await until(() => reads === 1, '加载共享资源')
  assetGate.reject(Error('temporary asset failure')); assetGate = null
  const retry = await until(() => host.querySelector('button'), '可见的加载错误可重试')
  retry.click()
  let form = await loaded()
  check(reads === 2 && form.querySelector('#runtime-status').textContent.includes(hooked ? '已接管' : '已回退'), '右栏展示真实接管状态')
  entry.open(); entry.open(); await pause(30)
  check(shadow() === form && host.querySelectorAll('section').length === 1, '重复点击只挂载一次')
  const status = form.querySelector('#runtime-status')
  check(status.tagName === 'OUTPUT' && status.getAttribute('role') === 'status', '接管状态只读')
  const tip = form.querySelector('.tip'), numInput = field(form, 'timeoutSec')
  check(tip.textContent.includes('建议不超过 30 秒') && numInput.max === '30' && numInput.min === '5', '超时范围及提示')
  check(tip.getBoundingClientRect().right <= host.getBoundingClientRect().right, '窄栏提示无横向裁切')
  await change(form, 'timeoutSec', '45')
  check(!store.has('preferences') && form.querySelector('#save-status').value.includes('5–30'), '越界超时不保存')
  await change(form, 'timeoutSec', '28', () => store.get('preferences')?.timeoutSec === 28)
  await change(form, 'model', 'm1', () => store.get('preferences')?.model === 'm1')
  await change(form, 'fallbackModel1', 'm2', () => store.get('preferences')?.fallbackModels?.[0] === 'm2')

  const managed = document.createElement('div')
  document.getElementById('app').append(managed)
  const releaseManaged = await renderSettings(ctx, managed), old = managed.firstElementChild.shadowRoot
  await until(() => old.querySelector('#models-status').value.includes('2 个可用'), '旧入口加载模型')
  check(field(old, 'timeoutSec').value === '28' && field(old, 'model').value === 'm1' && field(old, 'fallbackModel1').value === 'm2', '旧入口回读右栏配置')
  await change(old, 'fallbackModel2', 'm1', () => field(form, 'fallbackModel2').value === 'm1')
  await change(old, 'timeoutSec', '13', () => field(form, 'timeoutSec').value === '13')
  releaseManaged()

  const delayed = netGate = Promise.withResolvers()
  form.querySelector('#refresh').click()
  await until(() => delayed.signal, '手动刷新模型')
  close(); reopen()
  await until(() => delayed.signal.aborted && shadow() && shadow() !== form, '快速关闭切回取消过期请求')
  netGate = null
  delayed.resolve({status: 200, body: JSON.stringify({value: {models: []}})})
  form = await loaded()
  check(field(form, 'timeoutSec').value === '13' && field(form, 'fallbackModel2').value === 'm1', '切回保留保存值')

  close(); await pause(30)
  const defer = formGate = Promise.withResolvers()
  reopen(); await loaded(); close(); await pause(30)
  check(!shadow(), '清理函数未返回时关闭立即清空旧表单')
  formGate = null; reopen(); form = await loaded()
  defer.resolve(); await until(() => lateCleanup === 1, '晚到清理执行一次')
  check(shadow() === form, '晚到清理不影响新一轮')
  close(); await pause(30)
  const read = statusGate = Promise.withResolvers()
  reopen(); await until(() => shadow()?.querySelector('#refresh').disabled, '表单正等待读取状态')
  cleanup(); dispose()
  const calls = netCalls.length
  read.resolve('hooked'); await pause(50)
  check(!host.isConnected && !managed.children.length && !entry && netCalls.length === calls && lateCleanup === 1, '读取时停用释放全部设置资源')
  check(client.local.generateSessionTitle === originalGenerate && window.fetch === originalFetch, '停用还原本地方法和 fetch 身份')
}

for (const hooked of [true, false]) {
  test('自定义模型标题右栏与设置页 · ' + (hooked ? '1.9 接管' : '回退原版'), async t => {
    const read = f => readFileSync(new URL('../../自定义模型标题/' + f, import.meta.url))
    const scenario = `const run = ${run}; export default activate => run(activate, ${hooked});`
    await runPanel(t, 'session-title-' + (hooked ? 'hooked' : 'fallback'), read('renderer.js'), scenario, [
      ['/core.mjs', read('assets/core.mjs')], ['/client-hook.mjs', read('assets/client-hook.mjs')],
      ['/settings.js', read('settings.js')], ['/settings.mjs', read('assets/settings.mjs')], ['/assets/client.js', clientFixture],
    ])
  })
}
