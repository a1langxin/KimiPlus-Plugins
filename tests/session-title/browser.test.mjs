import test from 'node:test'
import {readFileSync} from 'node:fs'
import {runPanel} from '../../工程工具/panel_browser.mjs'

const scenario = `
export default async function run(activate, plugin) {
  const sharedSource = await (await fetch('/core.mjs')).text()
  const settingsUrl = URL.createObjectURL(new Blob([await (await fetch('/settings.js')).text()], {type: 'text/javascript'}))
  const {renderSettings} = await import(settingsUrl)
  const store = new Map()
  const netCalls = []
  const ctx = {
    assets: {readText: async p => { if (p !== 'assets/core.mjs') throw new Error('bad asset ' + p); return sharedSource }},
    storage: {
      async get(k) { return store.get(k) },
      async set(k, v) { store.set(k, structuredClone(v)) },
    },
    core: {async request(action) {
      if (action === 'credentials.list') return {items: [{name: 'session-title-local', stored: true, usable: true}]}
      return {ok: true}
    }},
    net: {async fetch(url, init) {
      const body = JSON.parse(init.body)
      netCalls.push({url, credential: init.credential, body})
      return {status: 200, body: JSON.stringify({value: body.action === 'initialize' ? '1.12.0' : {models: [{id: 'm1', label: '模型一'}, {id: 'm2', label: '模型二'}]}})}
    }},
  }
  const mount = document.createElement('div')
  document.getElementById('app').append(mount)
  const dispose = await renderSettings(ctx, mount)
  const shadow = mount.firstElementChild.shadowRoot
  const tip = shadow.querySelector('.tip').textContent
  const numInput = shadow.querySelector('input[name="timeoutSec"]')
  if (!tip.includes('建议不超过 30 秒') || tip.includes('60 秒')) throw new Error('tooltip mismatch: ' + tip)
  if (numInput.max !== '30' || numInput.min !== '5') throw new Error('bounds mismatch: ' + numInput.min + '-' + numInput.max)
  numInput.value = '45'
  numInput.dispatchEvent(new Event('change'))
  await new Promise(r => setTimeout(r, 80))
  if (store.has('preferences')) throw new Error('45s should not be saved')
  if (!shadow.querySelector('#save-status').value.includes('5–30')) throw new Error('missing 5–30 error hint')
  numInput.value = '28'
  numInput.dispatchEvent(new Event('change'))
  await new Promise(r => setTimeout(r, 80))
  if (store.get('preferences')?.timeoutSec !== 28) throw new Error('28s should be saved')
  const options = shadow.querySelector('select[name="model"]').children
  if (options.length < 3) throw new Error('models not loaded via shared bridge: ' + options.length)
  dispose()
  if (mount.children.length !== 0) throw new Error('cleanup failed')
}
`

test('自定义模型标题设置页 · 浏览器 Blob 加载共享模块与 30 秒超时上限', async t => {
  const read = f => readFileSync(new URL(f, import.meta.url))
  await runPanel(t, 'session-title-settings', read('../../自定义模型标题/renderer.js'), scenario, [
    ['/core.mjs', read('../../自定义模型标题/assets/core.mjs')],
    ['/settings.js', read('../../自定义模型标题/settings.js')],
  ])
})
