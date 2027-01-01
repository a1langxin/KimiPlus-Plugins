import test from 'node:test'
import assert from 'node:assert/strict'
import {activate, toMarkdown} from '../../表格预览/renderer.js'

function fakeCell(text, align = '', tag = 'TD') {
  return {
    textContent: text,
    tagName: tag,
    style: align ? {textAlign: align} : {},
    classList: {contains: cls => cls === `text-${align}`},
    getAttribute: name => (name === 'align' ? align : null),
  }
}

function makeCell(c, tag = 'TD') {
  return c && typeof c === 'object' && 'text' in c && c.textContent === undefined ? fakeCell(c.text, c.align, tag) : (typeof c === 'string' ? fakeCell(c, '', tag) : c)
}

function fakeTable(head, body) {
  const headRows = head ? [{cells: head.map(c => makeCell(c, 'TH'))}] : []
  const bodyRows = body.map(cols => ({cells: cols.map(c => makeCell(c))}))
  return {
    rows: [...headRows, ...bodyRows],
    querySelectorAll(sel) {
      if (sel === 'thead tr') return headRows
      if (sel === 'tbody tr') return bodyRows
      if (sel === 'tr') return [...headRows, ...bodyRows]
      return []
    },
  }
}

test('toMarkdown：转义管道符、压平换行、trim 与对齐分隔行', () => {
  const md = toMarkdown(fakeTable(
    [' 名称 ', '说明', '右对齐', '居中'],
    [
      ['a | b', '第一行\n第二行', {text: '10', align: 'right'}, {text: '中', align: 'center'}],
      ['  两端  ', 'left\\ok', 'x\r\ny', {text: 'L', align: 'left'}],
    ],
  ))
  assert.equal(md, [
    '| 名称 | 说明 | 右对齐 | 居中 |',
    '| --- | --- | ---: | :---: |',
    '| a \\| b | 第一行 第二行 | 10 | 中 |',
    '| 两端 | left\\ok | x y | L |',
  ].join('\n'))
})

test('toMarkdown：DOM 表格与 textAlign 对齐、空表与行长度补齐', () => {
  const dom = fakeTable([fakeCell('A', 'right'), fakeCell('B', 'left')], [[fakeCell('1'), fakeCell('2')]])
  assert.equal(toMarkdown(dom), '| A | B |\n| ---: | :--- |\n| 1 | 2 |')
  assert.equal(toMarkdown({querySelectorAll: () => []}), '')
  assert.equal(toMarkdown([['h1', 'h2', 'h3'], ['v1']]), '| h1 | h2 | h3 |\n| --- | --- | --- |\n| v1 |  |  |')
})

class StubEl {
  constructor(doc, tag) {
    this.doc = doc
    this.tagName = tag.toUpperCase()
    this.nodeType = 1
    this.children = []
    this.parentNode = null
    this.attrs = new Map()
    this.style = {}
    this.className = ''
    this._text = ''
    this.listeners = {}
  }
  get isConnected() {
    for (let n = this; n; n = n.parentNode) if (n === this.doc.root) return true
    return false
  }
  get nextSibling() {
    if (!this.parentNode) return null
    const siblings = this.parentNode.children
    return siblings[siblings.indexOf(this) + 1] || null
  }
  get offsetParent() { return this.parentNode }
  get clientWidth() { return 600 }
  getBoundingClientRect() { return { top: 20, left: 0, right: 600, bottom: 100 } }
  get textContent() { return this._text + this.children.map(c => c.textContent).join('') }
  set textContent(v) { this._text = v; this.children = [] }
  setAttribute(k, v) { this.attrs.set(k, String(v)) }
  getAttribute(k) { return this.attrs.get(k) ?? null }
  hasAttribute(k) { return this.attrs.has(k) }
  matches(sel) {
    if (sel.startsWith('.')) return this.className.split(/\s+/).includes(sel.slice(1))
    return this.tagName === sel.toUpperCase()
  }
  closest(sel) {
    for (let n = this; n; n = n.parentNode) if (n.matches?.(sel)) return n
    return null
  }
  contains(node) {
    for (let n = node; n; n = n.parentNode) if (n === this) return true
    return false
  }
  querySelectorAll(sel) {
    if (sel === ':scope > .kpt-toolbar') return this.children.filter(c => c.className.includes('kpt-toolbar'))
    const parts = sel.split(',').map(s => s.trim())
    const out = []
    const walk = n => {
      for (const c of n.children) {
        if (parts.some(s => c.matches(s))) out.push(c)
        walk(c)
      }
    }
    walk(this)
    return out
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null }
  appendChild(c) { return this.insertBefore(c, null) }
  append(...nodes) { for (const n of nodes) this.appendChild(n) }
  insertBefore(node, ref) {
    if (node.parentNode) node.remove()
    const i = ref ? this.children.indexOf(ref) : this.children.length
    this.children.splice(i < 0 ? this.children.length : i, 0, node)
    node.parentNode = this
    return node
  }
  remove() {
    if (!this.parentNode) return
    const i = this.parentNode.children.indexOf(this)
    if (i >= 0) this.parentNode.children.splice(i, 1)
    this.parentNode = null
  }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn) }
  click() { for (const fn of this.listeners.click || []) fn({preventDefault() {}, stopPropagation() {}}) }
}

