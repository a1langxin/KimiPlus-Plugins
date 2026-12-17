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
const coreHelp = '请双击「更新公共核心.vbs」后刷新。外置管理需公共核心 1.6 以上，官方版本检测需 1.7 以上，保存内置意向需 1.8 以上。仍可独立编辑模型。'
class CoreIssue extends Error {}
function dynamicBridge(ctx, signal) {
  const name = 'models-local'
  let pending, connected = false
  async function send(action, params) {
    signal.throwIfAborted()
    const res = await ctx.net.fetch('http://127.0.0.1:48177/v1/models', {
      method:'POST', credential:name, headers:{'Content-Type':'application/json'}, body:JSON.stringify({action,...params}),
    }, {signal})
    if (res.status !== 200) throw new CoreIssue(coreHelp)
    const data = JSON.parse(res.body)
    if (data.error) throw new CoreIssue(data.error)
    return data.value
  }
  async function connect() {
    const entry = async () => (await ctx.core.request('credentials.list',{})).items.find(x => x.name === name)
    const current = await entry()
    if (!current?.usable) {
      if (current?.stored) throw new CoreIssue('请解锁 KimiCode+ 凭据库后刷新。')
      const value = Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join('')
      signal.throwIfAborted()
      await ctx.core.request('credentials.save',{name,value})
      if (!(await entry())?.usable) throw new CoreIssue('请检查模型管理的本机凭据权限。')
    }
    if (!/^1\.(?:[6-9]|\d{2,})\./.test(await send('initialize'))) throw new CoreIssue(coreHelp)
    connected = true
  }
  return async (action, params) => {
    try {
      if (!connected) await (pending ??= connect().finally(()=>{pending=null}))
      if (action) return await send(action, params)
    } catch (error) {
      connected = false
      throw error instanceof CoreIssue ? error : new CoreIssue(coreHelp)
    }
  }
}
function desktopMode(runtime) {
  try {
    if (location.pathname.startsWith('/devices/')) return 'remote'
    if (sessionStorage.getItem('kimi-desktop-embedded-server') === '1' || new URLSearchParams(location.search).has('kimi_embedded')) return 'embedded'
    const origin = sessionStorage.getItem('kimi-desktop-server-origin')
    if (runtime && origin === `http://127.0.0.1:${runtime.port}`) return runtime.state
    if (origin) return 'other'
  } catch {}
  return 'unknown'
}
function dynamicControls(head, request) {
  const title = head.querySelector('b')
  const help = button(title,'i',null,'help')
  help.setAttribute('aria-label','模型能力说明')
  const area = node(head,'div','','explanation')
  if ('popover' in area) {
    area.popover = 'auto'
    help.popoverTargetElement = area
  } else {
    area.hidden = true
    help.onclick = () => { area.hidden = !area.hidden; help.setAttribute('aria-expanded',String(!area.hidden)) }
  }
  node(area,'b','模型能力说明')
  const hint = node(area,'small')
  const report = node(area,'div','','version-check')
  const info = node(area,'small')
  const summary = node(head,'div','','row embedded-summary')
  const intent = check(summary,'embedded-intent','希望启用动态 MCP',false)
  const health = node(summary,'span')
  health.setAttribute('role','status')
  const detail = group(area,'接入详情')
  node(detail,'small','当前模型未接入 · 定义送达未验证。暂缺请求归属和实时权限依据。勾选仅保存意向，接入前需另行确认范围。')
  const review = node(detail,'small','请只读复核官方安装版与基线，检查新增请求扩展、选择与撤销、代理权限及上下文。隔离对照 Chat 和 Responses 原生首包与选择后下一包，核对唯一完整定义与未选项，判断是否可减少或停用适配。')
  review.style.userSelect = 'text'
  intent.onchange = () => update('embeddedIntent',{value:intent.checked})
  const backup = group(head,'备用 · 外置 KAP')
  backup.className = 'dynamic backup'
  const toggle = check(backup,'dynamic-enabled','外置兼容',false)
  toggle.parentElement.title = '控制旧版外置 KAP 的定义补入。不会给官方内置后端安装补丁，也不修改各模型选项。'
  const badge = button(head,'检查中',()=>{ expanded = !expanded; draw() },'health')
  badge.setAttribute('aria-controls','dynamic-options')
  backup.id = 'dynamic-options'
  const message = node(head,'div','','dynamic')
  const notice = node(message,'span')
  notice.setAttribute('role','status')
  const switchWindow = button(backup,'退出后接入',()=>update(state.waiting ? 'cancel' : 'handoff'),'handoff')
  const settings = node(backup,'div','','row')
  const login = check(settings,'dynamic-login','登录时打开外置版',false)
  const link = button(settings,'创建桌面快捷方式',()=>update('shortcut'))
  const note = node(backup,'small')
  let state, busy = false, live = true, expanded = false, feedback = '', error = ''
  let comparison, nextCheck = 0
  function showComparison(remote) {
    const status = comparison?.state
    const warning = status === 'changed' || status === 'unknown'
    report.hidden = remote || !state || !status
    info.hidden = remote || !state || !comparison?.baseline
    report.className = warning ? 'version-check error' : 'version-check'
    report.textContent = status === 'changed' ? '官方安装版有变化，请复核双协议动态工具。未自动切换或更新。' :
      status === 'baseline' ? '官方安装版与上次核对一致。' :
      status === 'unknown' ? '无法唯一核对官方安装版，请检查安装目录或更新公共核心。' : ''
    if (!info.hidden) {
      const summary = v => `桌面 ${v?.desktop || '?'} · 服务 ${v?.server || '?'} · KAP ${v?.protocol || '?'} · 指纹 ${v?.controller?.slice(0,12) || '?'}`
      info.textContent = summary(comparison.installed) + (warning ? `。上次核对为 ${summary(comparison.baseline)}。请让 AI 检查官方是否已修复 select_tools 选中后的 Chat 和 Responses 请求，并判断是否还需适配。` : '')
    }
    return warning && !remote && !!state
  }
  function draw() {
    const mode = desktopMode(state?.runtime)
    const ready = mode === 'ready', enabled = !!state?.enabled
    const problem = error || state?.problem
    const remote = mode === 'remote'
    const support = state?.available && !remote
    const stale = ['offline','recovering'].includes(mode)
    const embedded = mode === 'embedded'
    const warning = showComparison(remote)
    const needsSwitch = support && enabled && !ready && mode !== 'recovering' && expanded
    const loginWarning = embedded && enabled && state?.openAtLogin
    summary.hidden = !embedded
    intent.disabled = busy || !state?.embedded || !embedded
    intent.checked = state?.embedded?.requested === true
    intent.indeterminate = !state?.embedded
    health.textContent = !state ? (error ? '核心断开 · 刷新重连' : '检查中') : !state.embedded ? '需核心 1.8' :
      state.embedded.service === 'unavailable' ? '核心已连接 · 适配未开放' : '适配状态待核对'
    backup.hidden = !expanded || remote
    toggle.parentElement.hidden = !expanded
    toggle.disabled = busy || !state || remote || (!state.available && !enabled)
    toggle.checked = enabled
    toggle.indeterminate = !state
    login.disabled = busy || remote || !state || ((!support || !enabled) && !state.openAtLogin)
    login.checked = !!state?.openAtLogin
    link.disabled = busy || !support
    let label, text
    if (remote) { label = '远程窗口'; text = '请在本机窗口管理动态兼容。' }
    else if (state?.waiting) { label = embedded ? '官方内置 · 等待退出' : '等待退出'; text = '3 分钟内从托盘完全退出会打开外置版。可展开备用区取消接入。' }
    else if (embedded) {
      label = '官方内置'
      text = loginWarning ? '当前为官方内置。下次登录将打开外置版，请展开并取消该选项以保留官方模式。' : '使用官方内置后端。外置兼容开关对本窗口无效，内置模式的双协议补全尚未接入。'
    }
    else if (!state) { label = error ? '核心未连接' : '检查中'; text = error }
    else if (!state.available) { label = '缺少组件'; text = '请检查套件中的动态工具兼容目录和运行包。' }
    else if (stale) { label = mode === 'offline' ? '已断开' : '恢复中'; text = mode === 'offline' ? '后端未通过健康检查。请确认当前任务状态后重新接入。' : '后端已退出，正在原地址恢复。请勿重复提交任务。' }
    else if (ready && !enabled) { label = '外置已关闭补入'; text = '本窗口仍连接外置后端。完全退出后使用官方图标即可恢复内置后端。' }
    else if (ready) { label = '外置已接入'; text = '当前为外置 KAP。要恢复官方内置，请取消登录打开外置版，完全退出后从官方图标启动。' }
    else { label = '未确认'; text = '当前窗口的后端无法确认。请核对启动入口。' }
    badge.dataset.tone = stale || problem || warning || loginWarning ? 'bad' : (ready && enabled && !state.waiting) || embedded ? 'ok' : 'neutral'
    badge.textContent = label + (expanded ? ' ▴' : ' ▾')
    badge.setAttribute('aria-expanded',String(expanded))
    badge.title = remote ? '查看远程窗口说明' : '查看外置启动选项'
    badge.setAttribute('aria-label','动态兼容状态，'+label+'，'+badge.title)
    detail.hidden = !embedded
    help.dataset.tone = warning ? 'bad' : 'neutral'
    help.title = warning ? report.textContent : '查看模型能力说明'
    hint.textContent = text
    notice.textContent = problem || (feedback && !stale && !state?.waiting ? feedback : text)
    notice.className = problem || stale ? 'error' : ''
    switchWindow.hidden = !state?.waiting && !needsSwitch
    switchWindow.disabled = busy
    switchWindow.textContent = state?.waiting ? '取消接入' : '退出后用外置版'
    note.textContent = '以上外置选项仅供旧方案使用。官方内置模式请保持登录打开外置版关闭，使用原图标启动。'
    settings.hidden = note.hidden = !expanded || !state || remote
    message.hidden = !((remote && expanded) || loginWarning || problem || feedback || stale || state?.waiting || (state && !state.available && !embedded))
  }
  async function update(action = 'status', params, force = false) {
    if (!live) return
    if (busy) { draw(); return }
    busy = true
    if (action !== 'status') { feedback = error = ''; draw() }
    try {
      const result = await request(action, params)
      if (!live) return
      if (typeof result?.enabled !== 'boolean') throw new CoreIssue(coreHelp)
      state = result
      error = ''
      if (action === 'shortcut') feedback = '已核对桌面快捷方式「Kimi Code（动态工具）」。'
      if (action === 'status' && desktopMode(state.runtime) !== 'remote' && (force || Date.now() >= nextCheck)) {
        nextCheck = Date.now() + 60000
        try {
          const result = await request('desktopCheck',{refresh:force})
          comparison = result?.state ? result : {state:'unknown'}
        } catch { comparison = {state:'unknown'} }
      }
    } catch (e) {
      if (action === 'status') state = undefined
      feedback = ''
      error = e instanceof CoreIssue ? e.message : coreHelp
    } finally {
      busy = false
      if (live) draw()
    }
  }
  toggle.onchange = () => update('set',{key:'enabled',value:toggle.checked})
  login.onchange = () => update('set',{key:'openAtLogin',value:login.checked})
  draw()
  update()
  const timer = setInterval(()=>{ if (!head.ownerDocument.hidden) update() },5000)
  return { refresh:()=>update('status',{},true), dispose:()=>{ live = false; clearInterval(timer) } }
}
const flags = {image_in:'图片输入',video_in:'视频输入',audio_in:'音频输入',tool_use:'工具调用',dynamically_loaded_tools:'动态加载工具',thinking:'深度思考',always_thinking:'始终开启思考'}
const efforts = ['low','medium','high','xhigh','max']
function modelField(raw, key, alternate = key) {
  const local = raw.overrides
  return local?.[key] ?? local?.[alternate] ?? raw[key] ?? raw[alternate]
}
function snapshot(raw) {
  return {
    capabilities: modelField(raw, 'capabilities') ?? [],
    supportEfforts: modelField(raw, 'supportEfforts', 'support_efforts') ?? [],
    defaultEffort: modelField(raw, 'defaultEffort', 'default_effort') ?? '',
  }
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b)
async function backupKey(id, raw) {
  const identity = JSON.stringify([id,raw.provider ?? raw.providerId,raw.model])
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity))
  return 'model-' + Array.from(new Uint8Array(hash),b => b.toString(16).padStart(2,'0')).join('')
}

