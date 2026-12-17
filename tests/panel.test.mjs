import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runPanel} from '../工程工具/panel_browser.mjs'

const plugins = new Map([
  ['image-preview', '聊天图片内联预览'],
  ['models', '模型管理'],
  ['skills', '技能'],
])
const selected = process.env.SUITE_PANEL
if (selected) assert.ok(plugins.has(selected), `未知面板 ${selected}`)

for (const [id, folder] of plugins) {
  if (selected && selected !== id) continue
  test(`${folder} · 安装入口浏览器交互`, async t => {
    const read = file => readFileSync(new URL(file, import.meta.url))
    const modules = ['skills', 'image-preview'].includes(id) ? [['/assets/renamed-desktop.js', read('./desktop.mjs')]] : []
    await runPanel(t, id, read(`../${folder}/renderer.js`), read(`./${id}/panel.mjs`), modules)
  })
}
