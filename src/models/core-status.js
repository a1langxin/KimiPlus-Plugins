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