function groupModels(models, q) {
  const byProvider = new Map()
  for (const [id,m] of Object.entries(models || {})) {
    const p = m.provider || m.providerId || id.split('/')[0]
    if (p.startsWith('managed:') || ![p,id,m.model,modelTitle(id,m)].join(' ').toLowerCase().includes(q)) continue
    if (!byProvider.has(p)) byProvider.set(p,[])
    byProvider.get(p).push([id,m])
  }
  return byProvider
}
function modelTitle(id, model) {
  return modelField(model, 'displayName', 'display_name') || model.model || id
}
function capabilityNames(capabilities, separator) {
  return capabilities.map(key => flags[key] || key).join(separator)
}
function selectedCapabilities(original, boxes) {
  // Keep unrecognized capabilities and preserve their position when a model is edited.
  const result = original.filter(key => !Object.hasOwn(boxes, key) || boxes[key].checked)
  for (const [key, box] of Object.entries(boxes)) {
    if (box.checked && !result.includes(key)) result.push(key)
  }
  return result
}
function modelForm(form, old, save, cancel) {
  form.setAttribute('aria-label','编辑模型能力')
  function boxes(title, options, selected) {
    const set = node(form,'fieldset')
    node(set,'legend',title)
    const row = node(set,'div','','row')
    return Object.fromEntries(options.map(k=>[k,check(row,k,flags[k] || k,selected.includes(k))]))
  }
  const caps = boxes('模型能力',Object.keys(flags),old.capabilities)
  const hint = node(form,'small','模型的「工具调用」和「动态加载工具」仍由官方配置控制。桌面版 1.7.0 的内置后端对通用 Chat 和 Responses 存在已知的定义缺失，勾选本身不代表补全成功。')
  hint.id = 'dynamic-tools-help'
  caps.dynamically_loaded_tools.setAttribute('aria-describedby',hint.id)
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
  button(actions,'取消', cancel)
  node(actions,'button','保存修改','primary').type = 'submit'
  form.onsubmit = event => {
    event.preventDefault()
    const capabilities = selectedCapabilities(old.capabilities, caps)
    save({capabilities,supportEfforts:selected(),defaultEffort:def.value})
  }
  form.querySelector('input').focus()
}

