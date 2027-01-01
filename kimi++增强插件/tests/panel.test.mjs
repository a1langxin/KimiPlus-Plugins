import test from 'node:test'
import {readFileSync} from 'node:fs'
import {runPanel} from '../../工程工具/验证组件/panel_browser.mjs'

test('聊天图片内联预览 · 安装入口浏览器交互', async t => {
  const read = file => readFileSync(new URL(file, import.meta.url))
  await runPanel(t, 'image-preview', read('../聊天图片内联预览/renderer.js'), read('./image-preview/panel.mjs'), [
    ['/assets/renamed-desktop.js', read('./desktop.mjs')],
    ['/assets/current-desktop.js', read('./image-preview/desktop.mjs')],
  ])
})
