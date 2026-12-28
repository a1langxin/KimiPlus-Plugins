const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>'
const ICON_EXPAND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>'
const ICON_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#16a34a" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>'
const ICON_FAIL = '<svg viewBox="0 0 24 24" fill="none" stroke="#dc2626" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>'

const STYLE = `
.a-msg .md-table-actions { display: none !important; }
.kpt-toolbar {
  display: flex; align-items: center; justify-content: flex-end; gap: 4px;
  width: 100%; height: 28px; margin: 2px 0 2px; padding: 0;
  background: transparent; color: #6b7280;
}
.kpt-toolbar .kpt-btn {
  width: 28px; height: 28px; min-width: 28px; padding: 0; border: 0; border-radius: 6px;
  background: transparent; color: inherit; cursor: pointer;
  display: inline-flex; align-items: center; justify-content: center;
}
.kpt-toolbar .kpt-btn:hover { background: rgba(127, 127, 127, .13); color: #1f2328; }
.kpt-toolbar .kpt-btn:focus-visible { outline: 2px solid #3b82f6; outline-offset: 1px; }
.kpt-toolbar .kpt-btn svg { width: 16px; height: 16px; display: block; }
.kpt-overlay {
  position: fixed; inset: 0; width: auto; height: auto; max-width: none; max-height: none;
  margin: 0; padding: 0; border: 0; background: rgba(0, 0, 0, .45);
  overflow: hidden; overscroll-behavior: contain;
}
.kpt-overlay:popover-open { display: grid; grid-template-columns: min(var(--kpt-available, 100%), 100%); place-items: center; }
.kpt-dialog {
  --kpt-span: min(calc(var(--kpt-available, 100vw) * .92), 1600px);
  width: var(--kpt-span); max-width: var(--kpt-span); max-height: 86vh;
  box-sizing: border-box; padding: clamp(4px, calc(var(--kpt-available, 100vw) * .035), 20px); border-radius: 14px;
  border: 1px solid rgba(127, 127, 127, .24); background: #fff; color: #1f2328;
  box-shadow: 0 24px 64px rgba(0, 0, 0, .28); overflow: hidden; overscroll-behavior: contain;
  font: 14px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif;
}
.kpt-overlay > .kpt-dialog, dialog.kpt-dialog[open] { display: flex; flex-direction: column; }
dialog.kpt-dialog[open] {
  position: fixed; inset: 0 auto 0 calc((var(--kpt-available, 100vw) - var(--kpt-span)) / 2);
  margin: auto 0; height: fit-content;
}
.kpt-dialog::backdrop { background: rgba(0, 0, 0, .45); overflow: hidden; overscroll-behavior: contain; }
.kpt-head { display: flex; align-items: flex-start; justify-content: space-between; gap: clamp(2px, calc(var(--kpt-available, 100vw) * .028), 16px); margin-bottom: 14px; flex-shrink: 0; }
.kpt-head > :first-child { min-width: 0; overflow-wrap: anywhere; }
.kpt-title { margin: 0; font-size: 17px; font-weight: 600; }
.kpt-sub { margin: 4px 0 0; font-size: 12.5px; opacity: .7; }
.kpt-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.kpt-dialog .kpt-close { border: 0 !important; outline: none; box-shadow: none !important; border-radius: 6px; background: transparent; color: inherit; opacity: .55; width: 28px; height: 28px; padding: 0; font: 20px/1 system-ui, sans-serif; cursor: pointer; }
.kpt-dialog .kpt-close:hover { opacity: 1; background: rgba(127, 127, 127, .1); }
.kpt-dialog .kpt-close:focus-visible, .kpt-scroll:focus-visible { outline: 2px solid #3b82f6; outline-offset: 2px; }
.kpt-scroll { overflow: auto; overscroll-behavior: contain; max-height: 68vh; border: 1px solid rgba(127, 127, 127, .2); border-radius: 10px; }
.kpt-dialog .kpt-table { table-layout: auto; width: max-content; min-width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }
.kpt-dialog .kpt-table th, .kpt-dialog .kpt-table td {
  white-space: normal; word-break: break-word; min-width: 72px; max-width: 520px !important;
  padding: 8px 14px; border-bottom: 1px solid rgba(127, 127, 127, .18);
  border-right: 1px solid rgba(127, 127, 127, .18); vertical-align: top; text-align: left;
}
.kpt-dialog .kpt-table tr > :last-child { border-right: 0; }
.kpt-dialog .kpt-table tbody tr:last-child td { border-bottom: 0; }
.kpt-dialog .kpt-table thead th { position: sticky; top: 0; z-index: 1; background: #f5f6f8; font-weight: 600; }
@media (prefers-color-scheme: dark) {
  .kpt-toolbar { color: #a1a1aa; }
  .kpt-toolbar .kpt-btn:hover { color: #e6e8eb; background: rgba(255, 255, 255, .1); }
  .kpt-dialog { background: #1e1f22; color: #e6e8eb; border-color: rgba(255, 255, 255, .14); }
  .kpt-dialog .kpt-table thead th { background: #2a2c30; }
}
`

