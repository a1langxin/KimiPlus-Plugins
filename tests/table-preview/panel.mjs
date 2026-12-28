export default async function run(activate, plugin) {
  function assert(cond, msg) { if (!cond) throw new Error(msg) }
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
  const app = document.querySelector('#app')
  app.innerHTML = ''

  const written = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async text => { written.push(String(text)) } },
  })

  function addTable(parent, head, rows, cls = '') {
    const wrapper = document.createElement('div')
    wrapper.className = 'table-node-wrapper'
    if (cls) wrapper.classList.add(cls)
    const table = document.createElement('table')
    table.className = 'table-node'
    table.innerHTML = `<thead><tr>${head.map((h, i) => `<th class="${i === 1 ? 'text-right' : 'text-left'}">${h}</th>`).join('')}</tr></thead>` +
      `<tbody>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('')}</tbody>`
    const actions = document.createElement('div')
    actions.className = 'md-table-actions'
    actions.innerHTML = '<button>官方展开</button><button>官方复制</button>'
    wrapper.append(table)
    parent.append(wrapper, actions)
    return { wrapper, table, actions }
  }

  function makeBlock(id, tables) {
    const block = document.createElement('div')
    block.className = 'a-msg'
    block.style.marginBottom = '40px'
    block.innerHTML = `<div class="markdown-renderer"><div class="node-slot"><div class="node-content" data-block="${id}"></div></div></div>`
    const content = block.querySelector('.node-content')
    const items = tables.map(([head, rows, cls]) => addTable(content, head, rows, cls))
    app.appendChild(block)
    return { block, content, items }
  }

  const b1 = makeBlock('b1', [
    [['名称', '说明', '右'], [['Alpha', '含 a | b 与<br>换行', '10'], ['Beta', '普通说明文字', '20']]],
    [['项目', '值'], [['X', '1'], ['Y', '2']], 'md-table-wide'],
  ])
  const b2 = makeBlock('b2', [[['城市', '人口'], [['杭州', '1200'], ['苏州', '1200']]]])
  const codeBox = document.createElement('div')
  codeBox.className = 'markdown-code-preview'
  b1.content.appendChild(codeBox)
  addTable(codeBox, ['代码表'], [['忽略']])

  const disposables = []
  const ctx = {
    onDispose(fn) { disposables.push(fn) },
    ui: {
      decorate(_slot, decorator) {
        const blocks = [...document.querySelectorAll('.u-turn, .a-msg')]
        const handles = blocks.map(block => ({ block, handle: decorator(block, { role: 'assistant', slot: 'message', open: true, streaming: false, revision: 0 }) }))
        const record = { handles, disposed: false }
        disposables.push(() => {
          if (record.disposed) return
          record.disposed = true
          for (const item of handles) item.handle?.dispose?.()
        })
        return { dispose: disposables[disposables.length - 1] }
      },
    },
  }

  const cleanup1 = activate(ctx)
  await sleep(60)
  const late = addTable(b2.content, ['晚到列', '值'], [['L1', 'late | ok']])
  setTimeout(() => {
    const extra = document.createElement('div')
    extra.className = 'md-table-actions'
    extra.textContent = '晚到官方按钮'
    b2.content.appendChild(extra)
  }, 100)
  await sleep(250)

  const toolbars = [...document.querySelectorAll('.kpt-toolbar')]
  assert(toolbars.length === 4, `工具条数量应为 4，实际 ${toolbars.length}`)
  assert(codeBox.querySelectorAll('.kpt-toolbar').length === 0, '代码预览内表格不应挂工具条')
  for (const item of [...b1.items, ...b2.items, { wrapper: late.wrapper }]) {
    const bar = item.wrapper.previousElementSibling
    assert(bar?.classList.contains('kpt-toolbar'), '工具条应位于 wrapper 上方外侧兄弟位置')
    const copy = bar.querySelector('.kpt-copy-btn')
    const preview = bar.querySelector('.kpt-preview-btn')
    assert(copy.querySelector('svg') && preview.querySelector('svg'), '工具条按钮必须为 SVG 图标')
    assert(!bar.textContent.trim(), `工具条不应显示文字，实际为 ${bar.textContent}`)
    const wr = item.wrapper.getBoundingClientRect()
    const br = bar.getBoundingClientRect()
    assert(br.bottom <= wr.top + 1 && wr.top - br.bottom < 12, `工具条应在表格上方且不遮挡表格: br.bottom=${br.bottom} wr.top=${wr.top}`)
    assert(Math.abs(br.right - wr.right) <= 2, `工具条应与表格右对齐: br.right=${br.right} wr.right=${wr.right}`)
    assert(preview.getBoundingClientRect().left > copy.getBoundingClientRect().left, '复制图标在左、预览图标在右')
  }
  const t1 = b1.items[0].wrapper.previousElementSibling.getBoundingClientRect()
  const t2 = b2.items[0].wrapper.previousElementSibling.getBoundingClientRect()
  assert(Math.abs(t1.top - t2.top) > 20, '不同表格的工具条不应叠在一起')

  for (const actions of document.querySelectorAll('.md-table-actions')) {
    assert(getComputedStyle(actions).display === 'none', '原生 .md-table-actions 应隐藏')
  }

  const previewBtn1 = b1.items[0].wrapper.previousElementSibling.querySelector('.kpt-preview-btn')
  const mdDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  previewBtn1.dispatchEvent(mdDown)
  assert(mdDown.defaultPrevented, '按钮 mousedown 应 preventDefault')
  previewBtn1.click()
  await sleep(40)
  let dialog = document.querySelector('dialog.kpt-dialog[open]')
  assert(dialog, '点击表格预览后应打开 modal dialog')
  assert(document.querySelectorAll('dialog').length === 1, '同时只允许一个 dialog')
  assert(getComputedStyle(dialog, '::backdrop').backgroundColor !== 'rgba(0, 0, 0, 0)', 'dialog 应有遮罩')
  const th = dialog.querySelector('thead th')
  const td = dialog.querySelector('tbody td')
  assert(th && getComputedStyle(th).position === 'sticky', '表头应 sticky')
  assert(td && getComputedStyle(td).maxWidth !== '36cqi' && getComputedStyle(td).maxWidth === '520px', `单元格 max-width 不应受 36cqi 限制: ${getComputedStyle(td).maxWidth}`)
  assert(dialog.textContent.includes('Alpha') && dialog.textContent.includes('Beta') && !dialog.querySelector('button:not(.kpt-close)'), '预览表格内容正确且无残留按钮')

  b1.items[1].wrapper.previousElementSibling.querySelector('.kpt-preview-btn').click()
  await sleep(30)
  dialog = document.querySelector('dialog.kpt-dialog[open]')
  assert(document.querySelectorAll('dialog').length === 1 && dialog.textContent.includes('项目'), '切换预览只保留一个弹窗且内容更新')

  const dr = dialog.getBoundingClientRect()
  dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: Math.max(0, dr.left - 10), clientY: Math.max(0, dr.top - 10) }))
  await sleep(20)
  assert(!document.querySelector('dialog'), '点击遮罩应关闭并移除 dialog')

  b2.items[0].wrapper.previousElementSibling.querySelector('.kpt-preview-btn').click()
  await sleep(20)
  dialog = document.querySelector('dialog.kpt-dialog[open]')
  assert(!dialog.querySelector('.kpt-copy-md, .kpt-copy-tsv') && dialog.querySelector('.kpt-close'), '弹窗右上角只保留关闭按钮，不含复制按钮')
  dialog.close()
  for (let i = 0; i < 30 && document.querySelector('dialog'); i++) await sleep(20)
  assert(!document.querySelector('dialog'), '原生 close 应移除 dialog')

  const copyBtn2 = b2.items[0].wrapper.previousElementSibling.querySelector('.kpt-copy-btn')
  copyBtn2.click()
  await sleep(20)
  const copied = written.at(-1)
  assert(copied === '| 城市 | 人口 |\n| :--- | ---: |\n| 杭州 | 1200 |\n| 苏州 | 1200 |', `工具条复制 Markdown 内容不符: ${copied}`)
  assert(copyBtn2.innerHTML.includes('#16a34a'), '复制成功应短暂显示对勾图标')
  await sleep(1500)
  assert(copyBtn2.querySelector('rect'), '复制按钮 1.4 秒后恢复复制图标')

  b1.items[0].wrapper.previousElementSibling.querySelector('.kpt-preview-btn').click()
  await sleep(20)
  assert(document.querySelector('dialog[open]'), '清理前打开弹窗用于验证清理')
  cleanup1()
  await sleep(30)
  assert(document.querySelectorAll('.kpt-toolbar').length === 0, '清理后工具条全部移除')
  assert(document.querySelectorAll('style[data-ekdp-owned]').length === 0, '清理后插件 style 移除')
  assert(document.querySelectorAll('dialog').length === 0, '清理后打开的 dialog 关闭移除')
  assert(getComputedStyle(document.querySelector('.md-table-actions')).display !== 'none', '清理后原生按钮恢复显示')

  const cleanup2 = activate(ctx)
  await sleep(50)
  b2.items[0].wrapper.previousElementSibling.querySelector('.kpt-preview-btn').click()
  await sleep(30)
  assert(document.querySelectorAll('.kpt-toolbar').length === 4 && document.querySelector('dialog[open]'), '重新激活后恢复工具条并保留预览弹窗供截图')
  void plugin
}
