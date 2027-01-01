import test from 'node:test'
import {readFileSync} from 'node:fs'
import {runPanel} from '../../../工程工具/验证组件/panel_browser.mjs'

test('表格预览 · 安装入口浏览器交互', async t => {
  const read = file => readFileSync(new URL(file, import.meta.url))
  await runPanel(t, 'table-preview', read('../../表格预览/renderer.js'), read('./panel.mjs'))
})