function alignOf(cell) {
  if (!cell || typeof cell === 'string') return ''
  const cls = cell.classList
  if (cls?.contains('text-right')) return 'right'
  if (cls?.contains('text-center')) return 'center'
  if (cls?.contains('text-left')) return 'left'
  const styleAlign = cell.style?.textAlign || ''
  const attrAlign = typeof cell.getAttribute === 'function' ? cell.getAttribute('align') || '' : cell.align || ''
  return String(styleAlign || attrAlign).toLowerCase()
}

function cellInfo(cell) {
  if (typeof cell === 'string') return { text: cell, align: '' }
  return { text: String(cell?.textContent ?? cell?.text ?? ''), align: alignOf(cell) }
}

function extractRows(tableLike) {
  if (Array.isArray(tableLike)) return tableLike.map(row => row.map(cellInfo))
  if (Array.isArray(tableLike?.rows)) {
    const rows = tableLike.rows
    if (!rows.length || Array.isArray(rows[0])) return rows.map(row => Array.from(row).map(cellInfo))
  }
  const trs = []
  const heads = typeof tableLike.querySelectorAll === 'function' ? Array.from(tableLike.querySelectorAll('thead tr')) : []
  const bodies = typeof tableLike.querySelectorAll === 'function' ? Array.from(tableLike.querySelectorAll('tbody tr')) : []
  if (heads.length || bodies.length) trs.push(...heads, ...bodies)
  else if (tableLike.rows) trs.push(...Array.from(tableLike.rows))
  return trs.map(tr => {
    const cells = tr.cells ? Array.from(tr.cells) : Array.from(tr.querySelectorAll('th, td'))
    return cells.map(cellInfo)
  })
}

function alignSep(align) {
  if (align === 'right') return '---:'
  if (align === 'center') return ':---:'
  if (align === 'left') return ':---'
  return '---'
}

export function toMarkdown(tableLike) {
  const rows = extractRows(tableLike)
  if (!rows.length) return ''
  const cols = Math.max(...rows.map(row => row.length))
  const esc = value => value.replace(/\r\n?|\n/g, ' ').replace(/\|/g, '\\|').trim()
  const line = cells => `| ${Array.from({ length: cols }, (_, i) => esc(cells[i]?.text ?? '')).join(' | ')} |`
  const colAlign = i => rows.map(r => r[i]?.align || '').find(a => a === 'right' || a === 'center' || a === 'left') || ''
  const sep = `| ${Array.from({ length: cols }, (_, i) => alignSep(colAlign(i))).join(' | ')} |`
  return [line(rows[0]), sep, ...rows.slice(1).map(line)].join('\n')
}

async function writeClipboard(text) {
  if (globalThis.navigator?.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {}
  }
  const area = document.createElement('textarea')
  area.setAttribute('data-ekdp-owned', '1')
  area.style.position = 'fixed'
  area.style.opacity = '0'
  area.value = text
  document.body.appendChild(area)
  area.select()
  try {
    if (!document.execCommand('copy')) throw new Error('copy failed')
  } finally {
    area.remove()
  }
}

