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
  const background = document.createElement('button')
  background.textContent = '背景按钮'
  background.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647'
  app.append(background)
  const hostAttributes = app.outerHTML.slice(0, app.outerHTML.indexOf('>') + 1)
  let hostKeys = 0
  window.addEventListener('keydown', () => hostKeys++)
  const key = (name, shiftKey = false) => document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:name, shiftKey, bubbles:true, cancelable:true}))
  const click = (node, clientX = 0, clientY = 0, start = node) => {
    start.dispatchEvent(new PointerEvent('pointerdown', {clientX, clientY, button:0, bubbles:true, cancelable:true}))
    node.dispatchEvent(new MouseEvent('click', {clientX, clientY, bubbles:true, cancelable:true}))
  }
  const overlay = () => document.querySelector('.kpt-overlay:popover-open')
  const panel = () => document.querySelector('.kpt-dialog')
  previewBtn1.click()
  await sleep(40)
  let dialog = panel()
  assert(overlay()?.contains(dialog) && !document.querySelector('dialog:modal'), '预览应使用顶层 popover，避免触发原生模态')
  assert(dialog.getAttribute('role') === 'dialog' && dialog.getAttribute('aria-modal') === 'true' && dialog.querySelector(`#${dialog.getAttribute('aria-labelledby')}`)?.textContent === '表格预览', '主路径应有可读的模态对话框语义')
  assert(document.elementFromPoint(2, 2) === overlay(), '遮罩须在宿主高层级控件之上')
  assert(app.outerHTML.startsWith(hostAttributes) && !document.body.inert && !app.inert && !app.hasAttribute('aria-hidden'), '开启预览不应更改宿主背景属性')
  const close = dialog.querySelector('.kpt-close')
  const scroll = dialog.querySelector('.kpt-scroll')
  assert(document.activeElement === close, '打开时焦点进入预览')
  key('Tab')
  assert(document.activeElement === scroll && scroll.tabIndex === 0, 'Tab 可进入滚动区')
  key('Tab')
  assert(document.activeElement === close, 'Tab 应从滚动区回到关闭按钮')
  key('Tab', true)
  background.focus()
  assert(document.activeElement === scroll, '反向 Tab 和宿主抢焦点均应留在预览')
  assert(key('ArrowDown') && key('c') && hostKeys === 0, '键盘默认滚动和复制可继续，宿主不应收到预览内快捷键')
  const hostModal = document.createElement('dialog')
  hostModal.innerHTML = '<button autofocus>宿主第一个按钮</button><button>宿主第二个按钮</button>'
  document.body.append(hostModal)
  let hostFocus = 0
  hostModal.addEventListener('focusin', () => hostFocus++)
  hostModal.showModal()
  assert(hostFocus === 1 && document.activeElement === hostModal.firstElementChild, '预览不应拦截前置模态框的焦点事件')
  assert(key('Tab') && key('Escape') && hostKeys === 2 && panel() === dialog, '前置模态框接管 Tab 和 Esc，表格预览保持打开')
  hostModal.close()
  hostModal.remove()
  hostKeys = 0
  assert(document.activeElement === scroll, '宿主模态关闭后应回到表格的滚动区')
  const paddingDown = new MouseEvent('mousedown', {bubbles:true, cancelable:true, button:0})
  assert(!dialog.dispatchEvent(paddingDown) && document.activeElement === scroll, '按下预览内边距不应转移焦点')
  const th = dialog.querySelector('thead th')
  const td = dialog.querySelector('tbody td')
  assert(th && getComputedStyle(th).position === 'sticky', '表头应 sticky')
  assert(td && getComputedStyle(td).maxWidth !== '36cqi' && getComputedStyle(td).maxWidth === '520px', `单元格 max-width 不应受 36cqi 限制: ${getComputedStyle(td).maxWidth}`)
  assert(dialog.textContent.includes('Alpha') && dialog.textContent.includes('Beta') && !dialog.querySelector('button:not(.kpt-close)'), '预览表格内容正确且无残留按钮')

  const second = b1.items[1].wrapper.previousElementSibling.querySelector('.kpt-preview-btn')
  second.click()
  await sleep(30)
  dialog = panel()
  assert(document.querySelectorAll('.kpt-overlay').length === 1 && dialog.textContent.includes('项目'), '切换预览只保留一个弹窗且内容更新')
  const dr = dialog.getBoundingClientRect()
  click(dialog, dr.left + 8, dr.top + 8)
  click(overlay(), 2, 2, dialog)
  overlay().dispatchEvent(new PointerEvent('pointerdown', {clientX:2, clientY:2, button:0, bubbles:true}))
  overlay().dispatchEvent(new MouseEvent('click', {clientX:dr.left+8, clientY:dr.top+8, bubbles:true}))
  assert(panel() === dialog, '点内边距和跨遮罩边界的拖动均不应关闭')
  click(overlay(), 2, 2)
  assert(!panel() && !overlay() && document.activeElement === second, '点击遮罩应移除浮层并恢复触发按钮焦点')

  const next = b2.items[0].wrapper.previousElementSibling.querySelector('.kpt-preview-btn')
  next.click()
  assert(!panel().querySelector('.kpt-copy-md, .kpt-copy-tsv') && panel().querySelector('.kpt-close'), '弹窗右上角只保留关闭按钮，不含复制按钮')
  assert(!key('Escape') && !panel() && document.activeElement === next && hostKeys === 0, 'Esc 只关闭预览并恢复焦点，不传给宿主')
  next.click()
  panel().querySelector('.kpt-close').click()
  assert(!panel() && document.activeElement === next, '关闭按钮也应移除浮层并恢复焦点')
  next.click()
  overlay().hidePopover()
  for (let i = 0; i < 30 && panel(); i++) await sleep(20)
  assert(!panel() && !overlay(), '浏览器从外部隐藏弹出层时应清理')

  const shell = document.createElement('div')
  shell.className = 'pt-shell'
  shell.innerHTML = `<div class="pt-body">
    <section class="panel-browser" data-browser-id="hidden" style="display:none"><div class="pb-viewport"></div></section>
    <section class="panel-browser" data-browser-id="active" style="position:fixed;inset:100px 0 0 55%;display:flex;flex-direction:column"><form class="pb-toolbar" style="height:60px"></form><div class="pb-viewport" style="flex:1"></div></section>
  </div>`
  app.append(shell)
  let side = shell.firstElementChild
  let browser = side.lastElementChild
  let viewport = browser.lastElementChild
  const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  function checkFits(message) {
    const available = viewport.getBoundingClientRect().left
    const box = panel().getBoundingClientRect()
    assert(box.right <= available && Math.abs(box.left + box.right - available) <= 2, `${message}: 面板 ${box.left}–${box.right}，网页起点 ${available}`)
    assert(panel().querySelector('.kpt-close').getBoundingClientRect().right <= box.right, '右上角关闭按钮应留在可用区')
  }
  next.click()
  checkFits('首帧前预览应在网页左侧居中')
  const placeholder = document.createElement('div')
  placeholder.className = 'pb-empty'
  viewport.append(placeholder)
  await frames()
  assert(panel().getBoundingClientRect().width > innerWidth * .85, '只有浏览器空白占位时应恢复整窗预览')
  placeholder.remove()
  await frames()
  checkFits('网页出现后应恢复避让')
  browser.style.left = '160px'
  await frames()
  checkFits('侧栏改变尺寸后预览应重新居中')

  const openPanel = panel()
  const replacement = side.cloneNode(true)
  side.remove()
  await frames()
  assert(panel() === openPanel && panel().getBoundingClientRect().width > innerWidth * .85, '宿主移除侧栏时应保留预览并恢复整窗宽度')
  side = replacement
  browser = side.lastElementChild
  viewport = browser.lastElementChild
  browser.style.left = '45%'
  shell.append(side)
  await frames()
  assert(panel() === openPanel, '侧栏重挂时预览应保持打开')
  checkFits('侧栏重挂后应按新网页边界避让')
  browser.style.left = '160px'
  await frames()
  checkFits('应继续跟踪重挂后的侧栏尺寸')
  browser.style.display = 'none'
  await frames()
  assert(panel().getBoundingClientRect().width > innerWidth * .85, '隐藏标签不应占用预览宽度')
  key('Escape')
  next.click()
  assert(panel().getBoundingClientRect().width > innerWidth * .85, '关闭后重新打开应恢复整窗预览')
  panel().querySelector('.kpt-close').click()
  browser.style.display = 'flex'
  browser.style.left = '55%'

  const originalShow = HTMLElement.prototype.showPopover
  try {
    HTMLElement.prototype.showPopover = undefined
    next.click()
    dialog = document.querySelector('dialog.kpt-dialog:modal')
    assert(dialog && !overlay(), '缺少 Popover API 时回退原生 modal')
    checkFits('原生模态也应避开侧栏网页')
    assert(getComputedStyle(dialog, '::backdrop').backgroundColor !== 'rgba(0, 0, 0, 0)', '原生模态应有遮罩')
    const bounds = dialog.getBoundingClientRect()
    click(dialog, bounds.left + 8, bounds.top + 8)
    assert(dialog.open, '回退模式点内边距不应关闭')
    click(dialog, 2, 2)
    assert(!panel(), '回退模式点遮罩应关闭')
    next.click()
    dialog = panel()
    dialog.close()
    for (let i = 0; i < 30 && panel(); i++) await sleep(20)
    assert(!panel(), '回退模式原生 close 应移除 dialog')
  } finally {
    HTMLElement.prototype.showPopover = originalShow
    shell.remove()
  }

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
  assert(overlay(), '清理前打开弹窗用于验证清理')
  cleanup1()
  await sleep(30)
  assert(document.querySelectorAll('.kpt-toolbar').length === 0, '清理后工具条全部移除')
  assert(document.querySelectorAll('style[data-ekdp-owned]').length === 0, '清理后插件 style 移除')
  assert(!panel() && !document.querySelector('.kpt-overlay'), '清理后打开的浮层应关闭移除')
  assert(getComputedStyle(document.querySelector('.md-table-actions')).display !== 'none', '清理后原生按钮恢复显示')
  const keysBeforeCleanup = hostKeys
  background.focus()
  assert(document.activeElement === background && key('Escape') && hostKeys === keysBeforeCleanup + 1, '卸载应解除焦点和键盘保护')

  const cleanup2 = activate(ctx)
  await sleep(50)
  b2.items[0].wrapper.previousElementSibling.querySelector('.kpt-preview-btn').click()
  await sleep(30)
  assert(document.querySelectorAll('.kpt-toolbar').length === 4 && overlay(), '重新激活后恢复工具条并保留预览弹窗供截图')
  void plugin
}