function models(ctx, target, request) {
  const {main, head, say, dispose, alive} = view(ctx,target,'模型能力')
  const controls = dynamicControls(head, request)
  const filter = field(node(main,'search'),'供应商或模型','query','search')
  const list = node(main,'section')
  const read = () => ctx.core.request('config.get',{})
  let data, busy = false, pending = false
  button(head,'刷新',() => { controls.refresh(); load() })
  filter.oninput = render
  function changed(event) {
    if (event.detail?.source === 'kimipp.models') return
    pending = true
    if (!list.querySelector('form')) load(true)
  }
  async function load(silent = false) {
    if (busy) return
    busy = true
    pending = false
    if (!silent) say('正在读取配置…')
    try {
      const fresh = await read()
      if (!alive() || pending) return
      if (silent && same(data?.models,fresh.models) && same(data?.providers,fresh.providers)) return
      data = fresh
      render()
      say('')
    } catch { say('读取失败，请检查配置读取权限后刷新。',true) }
    finally {
      busy = false
      if (pending && alive()) load(silent)
    }
  }
  function render() {
    list.replaceChildren()
    filter.parentElement.hidden = false
    if (!data) return
    const q = filter.value.trim().toLowerCase()
    const byProvider = groupModels(data.models, q)
    if (!byProvider.size) node(list,'p',q ? '没有匹配的模型。' : '请先在官方「模型供应商」设置中添加自定义模型。')
    for (const [p,items] of byProvider) {
      const g = group(list,`${p} · ${items.length}`)
      g.open = true
      for (const [id,m] of items) {
        const item = node(g,'article'), row = node(item,'div','','row')
        node(row,'b',modelTitle(id,m),'grow').title = id
        button(row,'编辑',() => edit(id,m))
        const {supportEfforts,defaultEffort,capabilities} = snapshot(m)
        for (const v of supportEfforts) node(item,v === defaultEffort ? 'strong':'span',v,'tag')
        node(item,'small',capabilityNames(capabilities, ' · ') || '未声明额外能力')
        if (desktopMode() === 'embedded') {
          const protocol = data.providers?.[p]?.type
          const kind = protocol === 'openai' ? 'Chat' : protocol === 'openai_responses' ? 'Responses' : protocol ? '协议不支持' : '协议待核对'
          const enabled = capabilities.includes('tool_use') && capabilities.includes('dynamically_loaded_tools')
          node(item,'small',`${kind} · ${enabled ? '未接入' : '两项能力未同时声明'}`)
        }
      }
    }
  }
  function edit(id, raw) {
    if (busy) return
    say('')
    filter.parentElement.hidden = true
    list.replaceChildren()
    node(list,'h3',modelTitle(id,raw))
    node(list,'small',id)
    const old = snapshot(raw), form = node(list,'form')
    modelForm(form, old, save, () => {
      say('')
      render()
      if (pending) load(true)
    })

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
        if (!alive() || !confirm(`${restore?'恢复首次配置':'保存模型设置'}：${id}？\n${capabilityNames(next.capabilities, '、') || '无额外能力'}\n思考档位：${next.supportEfforts.join('、') || '无'} · 默认：${next.defaultEffort || '无'}${warning}`)) return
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
        window.dispatchEvent(new CustomEvent('ekd:config-saved', {detail:{source:'kimipp.models'}}))
        notice = (restore?'已恢复':'已保存')+'并核对。'+(fresh.thinking?.effort && fresh.thinking.effort!==next.defaultEffort ? '全局思考强度可能覆盖模型默认值。':'如聊天框未同步，请重新打开会话。')
      } catch { say(sent?'写入结果未确认，请刷新核对。':'无法核对配置或保留备份，请检查授权后再试。',true) }
      finally { busy = form.inert = false }
      if (notice && alive()) {
        render()
        say(notice)
        if (pending) load(true)
      }
    }
  }
  const events = ['ekd:official-config-changed', 'ekd:config-saved']
  for (const name of events) window.addEventListener(name, changed)
  load()
  return () => {
    for (const name of events) window.removeEventListener(name, changed)
    controls.dispose()
    dispose()
  }
}
export function activate(ctx) {
  const controller = new AbortController()
  const request = dynamicBridge(ctx,controller.signal)
  ctx.onDispose(()=>controller.abort())
  request().catch(()=>{})
  register(ctx,'模型管理','M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M9 4v4h4V4zM14 10v4h4v-4zM6 16v4h4v-4z',el=>models(ctx,el,request))
}