function dismissOnBackdrop(surface, dialog, dismiss) {
  function outside(e) {
    if (e.target !== surface) return false
    const r = dialog.getBoundingClientRect()
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom
  }
  let pressedOutside = false
  surface.addEventListener('pointerdown', e => {
    e.stopPropagation()
    pressedOutside = e.button === 0 && outside(e)
  })
  surface.addEventListener('mousedown', e => e.stopPropagation())
  surface.addEventListener('click', e => {
    e.stopPropagation()
    const shouldDismiss = pressedOutside && outside(e)
    pressedOutside = false
    if (shouldDismiss) dismiss()
  })
}

function protectPreview(dialog, closeBtn, scroller, dismiss, signal) {
  const capture = { capture: true, signal }
  let focused = closeBtn
  const hostModalOwns = e => !dialog.contains(e.target) && (
    e.composedPath().some(node => node.matches?.('dialog:modal')) || document.querySelector('dialog:modal')
  )
  dialog.addEventListener('mousedown', e => {
    if (e.target === dialog && e.button === 0) e.preventDefault()
  }, { signal })
  window.addEventListener('focusin', e => {
    if (dialog.contains(e.target)) {
      focused = e.target
      return
    }
    if (hostModalOwns(e)) return
    e.stopImmediatePropagation()
    focused.focus({ preventScroll: true })
  }, capture)
  window.addEventListener('keydown', e => {
    if (hostModalOwns(e)) return
    e.stopImmediatePropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      dismiss()
    } else if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault()
      const next = document.activeElement === closeBtn ? scroller : closeBtn
      next.focus({ preventScroll: true })
    }
  }, capture)
  for (const type of ['keypress', 'keyup']) {
    window.addEventListener(type, e => { if (!hostModalOwns(e)) e.stopImmediatePropagation() }, capture)
  }
}

function fitBesideBrowser(surface, dismiss, signal) {
  const shell = document.querySelector('.pt-shell')
  if (!shell) return true
  let sidebar, targets
  let available = null
  function fit() {
    let width = null
    for (const viewport of targets) {
      const r = viewport.getBoundingClientRect()
      if (!r.width || !r.height || r.right <= 0 || r.bottom <= 0 || r.left >= innerWidth || r.top >= innerHeight) continue
      if (getComputedStyle(viewport).visibility !== 'visible' || viewport.querySelector(':scope > :is(.pb-empty, .pb-message)')) continue
      const left = Math.max(0, Math.floor(r.left))
      width = width === null ? left : Math.min(width, left)
    }
    if (width !== null && width < 48) {
      dismiss()
      return false
    }
    if (width !== available) {
      available = width
      if (width === null) surface.style.removeProperty('--kpt-available')
      else surface.style.setProperty('--kpt-available', `${width}px`)
    }
    return true
  }
  const sizes = new ResizeObserver(fit)
  const children = new MutationObserver(records => {
    if (records.some(({ target }) => target === shell || target === sidebar)) {
      sizes.disconnect()
      children.disconnect()
      observeLayout()
    }
    fit()
  })
  function observeLayout() {
    sidebar = shell.querySelector(':scope > .pt-body')
    targets = sidebar?.querySelectorAll('.panel-browser[data-browser-id] .pb-viewport') ?? []
    children.observe(shell, { childList: true })
    if (!sidebar) return
    sizes.observe(sidebar)
    children.observe(sidebar, { childList: true })
    for (const viewport of targets) {
      sizes.observe(viewport)
      children.observe(viewport, { childList: true })
    }
  }
  observeLayout()
  window.addEventListener('resize', fit, { signal })
  signal.addEventListener('abort', () => { sizes.disconnect(); children.disconnect() }, { once: true })
  return fit()
}

