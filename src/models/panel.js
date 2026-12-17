function node(parent, tag, text, cls) {
  const el = parent.ownerDocument.createElement(tag)
  if (text != null) el.textContent = text
  if (cls) el.className = cls
  parent.append(el)
  return el
}
function button(parent, text, action, cls) {
  const b = node(parent, 'button', text, cls)
  b.type = 'button'
  b.onclick = action
  return b
}
function field(parent, title, name, type = 'text', initial = '') {
  const label = node(parent, 'label', title, 'field')
  const el = node(label, ['select','textarea'].includes(type) ? type : 'input')
  if (el.tagName === 'INPUT') el.type = type
  el.name = name
  el.spellcheck = false
  el.value = initial
  el.autocomplete = 'off'
  return el
}
function check(parent, name, title, value) {
  const label = node(parent, 'label', '', 'check')
  const box = node(label, 'input')
  box.type = 'checkbox'
  box.name = name
  box.checked = !!value
  label.append(title)
  return box
}
function group(parent, title) {
  const d = node(parent, 'details')
  node(d, 'summary', title)
  return d
}
function view(ctx, target, title) {
  const host = node(target, 'section')
  host.dataset.ekdpOwned = ''
  host.lang = 'zh-CN'
  host.style.cssText = 'display:block;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;flex:1'
  const root = host.attachShadow({mode:'open'})
  const theme = t => { host.style.colorScheme = t?.scheme === 'dark' ? 'dark' : 'light' }
  theme(ctx.ui.theme())
  const watch = ctx.ui.onThemeChange?.(theme)
  node(root, 'style', `
    :host{font:13px/1.55 var(--font-ui,system-ui,sans-serif);color:inherit;--ink:light-dark(#145cbc,#92c1ff);--muted:light-dark(#626975,#aab3bf);--line:color-mix(in srgb,currentColor 14%,transparent);--tint:color-mix(in srgb,currentColor 5%,transparent);--wash:color-mix(in srgb,var(--ink) 10%,transparent);--bad:light-dark(#ae3027,#ffaaa1);accent-color:var(--ink)}
    *{box-sizing:border-box;min-width:0;overflow-wrap:anywhere} [hidden]{display:none!important}
    .shell{display:flex;height:100%;flex-direction:column;user-select:text}
    header,footer,.row,.check{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    header{padding:9px 15px;border-bottom:1px solid var(--line);gap:7px;max-height:55%;overflow:auto;container-type:inline-size}
    header b.grow{display:flex;align-items:center;gap:3px;font-size:15px;flex:1 0 auto}
    .help{display:grid;place-items:center;min-height:24px;width:24px;padding:0;border:0;border-radius:50%;color:var(--muted);font-weight:600}
    .help:before{content:'';position:absolute;width:15px;height:15px;border:1px solid currentColor;border-radius:50%}
    .help[data-tone=bad]{color:var(--bad)}
    .explanation{order:1;flex:1 0 100%;font-size:12px;background:Canvas;color:CanvasText;border:1px solid var(--line);padding:12px 14px;border-radius:9px;user-select:text}
    .explanation[popover]{width:min(360px,100vw - 24px);max-height:65vh;overflow:auto;overscroll-behavior:contain;box-shadow:0 6px 22px #0002}
    @supports (top:anchor(bottom)){.explanation[popover]{position-anchor:auto;inset:auto;margin:0;top:calc(anchor(bottom) + 7px);left:clamp(12px,anchor(left),100vw - 372px)}}
    .explanation details{border:0;padding:4px 0 0}
    .embedded-summary{font-size:12px;color:var(--muted);gap:12px;margin-right:6px}
    .embedded-summary .check{flex-wrap:nowrap}
    @container (width < 520px){.embedded-summary{order:1;flex:1 0 100%;justify-content:space-between;gap:4px;margin-right:0}}
    header .health{display:inline-flex;align-items:center;gap:5px;border:0;border-radius:6px;padding:3px 7px;background:var(--tint);color:var(--muted)}
    .health:before{content:'';background:currentColor;width:7px;height:7px;border-radius:50%}.health[data-tone=ok]{color:light-dark(#107348,#73dfac);background:light-dark(#eaf7ef,#173e32)}.health[data-tone=bad]{color:var(--bad)}
    .dynamic{order:2;flex:1 0 100%;padding-top:3px;font-size:12px;color:var(--muted)}.dynamic .row{justify-content:space-between}.dynamic button{color:var(--ink)}.dynamic small{margin-bottom:0}
    main{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 15px 18px;scrollbar-width:thin}
    output{display:block;font-size:12px;padding:9px 15px;color:var(--muted);border-top:1px solid var(--line)}output:empty{display:none}
    article,details{border-bottom:1px solid var(--line);padding:12px 0} details article:last-child,article details:last-child{border:0}
    summary{cursor:pointer;font-weight:600}details[open]>summary{margin-bottom:8px}h3,legend,b{font-size:13px;font-weight:600} h3{margin:14px 0 6px}
    small,p{display:block;margin:5px 0;color:var(--muted);font-size:12px}strong{color:var(--ink)}.grow{flex:1 1 105px}.row+.row{margin-top:7px}
    .field{display:grid;gap:4px;margin:11px 0;font-weight:500}.check{gap:6px;cursor:pointer;min-height:28px}fieldset{border:0;padding:4px 0;margin:8px 0}
    input,select,textarea,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;padding:6px 9px;background:var(--tint);max-width:100%}
    input:not([type=checkbox]),select,textarea,search{width:100%}input[type=checkbox]{margin:0;width:15px;height:15px}option{color:CanvasText;background:Canvas}
    textarea,pre,code{font:12px/1.55 Consolas,monospace}textarea{min-height:90px;resize:vertical}pre{margin:9px 0;white-space:pre-wrap;tab-size:2;background:var(--tint);padding:10px;border-radius:7px}
    button{cursor:pointer;background:transparent;padding:4px 10px;min-height:29px;font-size:12px}button:disabled{cursor:default;opacity:.55}
    button:not(:disabled):hover,summary:hover{color:var(--ink)}button:not(:disabled):hover{background:var(--wash)}.primary,button.primary:not(:disabled):hover{background:var(--ink);color:light-dark(white,#142842);border-color:transparent}
    .danger,.error{color:var(--bad)}:focus-visible{outline:2px solid var(--ink);outline-offset:2px}:user-invalid{border-color:var(--bad)}
    footer{margin-top:12px;justify-content:flex-end}.tag{display:inline-block;padding:2px 6px;margin:4px 4px 0 0;border-radius:5px;font-size:12px;background:var(--tint)}strong.tag{background:var(--wash)}
  `)
  const shell = node(root, 'div', '', 'shell')
  const head = node(shell, 'header')
  node(head, 'b', title, 'grow')
  const main = node(shell, 'main')
  const status = node(shell, 'output')
  status.setAttribute('role','status')
  let live = true
  function say(message = '', error = false) {
    if (!live) return
    status.textContent = message
    status.className = error ? 'error' : ''
  }
  function dispose() { live = false; watch?.dispose(); host.remove() }
  return {root, head, main, say, dispose, alive: () => live}
}
function register(ctx, title, icon, render) {
  if (!ctx.rightPanel || !ctx.entry) throw Error('请授权右侧面板和菜单入口。')
  const panel = ctx.rightPanel.mount({title, render, width:410})
  const open = () => panel.open()
  const entry = ctx.entry.add({id:'open',title,icon,open})
  ctx.onDispose(() => { entry.dispose(); panel.dispose() })
  return open
}
