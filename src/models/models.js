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