function stubDocument() {
  const doc = {root: new StubEl(null, 'html'), head: new StubEl(null, 'head'), body: new StubEl(null, 'body')}
  doc.root.doc = doc
  doc.head.doc = doc
  doc.body.doc = doc
  doc.root.append(doc.head, doc.body)
  doc.createElement = tag => new StubEl(doc, tag)
  doc.querySelectorAll = sel => doc.root.querySelectorAll(sel)
  return doc
}

test('工具条幂等挂载、代码预览排除、局部兜底与 dispose 清理', async () => {
  const savedDoc = globalThis.document
  const doc = stubDocument()
  globalThis.document = doc
  try {
    const block = new StubEl(doc, 'div')
    block.className = 'a-msg'
    const md = new StubEl(doc, 'div')
    md.className = 'markdown-renderer'
    const slot = new StubEl(doc, 'div')
    slot.className = 'node-slot'
    const content = new StubEl(doc, 'div')
    content.className = 'node-content'
    const wrap = new StubEl(doc, 'div')
    wrap.className = 'table-node-wrapper'
    const table = fakeTable(['A'], [['1']])
    wrap.querySelector = sel => (sel.includes('table') ? Object.assign(new StubEl(doc, 'table'), {querySelectorAll: table.querySelectorAll}) : null)
    content.append(wrap)
    slot.append(content)
    md.append(slot)
    block.append(md)
    const codePreview = new StubEl(doc, 'div')
    codePreview.className = 'markdown-code-preview'
    const skipWrap = new StubEl(doc, 'div')
    skipWrap.className = 'table-node-wrapper'
    codePreview.append(skipWrap)
    block.append(codePreview)
    doc.body.append(block)

    const handles = []
    const disposers = []
    const ctx = {
      onDispose: fn => disposers.push(fn),
      ui: {decorate: (_slot, fn) => { handles.push(fn(block, {})); return {dispose() { for (const h of handles) h.dispose() }} }},
    }
    const cleanup = activate(ctx)
    assert.equal(doc.querySelectorAll('.kpt-toolbar').length, 1)
    handles[0].update({})
    handles[0].update({})
    assert.equal(doc.querySelectorAll('.kpt-toolbar').length, 1)
    assert.equal(wrap.previousSibling?.className || content.children[0].className, 'kpt-toolbar')
    assert.equal(content.children[0], doc.querySelectorAll('.kpt-toolbar')[0])
    assert.equal(codePreview.querySelectorAll('.kpt-toolbar').length, 0)

    const copyBtn = doc.querySelectorAll('.kpt-copy-btn')[0]
    assert(copyBtn.innerHTML.includes('<svg'))
    copyBtn.click()
    await new Promise(r => setTimeout(r, 5))

    disposers.forEach(fn => fn())
    cleanup()
    assert.equal(doc.querySelectorAll('.kpt-toolbar').length, 0)
    assert.equal(doc.head.children.length, 0)
  } finally {
    globalThis.document = savedDoc
  }
})
