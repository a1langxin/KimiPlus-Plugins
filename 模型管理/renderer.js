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
    *{box-sizing:border-box;min-width:0;overflow-wrap:anywhere} [hidden]{display:none}
    .shell{display:flex;height:100%;flex-direction:column;user-select:text}
    header,footer,.row,.check{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    header{padding:12px 15px;border-bottom:1px solid var(--line)}header b{font-size:15px}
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

const flags = {image_in:'图片输入',video_in:'视频输入',audio_in:'音频输入',tool_use:'工具调用',dynamically_loaded_tools:'动态加载工具',thinking:'深度思考',always_thinking:'始终开启思考'}
const efforts = ['low','medium','high','xhigh','max']
function snapshot(raw) {
  const m = {...raw,...raw.overrides}
  return {capabilities:m.capabilities ?? [],supportEfforts:m.supportEfforts ?? m.support_efforts ?? [],defaultEffort:m.defaultEffort ?? m.default_effort ?? ''}
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b)
async function backupKey(id, raw) {
  const identity = JSON.stringify([id,raw.provider ?? raw.providerId,raw.model])
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity))
  return 'model-' + Array.from(new Uint8Array(hash),b => b.toString(16).padStart(2,'0')).join('')
}
function models(ctx, target) {
  const {main, head, say, dispose, alive} = view(ctx,target,'模型能力')
  const filter = field(node(main,'search'),'供应商或模型','query','search')
  const list = node(main,'section')
  const read = () => ctx.core.request('config.get',{})
  let data, busy = false
  button(head,'刷新',() => load())
  filter.oninput = render
  async function load(notice) {
    if (busy) return
    busy = true
    say('正在读取配置…')
    try {
      data = await read()
      if (!alive()) return
      render()
      say(notice || '')
    } catch { say('读取失败，请检查配置读取权限后刷新。',true) }
    finally { busy = false }
  }
  function render() {
    list.replaceChildren()
    filter.parentElement.hidden = false
    if (!data) return
    const byProvider = new Map()
    const q = filter.value.trim().toLowerCase()
    for (const [id,m] of Object.entries(data.models || {})) {
      const p = m.provider || m.providerId || id.split('/')[0]
      if (p.startsWith('managed:') || ![p,id,m.model,m.displayName].join(' ').toLowerCase().includes(q)) continue
      if (!byProvider.has(p)) byProvider.set(p,[])
      byProvider.get(p).push([id,m])
    }
    if (!byProvider.size) node(list,'p',q ? '没有匹配的模型。' : '请先在官方「模型供应商」设置中添加自定义模型。')
    for (const [p,items] of byProvider) {
      const g = group(list,`${p} · ${items.length}`)
      g.open = true
      for (const [id,m] of items) {
        const item = node(g,'article'), row = node(item,'div','','row')
        node(row,'b',m.displayName || m.model || id,'grow').title = id
        button(row,'编辑',() => edit(id,m))
        const {supportEfforts,defaultEffort,capabilities} = snapshot(m)
        for (const v of supportEfforts) node(item,v === defaultEffort ? 'strong':'span',v,'tag')
        node(item,'small',capabilities.map(k=>flags[k]||k).join(' · ') || '未声明额外能力')
      }
    }
  }
  function edit(id, raw) {
    if (busy) return
    say('')
    filter.parentElement.hidden = true
    list.replaceChildren()
    node(list,'h3',raw.displayName || raw.model || id)
    node(list,'small',id)
    const old = snapshot(raw), form = node(list,'form')
    form.setAttribute('aria-label','编辑模型能力')
    function boxes(title, options, selected) {
      const set = node(form,'fieldset')
      node(set,'legend',title)
      const row = node(set,'div','','row')
      return Object.fromEntries(options.map(k=>[k,check(row,k,flags[k] || k,selected.includes(k))]))
    }
    const caps = boxes('模型能力',Object.keys(flags),old.capabilities)
    const levels = boxes('支持的思考强度',[...new Set([...efforts,...old.supportEfforts])],old.supportEfforts)
    const selected = () => Object.keys(levels).filter(k=>levels[k].checked)
    const def = field(form,'默认强度','defaultEffort','select')
    function update(value) {
      const pick = selected()
      def.replaceChildren(new Option(pick.length?'请选择默认强度':'未设置',''),...pick.map(x=>new Option(x,x)))
      def.disabled = !pick.length
      def.required = !!pick.length
      def.value = pick.includes(value) ? value : ''
    }
    update(old.defaultEffort)
    for (const input of Object.values(levels)) input.onchange = () => {
      if (input.checked) caps.thinking.checked = true
      update(def.value)
    }
    caps.always_thinking.onchange = () => { if (caps.always_thinking.checked) caps.thinking.checked = true }
    caps.thinking.onchange = () => {
      if (caps.thinking.checked) return
      caps.always_thinking.checked = false
      for (const input of Object.values(levels)) input.checked = false
      update('')
    }
    const actions = node(form,'footer')
    button(actions,'恢复首次配置',() => save(null))
    button(actions,'取消',() => {say('');render()})
    node(actions,'button','保存修改','primary').type = 'submit'
    form.onsubmit = event => {
      event.preventDefault()
      const capabilities = old.capabilities.filter(k=>!Object.hasOwn(caps,k) || caps[k].checked)
      for (const [key,box] of Object.entries(caps)) if (box.checked && !capabilities.includes(key)) capabilities.push(key)
      save({capabilities,supportEfforts:selected(),defaultEffort:def.value})
    }
    form.querySelector('input').focus()
    async function save(next) {
      if (busy) return
      busy = form.inert = true
      let notice, sent = false
      try {
        const key = await backupKey(id,raw), backup = await ctx.storage.get(key)
        const restore = !next
        if (restore && !backup) return say('尚无本插件保存的首次配置。',true)
        if (restore) next = backup
        const overrides = Object.fromEntries(Object.entries(next).filter(([k,v])=>!same(v,old[k])))
        if (!Object.keys(overrides).length) return say('当前设置与目标一致。')
        const warning = old.capabilities.includes('tool_use') && !next.capabilities.includes('tool_use') ? '\n关闭工具调用可能影响编辑和命令执行。' : ''
        if (!alive() || !confirm(`${restore?'恢复首次配置':'保存模型设置'}：${id}？\n${next.capabilities.map(k=>flags[k]||k).join('、') || '无额外能力'}\n思考档位：${next.supportEfforts.join('、') || '无'} · 默认：${next.defaultEffort || '无'}${warning}`)) return
        say('正在核对模型配置…')
        if (!backup) await ctx.storage.set(key,old)
        const latest = await read()
        if (latest.warnings?.length || !same(latest.models?.[id],raw)) return say('配置有警告或已被其他窗口修改，请刷新后重试。',true)
        if (!alive()) return
        sent = true
        await ctx.core.request('config.save',{patch:{models:{[id]:{overrides}}}})
        const fresh = await read()
        if (!fresh.models?.[id] || !same(snapshot(fresh.models[id]),next)) throw Error()
        data = fresh
        notice = (restore?'已恢复':'已保存')+'并核对。'+(fresh.thinking?.effort && fresh.thinking.effort!==next.defaultEffort ? '全局思考强度可能覆盖模型默认值。':'如聊天框未同步，请重新打开会话。')
      } catch { say(sent?'写入结果未确认，请刷新核对。':'无法核对配置或保留备份，请检查授权后再试。',true) }
      finally { busy = form.inert = false }
      if (notice && alive()) { render(); say(notice) }
    }
  }
  load()
  return dispose
}
export function activate(ctx) {
  register(ctx,'模型管理','M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M9 4v4h4V4zM14 10v4h4v-4zM6 16v4h4v-4z',el=>models(ctx,el))
}