export function activate(ctx) {
  const timers = new Set()
  const toolbars = new Map()
  const blockCleanups = new Set()
  let dismissPreview = null
  let disposed = false
  let cleanupRegistration = null

  const style = document.createElement('style')
  style.setAttribute('data-ekdp-owned', '1')
  style.textContent = STYLE
  ;(document.head || document.documentElement).appendChild(style)

  function rebuildTable(source) {
    const table = document.createElement('table')
    table.className = 'kpt-table'
    const thead = document.createElement('thead')
    const tbody = document.createElement('tbody')
    table.append(thead, tbody)
    const headRows = Array.from(source.querySelectorAll('thead tr'))
    const bodyRows = Array.from(source.querySelectorAll('tbody tr'))
    const rows = headRows.length || bodyRows.length ? [...headRows, ...bodyRows] : Array.from(source.querySelectorAll('tr'))
    for (const tr of rows) {
      const rowEl = document.createElement('tr')
      const cells = tr.cells ? Array.from(tr.cells) : Array.from(tr.querySelectorAll('th, td'))
      const isHead = headRows.includes(tr) || tr.parentElement?.tagName === 'THEAD'
      for (const cell of cells) {
        const c = document.createElement(isHead ? 'th' : 'td')
        c.textContent = cell.textContent || ''
        const align = alignOf(cell)
        if (align) c.style.textAlign = align
        rowEl.appendChild(c)
      }
      ;(isHead ? thead : tbody).appendChild(rowEl)
    }
    if (!thead.children.length) thead.remove()
    if (!tbody.children.length) tbody.remove()
    return table
  }

  function openPreview(source, opener) {
    dismissPreview?.(false)
    const previousFocus = document.activeElement
    const overlay = document.createElement('div')
    const usePopover = typeof overlay.showPopover === 'function' && typeof overlay.hidePopover === 'function'
    const dialog = document.createElement(usePopover ? 'div' : 'dialog')
    dialog.className = 'kpt-dialog'
    dialog.setAttribute('data-ekdp-owned', '1')
    dialog.setAttribute('aria-labelledby', 'kpt-preview-title')
    dialog.innerHTML = `
      <div class="kpt-head">
        <div><h2 id="kpt-preview-title" class="kpt-title">表格预览</h2><p class="kpt-sub">在更大的可滚动视图中查看表格。</p></div>
        <div class="kpt-actions">
          <button type="button" autofocus class="kpt-close" title="关闭" aria-label="关闭">×</button>
        </div>
      </div>
      <div class="kpt-scroll" tabindex="0" role="region" aria-label="表格内容"></div>`
    const scroller = dialog.querySelector('.kpt-scroll')
    scroller.appendChild(rebuildTable(source))

    const closeBtn = dialog.querySelector('.kpt-close')
    const guards = new AbortController()
    const surface = usePopover ? overlay : dialog
    function dismiss(restoreFocus = true) {
      if (dismissPreview !== dismiss) return
      dismissPreview = null
      guards.abort()
      if (!usePopover && dialog.open) dialog.close()
      surface.remove()
      if (restoreFocus) {
        const target = opener.isConnected ? opener : previousFocus
        if (target?.isConnected) target.focus({ preventScroll: true })
      }
    }
    closeBtn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation() })
    closeBtn.addEventListener('click', e => { e.stopPropagation(); dismiss() })
    dismissPreview = dismiss
    if (!fitBesideBrowser(surface, dismiss, guards.signal)) return

    if (usePopover) {
      overlay.className = 'kpt-overlay'
      overlay.setAttribute('data-ekdp-owned', '1')
      overlay.setAttribute('popover', 'manual')
      dialog.setAttribute('role', 'dialog')
      dialog.setAttribute('aria-modal', 'true')
      dismissOnBackdrop(overlay, dialog, dismiss)
      overlay.addEventListener('toggle', e => { if (e.newState === 'closed') dismiss() })
      overlay.addEventListener('wheel', e => { if (!scroller.contains(e.target)) e.preventDefault() }, { passive: false })
      overlay.appendChild(dialog)
      document.body.appendChild(overlay)
      overlay.showPopover()
      protectPreview(dialog, closeBtn, scroller, dismiss, guards.signal)
      closeBtn.focus({ preventScroll: true })
    } else {
      dialog.addEventListener('close', () => dismiss())
      dismissOnBackdrop(dialog, dialog, dismiss)
      document.body.appendChild(dialog)
      dialog.showModal()
    }
  }

  async function copyMarkdown(source, btn) {
    try {
      await writeClipboard(toMarkdown(source))
      iconFeedback(btn, ICON_CHECK, ICON_COPY, timers)
    } catch {
      iconFeedback(btn, ICON_FAIL, ICON_COPY, timers)
    }
  }

  function iconFeedback(btn, html, restoreHtml, timers) {
    btn.innerHTML = html
    const timer = setTimeout(() => {
      timers.delete(timer)
      btn.innerHTML = restoreHtml
    }, 1400)
    timers.add(timer)
  }

  function iconBtn(cls, title, icon) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = `kpt-btn ${cls}`
    btn.title = title
    btn.setAttribute('aria-label', title)
    btn.setAttribute('data-ekdp-owned', '1')
    btn.innerHTML = icon
    btn.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation() })
    btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation() })
    return btn
  }

  function makeToolbar(wrapper) {
    const table = wrapper.querySelector('table.table-node') || wrapper.querySelector('table')
    if (!table || !wrapper.parentNode) return null
    const bar = document.createElement('div')
    bar.className = 'kpt-toolbar'
    bar.setAttribute('data-ekdp-owned', '1')
    const copyBtn = iconBtn('kpt-copy-btn', '复制表格', ICON_COPY)
    const previewBtn = iconBtn('kpt-preview-btn', '表格预览', ICON_EXPAND)
    previewBtn.addEventListener('click', () => openPreview(table, previewBtn))
    copyBtn.addEventListener('click', () => copyMarkdown(table, copyBtn))
    bar.append(copyBtn, previewBtn)
    wrapper.parentNode.insertBefore(bar, wrapper)
    toolbars.set(wrapper, bar)
    return bar
  }

  function dropToolbar(wrapper) {
    const bar = toolbars.get(wrapper)
    if (bar) {
      bar.remove()
      toolbars.delete(wrapper)
    }
  }

  function scanBlock(block) {
    if (disposed || !block?.isConnected) return
    const wrappers = Array.from(block.querySelectorAll('.table-node-wrapper'))
    const live = new Set(wrappers.filter(w => !w.closest('.markdown-code-preview')))
    for (const wrapper of Array.from(toolbars.keys())) {
      if (!wrapper.isConnected || (block === wrapper || block.contains(wrapper)) && !live.has(wrapper)) dropToolbar(wrapper)
    }
    for (const wrapper of live) {
      let bar = toolbars.get(wrapper)
      if (bar && (!bar.isConnected || bar.parentNode !== wrapper.parentNode || bar.nextElementSibling !== wrapper)) {
        dropToolbar(wrapper)
        bar = null
      }
      if (!bar) makeToolbar(wrapper)
    }
  }

  function isOwnedNode(node) {
    const el = node?.nodeType === 1 ? node : node?.parentElement
    return !!el && (el.hasAttribute('data-ekdp-owned') || !!el.closest?.('[data-ekdp-owned]'))
  }

  function decorateBlock(block) {
    scanBlock(block)
    let queued = false
    let observer = null
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(records => {
        if (records.every(r => [...(r.addedNodes || []), ...(r.removedNodes || [])].every(isOwnedNode) && (r.addedNodes?.length || r.removedNodes?.length))) return
        if (queued) return
        queued = true
        queueMicrotask(() => {
          queued = false
          if (block.isConnected) scanBlock(block)
        })
      })
      observer.observe(block, { childList: true, subtree: true })
    }
    const cleanup = () => {
      observer?.disconnect()
      for (const [wrapper] of toolbars) {
        if (block.contains(wrapper)) dropToolbar(wrapper)
      }
      blockCleanups.delete(cleanup)
    }
    blockCleanups.add(cleanup)
    return { update: () => scanBlock(block), dispose: cleanup }
  }

  function cleanup() {
    if (disposed) return
    disposed = true
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    cleanupRegistration?.()
    cleanupRegistration = null
    for (const fn of Array.from(blockCleanups)) fn()
    for (const wrapper of Array.from(toolbars.keys())) dropToolbar(wrapper)
    dismissPreview?.(false)
    style.remove()
  }

  ctx.onDispose?.(cleanup)
  const registration = ctx.ui?.decorate?.('message', decorateBlock)
  if (registration && typeof registration.dispose === 'function') {
    const disposeRegistration = () => registration.dispose()
    cleanupRegistration = disposeRegistration
  }
  return cleanup
}
