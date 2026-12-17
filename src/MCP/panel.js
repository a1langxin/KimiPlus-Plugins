function panel(ctx,target,rpc) {
  const host=node(target,'section');host.dataset.ekdpOwned='';host.lang='zh-CN'
  host.style.cssText='display:block;flex:1;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden'
  const theme=t=>{host.style.colorScheme=t?.scheme==='dark'?'dark':'light'}
  theme(ctx.ui.theme())
  const watch=ctx.ui.onThemeChange?.(theme)
  const root=host.attachShadow({mode:'open'})
  node(root,'style',css)
  const main=node(root,'main'),page=node(main,'div','','page')
  const events=new AbortController(), {signal}=events
  let key, scope='user', search='', view, retry, syncTimer
  let files, project, servers, plugins, warnings, api, tools
  const results=new Map()
  const active=token=>!signal.aborted && !token.aborted && context(ctx).key===key
  function cancelView() {
    clearTimeout(syncTimer);clearTimeout(retry);view?.abort()
  }
  function beginView() {
    cancelView()
    view=new AbortController()
    page.replaceChildren();main.scrollTop=0;page.inert=false
    return view.signal
  }
  async function load() {
    const current=context(ctx), token=beginView()
    key=current.key
    results.clear()
    node(page,'p','正在读取 MCP 服务器…')
    const snapshot=await readServices(ctx,rpc,current,signal)
    if (!active(token)) return
    ;({files,project,servers,plugins,warnings,api,tools}=snapshot)
    if (!files[scope]) scope=files.user?'user':files.project?'project':'user'
    home()
    if (!files.user && warnings.some(x=>x.includes(offline))) {
      const list=view.signal
      retry=setTimeout(()=>{if (active(list) && !page.inert) load()},12000)
    }
  }
  function resultKey(row) { return JSON.stringify([row.local?scope:'host',row.id]) }
  async function testRow(row,token,automatic=false) {
    if (!active(token) || (!automatic && row.probe?.state==='pending')) return
    const timeout=AbortSignal.timeout(Math.min(125000,(row.config?.startupTimeoutMs || 30000)+6000))
    const requestSignal=AbortSignal.any([token,timeout])
    row.probe={state:'pending',label:'连接中'};row.update?.()
    let result
    try {
      if (automatic) {
        const matches=servers.filter(s=>(s.name || s.id)===row.id)
        const c=matches[0]?.config || matches[0]
        ensure(matches.length===1 && c?.enabled!==false && !c?.command && (c?.url || ['http','sse'].includes(c?.transport)), '宿主尚未确认远程服务，请稍后点击测试连接。')
      }
      const known=[...(tools?.get(toolId(row.id)) || []),...toolDefinitions(row.live?.tools)]
      result=await probeServer(ctx,api,row,project,requestSignal,known)
      if (!result) {
        const current=await sessionTools(ctx,context(ctx).sessionId,requestSignal)
        const available=current?.get(toolId(row.id))?.filter(t=>t.active)
        result={state:'ok',label:available?.length?'当前会话已加载工具，独立测试结果不可用':'已启用，当前宿主未提供检测结果'}
      }
    } catch(e) {
      result=timeout.aborted?{state:'bad',label:'连接超时，请检查网络或超时设置'}:
        e instanceof Issue?{state:'ok',label:e.message}:{state:'bad',label:failureReason(e?.status || e?.message)}
    }
    if (!active(token)) return
    results.set(resultKey(row),result);row.probe=result;row.update?.()
  }
  function home(notice='',changed) {
    const token=beginView()
    node(page,'h1','MCP 服务器')
    const filters=node(page,'div','','bar filters')
    const selector=scopeSelect(filters,files,scope,next=>{scope=next;search='';home()})
    if (!files.project && scope!=='file') selector.title='打开受信任的本机项目会话后可管理项目配置'
    if (project && scope==='project') selector.title=project.cwd
    const total=node(filters,'span','MCP ','total'), count=node(total,'small')
    const find=node(filters,'search');icon(find,'search')
    const input=node(find,'input');input.type='search';input.name='search';input.value=search
    input.placeholder='搜索 MCP 服务器…';input.setAttribute('aria-label','搜索 MCP 服务器')
    const info=node(page,'output',notice,'notice');info.setAttribute('role','status')
    const list=node(page,'div')
    const groups=groupsFor(files,scope,scope==='file'?[]:servers,scope==='file'?[]:plugins)
    const rows=groups.flatMap(group=>group.rows)
    for (const row of rows) row.probe=results.get(resultKey(row))
    const auto=rows.filter(r=>r.local && changed?.has(r.id) && r.enabled && !r.overridden && r.config.url && !r.config.command)
    for (const row of auto) row.probe={state:'pending',label:'正在同步服务'}
    if (scope!=='file' && warnings.length) node(page,'p',warnings.join(' '),'notice danger')
    function draw() {
      list.replaceChildren()
      const q=search.trim().toLowerCase()
      let n=0
      for (const [i,group] of groups.entries()) {
        const rows=group.rows.filter(r=>[r.name,r.alias,r.id,group.title,r.config && summary(r.config)].some(s=>s?.toLowerCase().includes(q)))
        if (i && !rows.length) continue
        n+=rows.length
        const block=node(list,'section','','group'), head=node(block,'div','','bar')
        const title=node(head,'h3',group.title+' ');node(title,'small',String(rows.length))
        if (!i) {
          menu(head,info,token)
          tool(head,'refresh','刷新服务',()=>scope==='file'?reloadFile(info,token):load())
          const add=button(head,'',()=>edit(),'primary');icon(add,'plus');add.append('新建')
          add.disabled=!files[scope]
          if (add.disabled) add.title='请连接公共增强核心，或在更多菜单中打开文件'
        }
        const box=node(block,'div','','rows')
        if (!rows.length) node(box,'p',q?'没有匹配的已安装服务':files[scope]?'还没有自装服务，点击「新建」添加。':'请连接公共增强核心，或从「…」打开配置文件。','empty')
        for (const row of rows) renderRow(box,row,token)
      }
      count.textContent=String(n)
    }
    input.oninput=()=>{search=input.value;draw()}
    draw()
    if (scope==='file') return
    async function sync() {
      const [list,session]=await Promise.all([
        changed?runtimeServers(ctx,project,token).catch(()=>null):null,
        sessionTools(ctx,context(ctx).sessionId,token).catch(()=>undefined)
      ])
      if (!active(token)) return
      if (changed) servers=list || []
      tools=session
      for (const row of rows) {
        if (changed && !row.overridden) row.live=servers.find(s=>(s.name || s.id)===row.id)
        row.update?.()
      }
      async function run() {
        while (auto.length && active(token)) await testRow(auto.shift(),token,true)
      }
      await Promise.all([run(),run()])
    }
    if (changed || context(ctx).sessionId) syncTimer=setTimeout(sync,1750)
  }
  async function openFile(file,handle,info,token) {
    try {
      ensure(file.size<=2097152,'请选择 2 MB 以内的 JSON 文件。')
      const text=await file.text(),data=json(text,'配置文件')
      ensure(object(data?.mcpServers) && Object.values(data.mcpServers).every(object),'文件应包含 mcpServers 对象。')
      if (!active(token)) return
      files.file=manualFile(data,handle?.name.toLowerCase()==='mcp.json'?handle:null,text)
      scope='file';search='';home()
    } catch(e) { info.textContent=message(e) }
  }
  async function reloadFile(info,token) {
    const file=files.file.handle
    if (!file) { info.textContent='正在编辑副本，保存时将导出 mcp.json。';return }
    try { await openFile(await file.getFile(),file,info,token) }
    catch { info.textContent='请重新选择文件。' }
  }
  function menu(parent,info,token) {
    const wrap=node(parent,'div','','menu')
    const trigger=tool(wrap,'more','更多操作',()=>toggle(options.hidden))
    const options=node(wrap,'div','','options')
    function toggle(open) { options.hidden=!open;trigger.setAttribute('aria-expanded',String(open)) }
    toggle(false)
    wrap.onfocusout=e=>{if (!wrap.contains(e.relatedTarget)) toggle(false)}
    wrap.onkeydown=e=>{if (e.key==='Escape') {toggle(false);trigger.focus()} }
    const option=(title,fn)=>button(options,title,()=>{toggle(false);fn()})
    const input=node(wrap,'input');input.type='file';input.accept='.json';input.hidden=true
    input.onchange=()=>{if (input.files[0]) openFile(input.files[0],null,info,token);input.value=''}
    if (window.showOpenFilePicker) option('打开 mcp.json',async()=>{
      try {
        const [handle]=await window.showOpenFilePicker({types:[{description:'MCP 配置',accept:{'application/json':['.json']}}]})
        await openFile(await handle.getFile(),handle,info,token)
      } catch(e) { if (e.name!=='AbortError') info.textContent='请选择「只读导入」后导出副本。' }
    })
    option('只读导入',()=>input.click())
    option('新建配置副本',()=>{files.file=manualFile({mcpServers:{}});scope='file';search='';home()})
    if (scope==='file') option('返回本机配置',()=>{scope='user';search='';load()})
  }
  function renderRow(parent,row,token) {
    const article=node(parent,'article'), line=node(article,'div','','line')
    const item=button(line,'',()=>{details.hidden=!details.hidden;item.setAttribute('aria-expanded',String(!details.hidden))},'item')
    item.setAttribute('aria-expanded','false')
    const avatar=node(item,'span');icon(avatar,row.plugin?'plugin':'cable')
    if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,/i.test(row.icon)) {
      const img=node(avatar,'img');img.alt='';img.onerror=()=>img.remove();img.src=row.icon
    }
    const text=node(item,'span','','identity');node(text,'span',row.name)
    const sub=node(text,'small')
    const details=node(article,'div','','details');details.hidden=true
    const status=node(details,'p');status.setAttribute('role','status')
    const actions=node(details,'div','','bar')
    const error=node(details,'output','','danger');error.setAttribute('role','status')
    const session=node(details,'p'), catalog=node(details,'div')
    const progress=node(avatar,'progress');progress.setAttribute('aria-label','连接中')
    let test
    row.update=()=>{
      const [state,label]=statusOf(row)
      const loaded=tools?.get(toolId(row.id)) || []
      const available=loaded.filter(t=>t.active)
      const known=scope!=='file' && !row.overridden
      const inSession=known && available.length>0
      avatar.className='avatar '+state
      progress.hidden=state!=='pending'
      if (test) test.disabled=state==='pending' || state==='off'
      status.textContent=label+' · '+row.id
      status.classList.toggle('danger',state==='bad')
      session.hidden=!known
      session.textContent=!tools?'当前会话工具清单不可用':inSession?`当前会话可用 · ${available.length} 个工具`:
        loaded.length?'当前会话的工具已停用':row.enabled?'当前会话未加载工具，新增配置请新建会话。':'当前会话未加载工具'
      item.title=row.name+' · '+label+(known?' · '+session.textContent:'')+' · 点击展开操作'
      sub.textContent=row.local?summary(row.config):row.plugin?(inSession && state==='ok'?'当前会话可用 · 配置随插件管理':label+' · 配置随插件管理'):label+' · 宿主提供'
      if (row.local && (row.overridden || row.probe || state==='bad')) sub.textContent=label+' · '+sub.textContent
      const open=new Set(Array.from(catalog.querySelectorAll('details[open]'),el=>el.dataset.source))
      catalog.replaceChildren()
      const {groups,describe,incomplete}=toolCatalog(row,loaded,known)
      for (const [source,items] of groups) {
        const list=node(catalog,'details');list.dataset.source=source;list.open=open.has(source)
        node(list,'summary',`${source} · ${items.length}`)
        const definitions=node(list,'dl','','definitions')
        for (const tool of items) {
          const name=node(definitions,'dt',tool.name)
          if (tool.active===false) node(name,'small','（已停用）')
          const description=describe(tool)
          const body=node(definitions,'dd')
          const first=description.split(/\r?\n/,1)[0]
          const preview=first.length>180?first.slice(0,180)+'…':first
          node(body,'span',preview)
          if (preview!==description) {
            const more=node(body,'details')
            more.dataset.source=source+':'+tool.name;more.open=open.has(more.dataset.source)
            node(more,'summary','完整说明')
            node(more,'div',description)
          }
        }
      }
      if (incomplete) node(catalog,'p','测试结果中的工具与说明无法完整区分，请以会话工具清单为准。')
    }
    if (row.local) {
      const toggle=node(line,'input','','switch');toggle.type='checkbox';toggle.checked=row.enabled;toggle.name=row.name
      toggle.setAttribute('role','switch');toggle.setAttribute('aria-label','启用 '+row.name)
      toggle.onchange=async()=>{
        if (await commit(scope,{action:'toggle',name:row.name,enabled:toggle.checked},error)) return
        toggle.checked=row.enabled
        if (error.textContent) {details.hidden=false;item.setAttribute('aria-expanded','true')}
      }
      button(actions,'编辑',()=>edit(row))
    }
    if (row.enabled && !row.overridden && scope!=='file') {
      test=button(actions,'测试连接',()=>testRow(row,token))
      test.title=row.config?.url?'检测连接并获取工具清单':'测试可能启动对应的本地进程'
    }
    if (row.local) button(actions,'移除',()=>{
      if (confirm(`从当前配置移除「${row.name}」？`)) commit(scope,{action:'remove',name:row.name},error)
    },'danger')
    row.update()
  }
  function edit(row) {
    const top=main.scrollTop,token=beginView()
    editor(page,files,scope,row,commit,()=>{if (active(token)) {home();main.scrollTop=top}})
  }
  async function commit(destination,change,error) {
    const token=view.signal,top=main.scrollTop
    if (page.inert || !active(token)) return false
    page.inert=true;error.textContent=''
    try {
      const file=files[destination]
      const next=destination==='file'?await file.save(change,()=>active(token)):await rpc(change.action,{
        ...change,scope:destination,revision:file.revision,...(destination==='project'?project:{})
      })
      if (!next || !active(token)) return false
      files[destination]=next;scope=destination
      if (change.action==='save') search=''
      let changed
      if (scope!=='file') {
        changed=new Set(change.entries?Object.keys(change.entries):[change.name])
        for (const name of changed) results.delete(JSON.stringify([scope,name]))
        servers=servers.filter(s=>!changed.has(s.name || s.id))
      }
      home(scope==='file'?(next.handle?'已写入并核对所选文件。':'已请求导出，请检查下载的 mcp.json。'):change.action==='toggle'?'':'配置已保存，新建会话后加载。',changed)
      if (change.action!=='save') main.scrollTop=top
      return true
    } catch(e) {
      if (active(token)) error.textContent=message(e)
      return false
    } finally { if (active(token)) page.inert=false }
  }
  const timer=setInterval(()=>{
    if (context(ctx).key!==key) {search='';scope='user';load()}
  },900)
  load()
  return ()=>{events.abort();cancelView();clearInterval(timer);watch?.dispose();host.remove()}
}
export function activate(ctx) {
  const life=new AbortController(),rpc=bridge(ctx,life.signal)
  rpc().catch(()=>{})
  const mounted=ctx.rightPanel.mount({title:'MCP 管理',width:660,render:target=>panel(ctx,target,rpc)})
  const entry=ctx.entry.add({id:'open',title:'MCP 管理',icon:'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4',open:()=>mounted.open()})
  ctx.onDispose(()=>{life.abort();entry.dispose();mounted.dispose()})
}
