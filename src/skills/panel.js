function skills(ctx,target,rpc,openFiles,ready) {
  const {head,main,say,root,alive,dispose}=view(ctx,target,'技能管理')
  const events=new AbortController()
  let rows=[],busy=false,editing=false,connected=false,version=0,retry,scope=desktop().scope
  node(root,'style',`
    search{display:flex;gap:8px;align-items:center;padding:10px 15px 5px}search .field{margin:0;flex:1}search .field:last-child{flex:0 1 114px}
    .summary{padding:0 15px 8px;border-bottom:1px solid var(--line);margin:0}.entries{background:var(--tint);border-radius:10px}
    article{padding:9px 10px}article:last-child{border:0}article details{flex:1;padding:0;border:0;min-width:0}article summary{display:block;font-weight:500}article small{margin:2px 0 0}article details:not([open]) summary>*{white-space:nowrap;display:block;overflow:hidden;text-overflow:ellipsis}article details[open] summary{color:var(--ink)}article .row{margin-top:6px}article.row{flex-wrap:nowrap;margin:0}h3 small{font-weight:400}h3.row{margin-top:10px}
    input[role=switch]{appearance:none;display:flex;align-items:center;cursor:pointer;width:34px;height:19px;border:0;border-radius:20px;padding:2px;background:color-mix(in srgb,CanvasText 52%,Canvas)}input[role=switch]:checked{background:var(--ink);justify-content:end}input[role=switch]:before{content:'';height:15px;width:15px;border-radius:50%;background:light-dark(white,#15202f)}
    @media(forced-colors:active){input[role=switch]{appearance:auto}input[role=switch]:before{display:none}}
    .check{flex:none;min-width:36px}output{max-height:26%;overflow:auto}code{user-select:all}.tag{margin-top:0}header{gap:5px}header button{padding-inline:8px}
  `)
  const tools=node(head,'div','','row')
  button(tools,'刷新',()=>load('',true))
  button(tools,'离线文件',openFiles)
  const add=button(tools,'新建技能',()=>edit(),'primary')
  const bar=node(root,'search'), summary=node(root,'small','','summary')
  main.before(bar,summary)
  const query=field(bar,'搜索技能','q','search'), filter=field(bar,'筛选','source','select')
  query.placeholder='名称、描述或插件'
  for (const name of ['全部','我的技能','已停用','插件','Kimi 内置','当前项目','旧版停用']) node(filter,'option',name).value=name
  query.oninput=filter.onchange=()=>render()
  function lock(value) {
    busy=value;tools.inert=main.inert=bar.inert=value
    add.disabled=!connected
  }
  function render(focus) {
    if (editing) return
    const q=query.value.trim().toLowerCase(), groups=new Map(), f=filter.value
    const matches=rows.filter(x=>(f==='全部'||f===x.kind||f==='旧版停用'&&x.legacy||f==='已停用'&&!x.enabled) && [x.name,x.alias,x.description,x.group,x.path].some(s=>s?.toLowerCase().includes(q)))
    const old=rows.filter(x=>x.legacy).length
    summary.textContent=`共 ${rows.length} 个 · 已停用 ${rows.filter(x=>!x.enabled).length} 个`+(old?` · 旧版停用、本机开启 ${old} 个`:'')+(matches.length!==rows.length?` · 筛选出 ${matches.length} 个`:'')
    for (const item of matches) {
      if (!groups.has(item.group)) groups.set(item.group,[])
      groups.get(item.group).push(item)
    }
    const top=main.scrollTop
    main.replaceChildren()
    if (!matches.length) node(main,'p',rows.length?'没有匹配的技能。':connected?'暂无技能。':'请连接公共增强核心。')
    for (const [title,items] of groups) {
      const heading=node(main,'h3','','row'), p=items[0].plugin
      node(heading,'span',title,'grow');node(heading,'small',String(items.length))
      if (p?.managed) node(heading,'small','托管')
      else if (p && items[0].canManage) button(heading,p.enabled?'停用插件':'启用插件',()=>togglePlugin(p))
      else if (p) node(heading,'small','只读')
      const box=node(main,'section','','entries')
      for (const item of items) {
        const row=node(box,'article','','row'), info=node(row,'details'), title=node(info,'summary')
        node(title,'span',item.name);node(title,'small',item.description||item.issue||'暂无说明')
        if (item.alias && item.alias!==item.name) node(info,'small',item.alias)
        if (item.path) node(info,'code',item.path)
        if (item.reason) node(info,'small',item.reason)
        if (item.link) node(info,'small','链接目录，开关仅影响 Kimi。')
        if (item.editable) {
          const actions=node(info,'div','','row')
          button(actions,'移到回收站',()=>remove(item),'danger')
          button(row,'编辑',()=>edit(item)).setAttribute('aria-label','编辑 '+item.name)
        }
        if (item.legacy) node(row,'small','旧版停用','tag')
        if (item.duplicate) node(row,'small','同名联动','tag')
        if (item.canToggle) {
          const label=node(row,'label','','check'), input=node(label,'input')
          input.type='checkbox';input.setAttribute('switch','');input.checked=item.enabled
          if (!('switch' in input)) input.setAttribute('role','switch')
          input.name=item.id;input.setAttribute('aria-label','启用 '+item.name)
          label.title=item.enabled?'停用':'启用'
          input.onchange=async()=>{
            await toggle(item,input.checked)
            if (input.isConnected) {
              input.checked=item.enabled
              input.focus({preventScroll:true})
            }
          }
          if (focus===item.original) input.focus({preventScroll:true})
        } else node(row,'small',item.issue?'需检查':!item.enabled?'已停用':item.kind==='我的技能'?'只读':'已启用')
      }
    }
    main.scrollTop=top
  }
  async function load(notice='',refresh=false,focus) {
    clearTimeout(retry)
    const ticket=++version
    scope=desktop().scope
    lock(true);say(notice||'正在读取技能…')
    const [local,host]=await Promise.allSettled([rpc('list'),catalog(refresh)])
    if (!alive() || ticket!==version) return
    if (scope!==desktop().scope) return load('',refresh)
    const warnings=[]
    connected=local.status==='fulfilled'
    if (!connected) {
      warnings.push(local.reason.message)
      retry=setTimeout(()=>{if (alive()&&!editing&&!busy) load()},6000)
    } else warnings.push(...local.value.warnings)
    const mine=local.value?.items.map(x=>({...x,kind:'我的技能'}))||[]
    if (host.status==='rejected') warnings.push('桌面技能接口不可用。')
    else warnings.push(...host.value.warnings)
    const other=host.value?.rows||[]
    mine.sort((a,b)=>a.original.localeCompare(b.original))
    rows=[...mine,...other.sort((a,b)=>a.group.localeCompare(b.group)||a.name.localeCompare(b.name))]
    const selected=focus && mine.find(x=>x.original===focus)
    if (selected && host.value?.live.length) {
      const norm=path=>path?.replaceAll('\\','/').toLowerCase()
      const listed=host.value.live.some(x=>norm(x.path)===norm(focus))
      const sameName=host.value.live.some(x=>x.name.toLowerCase()===selected.name.toLowerCase() && norm(x.path)!==norm(focus))
      if (sameName) warnings.push('还有其他来源提供同名技能，/ 中仍会显示该名称。')
      else if (listed!==selected.enabled) warnings.push('项目技能状态与本机不一致，请点刷新核实。')
    }
    lock(false);render(focus);say([notice,...warnings].filter(Boolean).join(' '),!!warnings.length)
  }
  function editor(value) {
    editing=tools.hidden=bar.hidden=summary.hidden=value
    main.replaceChildren();main.scrollTop=0
  }
  async function change(work,notice,focus) {
    if (busy) return
    lock(true);say('正在保存…')
    try { await work() }
    catch(e) { if (alive()) {lock(false);say(e.message||'操作失败，请刷新核对。',true)} return }
    if (!alive()) return
    if (editing) editor(false)
    await load(notice?notice+' 请在新会话中使用。':'',true,focus)
  }
  function toggle(item,enabled) {
    if (!ready()) return say('当前桌面端无法同步 / 技能列表，请检查版本后刷新。',true)
    return change(()=>rpc('setEnabled',{id:item.id,revision:item.revision,enabled}),'',item.original)
  }
  function togglePlugin(p) {
    const action=p.enabled?'停用':'启用'
    if (!confirm(`确认${action}整个插件「${p.displayName||p.id}」？其技能、MCP 和其他工具会一起${action}。`)) return
    change(async()=>{
      const {api}=await desktopClient(), current=(await api.listPlugins()).find(x=>x.id===p.id)
      if (!current || current.managed || current.enabled!==p.enabled || typeof api.setPluginEnabled!=='function') throw Error('插件状态或管理权限已变化，请刷新。')
      await api.setPluginEnabled(p.id,!p.enabled)
      if (!(await api.listPlugins()).some(x=>x.id===p.id && x.enabled===!p.enabled)) throw Error('插件状态未更新，请刷新核实。')
    },`已${action}插件。`)
  }
  function remove(item) {
    if (confirm(`将「${item.name}」整个文件夹和附属文件移到回收站？\n共用目录的应用也会受影响。\n${item.path}`)) change(()=>rpc('remove',{id:item.id,revision:item.revision,confirm:item.name}),'已移到回收站。')
  }
  async function edit(item) {
    if (busy) return
    let source
    if (item) {
      const ticket=++version
      lock(true)
      try { source=(await rpc('read',{id:item.id,revision:item.revision})).source }
      catch(e) { if (ticket===version) {lock(false);say(e.message,true)} return }
      if (!alive() || ticket!==version) return
      lock(false)
    }
    editor(true);say('')
    const title=item?'编辑技能':'新建技能', form=node(main,'form')
    form.setAttribute('aria-label',title);node(form,'h3',title)
    node(form,'p',item?item.path:'保存到 ~/.agents/skills/，供本机应用共用。')
    let name,description
    if (!item) {
      name=field(form,'名称（小写字母、数字、短横线）','name');name.pattern='[a-z0-9]+(-[a-z0-9]+)*';name.maxLength=64;name.required=true
      description=field(form,'使用场景','description','textarea');description.maxLength=1024;description.required=true
    }
    const text=field(form,item?'SKILL.md 全文':'技能正文（Markdown）','source','textarea',source)
    text.rows=16;text.required=true
    const actions=node(form,'footer')
    button(actions,'取消',()=>{editor(false);load()})
    node(actions,'button','保存到本机','primary').type='submit'
    form.onsubmit=e=>{
      e.preventDefault()
      if (item && !confirm('覆盖本机技能文件？使用该文件的应用也会看到这次修改。')) return
      change(()=>item?rpc('save',{id:item.id,revision:item.revision,source:text.value}):rpc('create',{name:name.value,description:description.value,body:text.value}),'技能已保存。')
    }
    ;(name||text).focus()
  }
  window.addEventListener('ekd:active-session',()=>{
    if (scope!==desktop().scope && !editing && !busy) load()
  },{signal:events.signal})
  load()
  return ()=>{version++;events.abort();clearTimeout(retry);dispose()}
}
export function activate(ctx) {
  const life=new AbortController(), rpc=bridge(ctx,life.signal)
  const ready=watchCatalog(life.signal)
  rpc().catch(()=>{})
  ctx.onDispose(()=>life.abort())
  register(ctx,'技能管理','M6 3h12l3 3v12l-3 3H6l-3-3V6zm4 5h8m-8 4h8m-8 4h5',target=>{
    let cleanup
    function show(local=true) {
      cleanup?.()
      cleanup=local?skills(ctx,target,rpc,()=>show(false),ready):files(ctx,target,()=>show())
    }
    show()
    return ()=>cleanup?.()
  })
}
