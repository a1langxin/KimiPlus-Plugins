function placeToolbarSlot(slot) {
  const bar = slot.parentElement
  if (!bar?.matches('.toolbar, .composer-toolbar, .composer-actions, .composer-footer, .toolbar-left')) return () => {}
  function align() {
    if (!bar.contains(slot)) {
      if (!bar.isConnected || slot.isConnected || !slot.parentElement?.matches('.toolbar-left')) return
      bar.append(slot)
    }
    const [left = bar, extraGroup] = bar.querySelectorAll(':scope > .toolbar-left')
    if (extraGroup) return
    const [prompt, extraPrompt] = left.querySelectorAll(':scope > .xtools-prompt-trigger')
    const [pill, extraPill] = left.querySelectorAll(':scope > .perm-pill')
    if (extraPrompt || extraPill || (!prompt && !pill)) return
    const neighbor = prompt ? prompt.nextElementSibling : pill.previousElementSibling
    if (neighbor === slot) return
    const before = prompt ? prompt.nextSibling : pill
    if (typeof left.moveBefore === 'function' && left.isConnected === slot.isConnected) left.moveBefore(slot, before)
    else left.insertBefore(slot, before)
  }
  align()
  const order = new MutationObserver(records => {
    if (records.some(({ target }) => target === bar || (target.parentElement === bar && target.matches('.toolbar-left')))) align()
  })
  order.observe(bar, { childList:true, subtree:true })
  return () => order.disconnect()
}

function createGitLanes(list) {
  const orange = 'light-dark(#d66a00,#ffac50)'
  const colors = ['light-dark(#1876ed,#69afff)','light-dark(#288653,#67d49d)','light-dark(#9250c8,#c193ff)',
    'light-dark(#bd4772,#ff91b9)','light-dark(#007e92,#55cddd)','light-dark(#906527,#e7c174)']
  const lanes = []
  let alternate = false, widest = 0
  const x = i=>18+i*18
  function free(start) {
    while (lanes[start]) start++
    return start
  }
  function color(at) {
    if (!at) return orange
    const used = new Set(lanes.map(lane=>lane?.color))
    const preferred = colors[alternate?1:0]
    const chosen = used.has(preferred) ? colors.find(c=>!used.has(c)) : preferred
    alternate = chosen===colors[0]
    return chosen ?? colors[(at-1)%colors.length]
  }
  function shape(parent,tag,attrs) {
    const node = list.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag)
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value)
    parent.append(node)
    return node
  }
  function route(from,to) {
    const a = x(from), b = x(to)
    return a===b ? `M${a} 20V60` : `M${a} 20C${a} 35 ${b} 38 ${b} 60`
  }
  return function draw(row,item) {
    let at = lanes.findIndex(lane=>lane?.id===item.id)
    if (at<0) at = free(0)
    const ink = lanes[at]?.color ?? color(at)
    const svg = shape(row,'svg',{'aria-hidden':true,width:'100%',height:40,fill:'none','stroke-width':2})
    function connect(from,to) {
      const lane = lanes[to]
      const path = shape(svg,'path',{d:route(from,to),stroke:lane.color})
      lane.incoming.push({from,path})
    }
    lanes.forEach((lane,i)=>{
      if (!lane) return
      if (lane.id===item.id) {
        if (i!==at) for (const edge of lane.incoming) edge.path.setAttribute('d',route(edge.from,at))
        lanes[i] = null
      } else {
        lane.incoming = []
        connect(i,i)
      }
    })
    item.parents.forEach((id,index)=>{
      let to = index ? lanes.findIndex(lane=>lane?.id===id) : at
      if (to<0) to = free(at+1)
      lanes[to] ??= {id,color:index?color(to):ink,incoming:[]}
      connect(at,to)
    })
    while (lanes.length && !lanes.at(-1)) lanes.pop()
    const width = x(Math.max(at,lanes.length-1))+20
    if (width>widest) { widest = width; list.style.setProperty('--lanes',width+'px') }
    shape(svg,'circle',{cx:x(at),cy:20,r:4,fill:ink,stroke:'var(--paper)','stroke-width':1.8})
  }
}

function openEnhancedGitGraph(root,request,{el,button,icon},repo) {
  const dialog = el(root,'dialog')
  dialog.setAttribute('aria-labelledby','git-graph-title'); dialog.setAttribute('closedby','any')
  dialog.innerHTML = `<style>
    dialog:modal{margin:auto;padding:0;width:min(1160px,96vw);height:min(800px,91dvh);max-width:none;max-height:none;display:flex;flex-direction:column;overflow:hidden;overscroll-behavior:contain}
    dialog::backdrop{background:#1115;overflow:hidden;overscroll-behavior:contain}
    dialog header{padding:8px 12px 8px 18px;border-bottom:1px solid var(--line)}dialog h1{font-size:15px;font-weight:600;margin:0;flex:none}dialog header small{margin-left:6px}
    .history{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;--lanes:38px}
    .history .columns{display:grid;grid-template-columns:var(--lanes) minmax(200px,1fr) 118px 118px 94px;align-items:center;min-width:calc(var(--lanes) + 530px);width:100%;height:40px;padding:0;gap:0;border-radius:0;font-size:13px}
    .columns>span{padding:0 10px}.columns.heading{position:sticky;top:0;z-index:1;background:var(--paper);color:var(--muted);border-bottom:1px solid var(--line);height:34px}.heading span+span{border-left:1px solid var(--line)}.columns[aria-pressed=true],.columns[aria-pressed=true]:hover{background:var(--wash)}
    .records .columns>svg{display:block;position:relative;pointer-events:none;overflow:visible}.records .columns:last-child>svg{overflow:hidden}
    .records .columns>svg path{stroke-opacity:.72}.records .stamp,.records .author,.records .sha{color:var(--muted)}
    .columns .subject{display:flex;align-items:center;gap:6px;min-width:0;border-left:1px solid var(--line);height:100%}
    .columns .merge{display:inline-flex;flex:none}.columns .merge svg{width:14px;height:14px;color:light-dark(#146ae0,#80baff)}
    .columns .refs{display:flex;flex:none;gap:4px;max-width:44%;overflow:hidden}.columns .refs:empty{display:none}
    .columns .ref{flex:none;font-size:12px;line-height:1.6;padding:0 5px;color:var(--ink);background:var(--wash);border:1px solid var(--line);border-radius:5px;max-width:100%}.columns .head{border-color:var(--ink)}.stamp{font-variant-numeric:tabular-nums}.sha{font:13px Consolas,monospace}
    .detail{flex:none;border-top:1px solid var(--line);background:var(--tint);padding:9px 18px;max-block-size:34%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;font-size:13px;line-height:1.45}.detail dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 14px;margin:0}.detail dt{color:var(--muted)}.detail dd{margin:0;overflow-wrap:anywhere}.detail .sha{line-height:inherit}.history>.more{margin:6px auto;color:var(--ink)}
    @media(max-width:740px){.history .columns{grid-template-columns:var(--lanes) minmax(126px,1fr) 78px;min-width:calc(var(--lanes) + 204px)}.columns .stamp,.columns .author{display:none}.columns>span{padding:0 5px}.columns .ref:not(.head){display:none}.detail{padding:10px}}
  </style><header class="row"><h1 id="git-graph-title">Git 图谱</h1><small class="grow cut"></small></header>
  <div class="history" role="region" aria-label="提交记录" tabindex="0"><div class="columns heading"><span>图</span><span>描述</span><span class="stamp">日期</span><span class="author">作者</span><span>提交</span></div><div class="records"></div></div>
  <section class="detail" aria-label="提交详情" hidden></section>`
  const bar = dialog.querySelector('header'), list = dialog.querySelector('.history'), records = dialog.querySelector('.records'), detail = dialog.querySelector('.detail')
  bar.querySelector('small').textContent = repo
  const refresh = button(bar,'刷新图谱','refresh',()=>load(true),'icon')
  button(bar,'关闭图谱','close',()=>dialog.close(),'icon').autofocus = true
  const failure = el(list,'div',null,'error')
  failure.setAttribute('role','alert')
  const more = button(list,'加载更多','',()=>load(false),'more')
  const date = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  let draw, selected, generation = 0, offset = 0
  function select(row,item) {
    selected?.setAttribute('aria-pressed','false'); selected = row; row.setAttribute('aria-pressed','true')
    detail.hidden = false; detail.replaceChildren(); detail.scrollTop = 0
    const meta = el(detail,'dl')
    for (const [label,value] of [['描述',item.subject||'无标题'],['提交',item.id],['作者',item.author+' · '+new Date(item.time).toLocaleString()],['父提交',item.parents.join(' ')||'首次提交'],['引用',item.refs||'无']]) {
      el(meta,'dt',label); el(meta,'dd',value,['提交','父提交'].includes(label)?'sha':'')
    }
    if (row.matches(':focus')) row.scrollIntoView({block:'nearest'})
  }
  function append(item) {
    const row = el(records,'button',null,'columns'); row.type = 'button'; row.setAttribute('aria-pressed','false')
    draw(row,item)
    const desc = el(row,'span',null,'subject')
    if (item.refs) {
      const refs = el(desc,'span',null,'refs')
      refs.title = item.refs
      for (const ref of item.refs.split(/, | -> /).filter(Boolean)) el(refs,'span',ref,'ref cut'+(ref==='HEAD'?' head':''))
    }
    el(desc,'span',item.subject||'无标题','cut')
    if (item.parents.length>1) {
      const mark = el(desc,'span',null,'merge')
      mark.title = `合并提交 · ${item.parents.length} 个父提交`
      mark.setAttribute('role','img'); mark.setAttribute('aria-label',mark.title)
      mark.append(icon('merge'))
    }
    el(row,'span',date.format(item.time),'stamp cut')
    el(row,'span',item.author,'author cut'); el(row,'span',item.id.slice(0,8),'sha')
    row.onclick = ()=>select(row,item)
    if (!selected) select(row,item)
  }
  async function load(reset) {
    const id = ++generation
    if (reset) {
      list.scrollTop = 0; draw = createGitLanes(list); offset = 0; list.style.removeProperty('--lanes')
      selected = null; records.replaceChildren(); detail.hidden = true
    }
    failure.textContent = ''
    refresh.disabled = more.disabled = true; more.hidden = false; more.textContent = '正在读取提交…'
    try {
      const result = await request('history',{offset})
      if (id!==generation || !dialog.open) return
      for (const item of result.items) append(item)
      offset += result.items.length; more.hidden = !result.more; more.textContent = '加载更多'
      if (!offset) el(records,'p','还没有提交记录。','note muted')
    } catch (e) {
      more.textContent = '重试'; failure.textContent = e.message
    } finally {refresh.disabled = more.disabled = false}
  }
  dialog.onclose = ()=>{ generation++; dialog.remove() }
  dialog.showModal(); load(true)
  return dialog
}

function createGitClient(ctx,scope,opts,{active,version,resume,changed}) {
  const sessionId = scope.sid
  let project, connection, retryTimer, retryDelay = 1500
  const target = path=>({sessionId,cwd:project.cwd,projectId:project.projectId,path})
  function check(id) {
    if (!active(id)) throw Error('会话已切换。')
  }
  function localOnly(session) {
    if (location.pathname.startsWith('/devices/') || session?.hostId || session?.host_id || session?.remoteHostId) throw Error('仅支持本机项目。')
  }
  function offline(reason) {
    connection = null
    const message = reason || '正在等待公共增强核心。若尚未启用，请双击「公共增强核心」文件夹中的「启用公共核心.vbs」。'
    return Object.assign(Error(message),{offline:true})
  }
  function retry() {
    if (!active() || retryTimer) return
    retryTimer = setTimeout(()=>{retryTimer = null; resume()},retryDelay)
    retryDelay = Math.min(retryDelay*2,30000)
  }
  opts.signal.addEventListener('abort',()=>clearTimeout(retryTimer),{once:true})
  async function send(action,values={}) {
    check()
    let body = {action,...values}
    for (let i=0;i<480;i++) {
      let response
      try {
        response = await ctx.net.fetch('http://127.0.0.1:48177/v1/git',{
          method:'POST',headers:{'Content-Type':'application/json'},credential:'git-local',body:JSON.stringify(body)
        },opts)
      } catch { check(); throw offline() }
      check()
      let result
      try { result = JSON.parse(response.body) } catch { throw Error('公共增强核心响应异常，请检查版本。') }
      if (response.status===401) throw offline(result.error)
      if (response.status!==200 || result.error) throw Error(result.error || '本机 Git 请求失败。')
      if (!result.job) return result.value
      await new Promise(resolve=>{
        const finish = ()=>{clearTimeout(timer); opts.signal.removeEventListener('abort',finish); resolve()}
        const timer = setTimeout(finish,350)
        opts.signal.addEventListener('abort',finish,{once:true})
      })
      check()
      body = {action:'result',job:result.job}
    }
    throw Error('操作等待超时，请先刷新状态再决定是否重试。')
  }
  async function connect() {
    await scope.credential()
    const coreVersion = await send('initialize')
    if (!coreVersion?.startsWith('1.') || coreVersion==='1.0.0') throw Error('请依次双击「停用公共核心.vbs」和「启用公共核心.vbs」以加载新版核心。')
  }
  async function rpc(action,values) {
    check()
    localOnly()
    connection ??= connect().catch(error=>{connection=null; throw error})
    await connection
    const value = await send(action,values)
    clearTimeout(retryTimer); retryTimer=null; retryDelay=1500
    return value
  }
  async function refreshProject() {
    const id = version()
    localOnly()
    if (!sessionId) throw Error('请先打开本机项目中的会话。')
    const view = await ctx.core.request('sessions.view',{id:sessionId},opts)
    check()
    const session = view?.session ?? view
    localOnly(session)
    if (!session?.cwd) throw Error('当前会话没有工作目录，请打开本机项目后重试。')
    const cwd = session.cwd
    const {projectId,roots} = await rpc('repositories',{sessionId,cwd})
    const key = projectId && 'repo-'+projectId
    const saved = key && roots.length>1 ? await ctx.storage.get(key).catch(()=>null) : null
    check(id)
    const selected = roots.includes(saved)?saved:roots[0]
    if (selected!==project?.selected) changed()
    project = {cwd,projectId,roots,key,selected}
  }
  async function select(path) {
    const next = await rpc('overview',target(path))
    check()
    if (next.root!==path) throw Error('仓库目录已变化，请刷新。')
    await ctx.storage.set(project.key,path)
    if (await ctx.storage.get(project.key)!==path) throw Error('未能记住项目仓库，请重试。')
    check()
    project.selected = path
    changed()
    return next
  }
  async function request(action,values={}) {
    check()
    if (scope.error) throw Error(scope.error)
    if (!project?.selected || action==='overview' || action==='summary') await refreshProject()
    return rpc(action,{...values,...target(project.selected)})
  }
  return {request,select,retry,summary:path=>rpc('summary',target(path)),get project(){return project}}
}

function createGitViews({content,el,button,icon,title,controls,message},{render,write,showGraph,request,version},draft) {
  function stats(parent,files,all=true) {
    const counts = files.flatMap(f=>all?[f.index,f.work]:[f.index]).filter(Boolean)
    const row = el(parent,'span',null,'stats')
    if (all && files.some(f=>f.xy==='??' && !f.work)) el(row,'small','部分未统计')
    if (!counts.length && files.length) return
    if (counts.length && counts.every(n=>n.binary)) {el(row,'small','二进制');return}
    el(row,'span','+'+counts.reduce((sum,n)=>sum+n.plus,0),'add')
    el(row,'span','−'+counts.reduce((sum,n)=>sum+n.minus,0),'del')
  }
  function fileRow(parent,file) {
    const row = el(parent,'div',null,'file row'); row.append(icon('file'))
    const name = el(row,'div',file.path,'grow')
    const kind = file.conflict?'冲突':file.xy==='??'?'未跟踪':file.staged?(file.unstaged?'部分暂存':'已暂存'):'未暂存'
    const action = file.xy.includes('D')?'删除':file.xy.includes('R')?'重命名':file.xy.includes('A')?'新增':''
    el(name,'small',[kind,action,file.from].filter(Boolean).join(' · '),file.conflict?'error':'')
    stats(row,[file])
  }
  function branchName(data) { return data.branch || 'HEAD · '+data.oid.slice(0,8) }
  function overview(data,repositories) {
    const files = data.files, bar = el(content,'div',null,'bar')
    el(bar,'span',files.length?'最近一次文件修改':'工作区干净','muted grow')
    if (files.length) button(bar,'查看全部变更','',()=>render('changes'),'link').append(icon('right'))
    controls(bar)
    if (files.length) fileRow(content,files[0])
    repositories()
    const branch = button(content,branchName(data),'branch',()=>render('branches'))
    branch.append(icon('down'))
    el(branch.querySelector('span'),'small',data.upstream?`${data.upstream} · 领先 ${data.ahead}，落后 ${data.behind}`:data.branch?'未关联远程分支':'分离状态','sub')
    const changes = button(content,files.length?'待提交 · '+files.length+' 个文件':'没有未提交的更改','changes',()=>render('changes'))
    stats(changes,files)
    button(content,'Git 图谱','graph',showGraph)
    button(content,'提交与推送','push',()=>render('commit'))
  }
  function changes(data) {
    title('全部变更 · '+data.files.length+' 个文件',()=>render('overview'))
    const list = el(content,'div',null,'list')
    for (const file of data.files) fileRow(list,file)
    if (!data.files.length) el(list,'div','工作区干净。','note muted')
    if (data.files.length) button(content,'查看工作区差异','file',()=>render('diff'))
    button(content,'提交与推送','push',()=>render('commit'),'line primary')
  }
  async function diff() {
    title('工作区差异',()=>render('changes'))
    const id = version(), pre = el(content,'pre','正在读取差异…','diff')
    try {
      const value = await request('diff')
      if (version()!==id) return
      pre.textContent = value.text || '暂无已跟踪文件的差异。'
      if (value.truncated) message('差异内容已截断。')
    } catch (e) {if (version()===id) pre.textContent = e.message}
  }
  async function branches(data) {
    title('分支',()=>render('overview'))
    const input = el(el(content,'search',null,'field'),'input')
    input.type = 'search'; input.placeholder = '搜索分支'; input.value = draft.query
    input.setAttribute('aria-label','搜索分支'); input.focus()
    const list = el(content,'div','正在读取分支…','list')
    button(content,'创建并检出新分支…','plus',()=>render('create'),'line item')
    button(content,'Git 图谱','graph',showGraph)
    const id = version()
    let items
    function filter() {
      draft.query = input.value
      if (!items) return
      list.replaceChildren()
      const term = draft.query.trim().toLowerCase()
      const matches = items.filter(b=>b.name.toLowerCase().includes(term))
      for (const remote of [false,true]) {
        const group = matches.filter(b=>b.remote===remote)
        if (!group.length) continue
        el(list,'div',remote?'远程分支':'本地分支','note muted')
        for (const {name} of group) {
          if (remote) { el(list,'div',name,'note'); continue }
          const b = button(list,name,'branch',()=>write('switch',{name}))
          if (name===data.branch) {b.classList.add('current'); b.disabled = true; b.append(icon('check'))}
        }
      }
      if (!matches.length) el(list,'div','没有匹配的分支。','note muted')
    }
    input.oninput = filter
    try {
      items = await request('branches')
      if (id!==version()) return
      if (data.branch && !items.some(b=>b.name===data.branch && !b.remote)) items.unshift({name:data.branch,remote:false})
      filter()
    } catch (e) { if (id===version()) {list.replaceChildren();message(e.message,true)} }
  }
  function create(data) {
    title('从 '+branchName(data)+' 创建分支',()=>render('branches'))
    const input = el(el(content,'label','新分支名','field'),'input')
    input.value = draft.createName; input.placeholder = 'feature/…'; input.focus()
    const add = button(content,'创建并检出','plus',()=>write('create',{name:draft.createName.trim()}),'primary')
    input.oninput = ()=>{draft.createName = input.value; add.disabled = !draft.createName.trim() || !data.oid}
    input.onkeydown = e=>{if (!e.isComposing && e.key==='Enter') add.click()}
    input.oninput()
    if (!data.oid) message('请先完成首次提交。',true)
  }
  function commit(data) {
    title('提交与推送',()=>render('overview'))
    const current = button(content,branchName(data),'branch',()=>render('branches'))
    const totals = el(current,'span')
    const label = el(content,'div',null,'bar')
    const name = el(label,'label','提交信息','grow muted'); name.htmlFor = 'git-message'
    const generate = button(label,'按文件名生成提交信息','spark',()=>{draft.message = field.value = suggestion; field.focus()},'icon')
    const field = el(content,'textarea'); field.id = 'git-message'; field.rows = 4; field.maxLength = 10000
    field.value = draft.message; field.placeholder = '留空时按本次文件名自动生成'; field.oninput = ()=>{draft.message = field.value}
    const check = el(content,'label',null,'row check'), box = el(check,'input'); box.type = 'checkbox'
    box.checked = draft.includeAll
    el(check,'span','包含未暂存和未跟踪的更改','grow')
    const count = button(check.parentNode,'','changes',()=>render('changes'),'link')
    const hint = el(content,'div',null,'note muted')
    const actions = el(content,'div',null,'line')
    const send = action=>write(action,{message:draft.message.trim()||suggestion,includeAll:draft.includeAll})
    const local = button(actions,'提交','commit',()=>send('commit'),'primary')
    el(local,'kbd','Ctrl + Enter')
    const both = button(actions,'提交并推送','push',()=>send('commitPush'))
    const push = button(actions,'推送','push',()=>write('push'))
    const {target,branch,oid} = data
    const blocked = !branch?'请先创建或切换分支。':data.files.some(f=>f.conflict)?'请先解决文件冲突。':''
    const staged = data.files.filter(f=>f.staged)
    let suggestion
    function update() {
      draft.includeAll = box.checked
      const files = box.checked ? data.files : staged
      const names = files.slice(0,2).map(f=>f.path).join('、')
      suggestion = files.length?'更新 '+names+(files.length>2?' 等 '+files.length+' 个文件':''):''
      generate.disabled = !files.length
      count.querySelector('span').textContent = '本次提交 '+files.length+' / '+data.files.length+' 个文件 · 查看变更'
      totals.replaceChildren(); stats(totals,files,draft.includeAll)
      local.disabled = !!blocked || !files.length
      both.disabled = local.disabled || !target
      push.disabled = !!blocked || !target || !oid
      hint.textContent = blocked ||
        (!files.length?(data.files.length?'当前没有已暂存文件。':'工作区干净。'):'')+
        (target?(target.publish?'首次推送将关联 ':'推送至 ')+target.remote+'/'+target.branch:'请先配置远程仓库再推送。')
    }
    box.onchange = update; update(); field.focus()
    field.onkeydown = e=>{if (e.ctrlKey && e.key==='Enter' && !e.isComposing) {e.preventDefault();local.click()}}
  }
  function confirm(prepared,previous) {
    const heading = el(content,'div',null,'bar')
    el(heading,'strong','确认'+prepared.title+'？','grow')
    el(content,'div',prepared.detail,'note confirmation')
    const actions = el(content,'div',null,'confirm-bar')
    const cancel = button(actions,'取消','',()=>render(previous))
    button(actions,prepared.title,'check',()=>write('confirm',{confirm:prepared.confirm}),'primary')
    cancel.focus()
  }
  return {overview,changes,branches,create,commit,diff,confirm}
}

function createChatGit(host,ctx,scope) {
  const document = host.ownerDocument, window = document.defaultView
  const {prefs,sessionActive} = scope
  const summaries = new Map()
  const root = host.shadowRoot || host.attachShadow({mode:'open'})
  root.innerHTML = `<style>
    :host{font:inherit;font-size:13px;--line:color-mix(in srgb,currentColor 12%,transparent);--tint:color-mix(in srgb,currentColor 6%,transparent);--ink:light-dark(#195bb6,#96c2ff);--wash:color-mix(in srgb,var(--ink) 10%,transparent);--muted:light-dark(#64666b,#b3b4bd);--paper:light-dark(#fff,#252629);--fg:light-dark(#202124,#eeeef0);--red:light-dark(#b52c28,#ff9e99);--green:light-dark(#147346,#70d899)}
    *{box-sizing:border-box}button,input,textarea{font:inherit;color:inherit;min-width:0;border:0;background:none;border-radius:7px}button{cursor:pointer;display:flex;align-items:center;text-align:left;gap:9px;padding:8px 10px;min-height:32px;line-height:1.45}button:enabled:hover,.trigger[aria-expanded=true]{background:var(--tint)}button:disabled{opacity:.5;cursor:default}:focus-visible{outline:2px solid var(--ink);outline-offset:-2px}svg{flex:none;color:var(--muted)}button:hover svg{color:inherit}small,.muted{font-size:12px;color:var(--muted)}.row{display:flex;align-items:center;gap:8px}.grow{flex:1;min-width:0}.cut{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.trigger{color:var(--color-text-secondary,inherit);font:inherit;gap:4px;border-radius:var(--radius-full,16px);padding:0 7px;height:var(--composer-control-size,30px);min-height:24px;max-width:142px}.trigger svg{color:inherit}.trigger .count{color:var(--ink);font-variant-numeric:tabular-nums}.trigger:has(.count:empty){gap:4px}.count:empty{display:none}
    :host([data-small]) .trigger{padding-inline:4px;max-width:58px}:host([data-small]) .trigger .cut{display:none}
    #overview,dialog{margin:0;background:var(--paper);color:var(--fg);font-size:14px;line-height:1.5;letter-spacing:normal;text-align:left;font-weight:400;white-space:normal;border:1px solid var(--line);border-radius:15px;box-shadow:0 8px 30px #0002,0 2px 5px #0001;user-select:text;overflow-wrap:anywhere;overscroll-behavior:contain}
    #overview{--width:min(392px,100vw - 16px);width:var(--width);padding:6px;position:fixed;inset:auto;overflow:auto;max-height:calc(100dvh - 16px);scrollbar-width:thin}
    @supports (left:anchor(left)){.trigger{anchor-name:--git-button}#overview{position-anchor:--git-button;left:clamp(8px,anchor(left),100vw - var(--width) - 8px)}}
    #overview.wide{--width:min(474px,100vw - 16px)}#overview button:not(.icon){width:100%}.icon{padding:6px;min-height:28px;justify-content:center;flex:none}.bar{display:flex;align-items:center;gap:3px;padding:2px 4px}.bar strong{font-weight:550}.bar>.muted{padding-left:7px}.bar .link{color:var(--muted);width:auto!important;font-size:12px;padding:6px;gap:3px}.section{margin:5px 4px;padding:8px 6px;border-block:1px solid var(--line)}.section .row{align-items:flex-start;padding:4px 0}.section svg{margin-top:2px}.path{display:block;overflow-wrap:anywhere;line-height:1.55;margin-top:3px}.file{padding:5px 10px;gap:8px}.file+.file{border-top:1px solid var(--line)}.file div{overflow-wrap:anywhere}.file small{display:block}.file svg{color:var(--ink)}.stats{display:inline-flex;gap:6px;font:13px/1.4 Consolas,monospace;white-space:nowrap}.add{color:var(--green)}.del,.error{color:var(--red)}.note,output:not(:empty){display:block;padding:8px 10px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}.notice{color:var(--green)}.item{gap:10px}.item .sub{display:block;color:var(--muted);font-size:12px;margin-top:2px}.list{max-height:min(40vh,300px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;margin-block:5px}.line{border-top:1px solid var(--line);padding-top:5px;margin-top:5px}.current{background:var(--tint)}.current:disabled{opacity:1}.field{display:block;padding:5px 8px}.field input,textarea{display:block;padding:9px;width:100%;background:var(--tint);border:1px solid var(--line)}textarea{resize:vertical;min-height:80px;max-height:32vh;line-height:1.6}.check{padding:8px;cursor:pointer;font-size:13px}.check input{margin:0;accent-color:var(--ink)}.primary{color:var(--ink);font-weight:500}.primary svg{color:inherit}kbd{font:12px Consolas,monospace;color:var(--muted)}[hidden]{display:none}
    :host{display:inline-flex;min-width:0;max-width:100%}:host([hidden]){display:none}.trigger{min-width:0;max-width:min(142px,100%)}
    .trigger .count{flex:none}.confirmation{white-space:pre-wrap;max-height:32dvh;overflow:auto;user-select:text}.confirm-bar{display:flex;justify-content:flex-end;gap:6px}.confirm-bar button{width:auto!important}
    .diff{white-space:pre-wrap;font:12px/1.5 Consolas,monospace;margin:6px;user-select:text}.field input[type=text]{padding:9px}
    .item .sub{overflow-wrap:anywhere}.field{font-size:13px}.trigger[interestfor]{interest-delay:.26s .23s}
    .repos{border:0;border-block:1px solid var(--line);margin:5px 3px;padding:5px 0;min-inline-size:0}
    .repo-list{max-height:min(30dvh,225px);overflow:auto;scrollbar-width:thin;overscroll-behavior:contain}
    .repo-choice{display:flex;align-items:center;gap:10px;min-height:50px;border-radius:8px;cursor:pointer;padding:6px 9px;line-height:1.4}
    .repo-choice small,.repo-choice .cut{display:block}.repo-choice small{margin-top:2px}.repo-choice:hover{background:var(--tint)}
    .repos legend,.repos input{position:absolute;clip-path:inset(50%);width:1px;height:1px;overflow:hidden;white-space:nowrap;margin:-1px;padding:0;border:0}
    .repo-choice>svg:last-child{visibility:hidden}.repos input:checked+label{background:var(--wash)}
    .repos input:checked+label>svg:last-child{visibility:visible;color:var(--ink)}.repos input:focus-visible+label{outline:2px solid var(--ink);outline-offset:-2px}
  </style><button class="trigger" type="button" aria-expanded="false" aria-controls="overview"><span class="cut">Git</span><span class="count"></span></button>
  <section id="overview" popover="auto" aria-label="Git 仓库"><div class="content"></div><output></output></section>`
  const trigger = root.querySelector('.trigger'), pop = root.getElementById('overview')
  const content = pop.querySelector('.content'), status = pop.querySelector('output')
  const icons = {
    branch:'M6 3v12m0 0a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm12-6a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 0q0 9-9 9',
    merge:'M6 8a3 3 0 1 0 0-6 3 3 0 1 0 0 6Zm0 0v14m0-14q0 10 10 10m3 3a3 3 0 1 0 0-6 3 3 0 1 0 0 6Z',
    graph:'M6 9V3m0 12v6m12-12v12M6 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm12 0a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 15q1 5 12 5',
    folder:'M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
    file:'M5 3h9l5 5v13H5ZM14 3v6h5M9 13h6m-6 4h5',changes:'M5 3h9l5 5v13H5ZM14 3v6h5M9 14h6m-3-3v6',
    right:'m9 6 6 6-6 6',back:'m14 6-6 6 6 6',down:'m6 9 6 6 6-6',close:'m6 6 12 12M18 6 6 18',plus:'M5 12h14M12 5v14',check:'m4 12 5 5L20 6',
    refresh:'M20 11a8 8 0 1 0-2 7M20 4v7h-7',commit:'M2 12h6m8 0h6m-6 0a4 4 0 1 0-8 0 4 4 0 0 0 8 0Z',
    push:'M12 17V3m-6 6 6-6 6 6M4 20h16',spark:'m10 6 2 6 6 2-6 2-2 6-2-6-6-2 6-2Zm8-4v6m-3-3h6'
  }
  function icon(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
    for (const [k,v] of Object.entries({width:17,height:17,viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':1.65,'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':true})) svg.setAttribute(k,v)
    const path = document.createElementNS(svg.namespaceURI,'path'); path.setAttribute('d',icons[id]); svg.append(path)
    return svg
  }
  function el(parent,tag,text,cls) {
    const node = document.createElement(tag)
    if (cls) node.className = cls
    if (text!=null) node.textContent = text
    parent.append(node); return node
  }
  function button(parent,text,id,action,cls='item') {
    const b = el(parent,'button',null,cls); b.type = 'button'
    if (id) b.append(icon(id))
    if (cls==='icon') b.setAttribute('aria-label',text)
    else el(b,'span',text,'grow')
    b.onclick = action; return b
  }
  trigger.prepend(icon('branch'))
  const events = new AbortController(), opts = {signal:events.signal}
  let openTimer, closeTimer, pinned = false, waiting = false, ticket = 0
  let data, mode, graph, feedback
  const draft = {message:'',createName:'',query:'',includeAll:false}
  const native = 'popover' in HTMLElement.prototype
  const open = ()=>native?pop.matches(':popover-open'):!pop.hidden
  const active = (id=ticket)=>id===ticket && !events.signal.aborted && host.isConnected && prefs.enabled && sessionActive()
  const available = ()=>!content.inert && active()
  const client = createGitClient(ctx,scope,opts,{
    active,version:()=>ticket,resume:()=>refresh(true),
    changed(){ draft.message = draft.createName = draft.query = ''; draft.includeAll = false; feedback = null }
  })
  const views = createGitViews({content,el,button,icon,title,controls,message},{render,write,showGraph,request:client.request,version:()=>ticket},draft)
  const sidebarStyle = document.createElement('style')
  function syncSidebar(connected) {
    const project = connected && client.project
    if (!project?.projectId || project.roots.length<2) return sidebarStyle.remove()
    const folder = path=>{
      const normalized = path.replaceAll('\\','/').replace(/\/$/,'')
      return [normalized,normalized.replaceAll('/','\\')].map(value=>`[data-folder="${CSS.escape(value)}" i]`).join(',')
    }
    const primary = `section.sif:is(${folder(project.cwd)}) .sif-primary`
    const extra = `section.sif:is(${project.roots.map(folder).join(',')}):not(:has(.sif-primary))`
    const rule = `aside.session-info > .si-body > .si-folders:has(> ${primary}) > ${extra}{display:none}`
    if (sidebarStyle.textContent!==rule) sidebarStyle.textContent = rule
    if (!sidebarStyle.isConnected) host.parentElement.append(sidebarStyle)
  }
  const branchLabel = value=>value?.branch || value?.oid?.slice(0,8)
  const changeCount = value=>value?.count ?? value?.files?.length
  function badge(value) {
    syncSidebar(!!value)
    const name = branchLabel(value) || 'Git', n = changeCount(value)
    trigger.querySelector('.cut').textContent = name
    trigger.querySelector('.count').textContent = n && prefs.count?'('+n+')':''
    trigger.setAttribute('aria-label','Git · '+name+(n?'，'+n+' 个未提交文件':''))
  }
  function message(text='',error=false) { status.value = text; status.className = error?'error':'notice' }
  function theme() {
    const rgb = getComputedStyle(host).color.match(/\d+/g)
    host.style.colorScheme = Number(rgb?.[1])>135?'dark':'light'
  }
  function position() {
    if (!open()) return
    const r = trigger.getBoundingClientRect(), above = r.top>320 || r.top>innerHeight-r.bottom
    pop.style.top = above?'auto':Math.round(r.bottom+5)+'px'
    pop.style.bottom = above?Math.round(innerHeight-r.top+5)+'px':'auto'
    pop.style.maxHeight = Math.max(90,Math.floor((above?r.top:innerHeight-r.bottom)-14))+'px'
    if (!CSS.supports('left:anchor(left)')) pop.style.left = Math.max(8,Math.min(r.left,innerWidth-pop.offsetWidth-8))+'px'
  }
  function stopHover() { clearTimeout(openTimer); clearTimeout(closeTimer) }
  function close() {
    stopHover(); pinned = false
    if (native) { if (open()) pop.hidePopover() } else { pop.hidden = true; sync() }
  }
  function sync() {
    trigger.setAttribute('aria-expanded',String(open()))
    if (!open()) { pinned = false; draft.includeAll = false; if (!content.inert) ticket++ }
  }
  function show(pin) {
    stopHover()
    if (!active() || graph?.open) return
    if (pin) pinned = true
    if (open()) return
    theme()
    if (native) pop.showPopover({source:trigger})
    else { pop.hidden = false; sync() }
    position()
    if (!content.inert) load()
  }
  function preview() {
    clearTimeout(closeTimer)
    if (prefs.hover && !open()) { clearTimeout(openTimer); openTimer = setTimeout(()=>show(false),260) }
  }
  function leave() {
    stopHover()
    closeTimer = setTimeout(()=>{ if (!pinned && !pop.matches(':hover,:focus-within') && !trigger.matches(':hover,:focus-visible')) close() },230)
  }
  if (native) {
    trigger.setAttribute('popovertarget','overview'); trigger.setAttribute('popovertargetaction','show')
    pop.addEventListener('toggle',sync)
  } else {
    pop.hidden = true; pop.style.zIndex = '10000'
    document.addEventListener('pointerdown',e=>{if (!e.composedPath().includes(host)) close()},opts)
    host.addEventListener('keydown',e=>{if (e.key==='Escape') close()},opts)
  }
  trigger.onclick = event=>{event.preventDefault(); if (pinned && open()) close(); else show(true)}
  if ('interestForElement' in HTMLButtonElement.prototype) {
    trigger.setAttribute('interestfor','overview')
    pop.addEventListener('interest',e=>{e.preventDefault(); if (prefs.hover) show(false)})
    pop.addEventListener('loseinterest',e=>{e.preventDefault(); leave()})
  } else {
    trigger.onpointerenter = e=>{if (e.pointerType!=='touch') preview()}
    trigger.onfocus = ()=>{if (trigger.matches(':focus-visible')) preview()}
  }
  trigger.onpointerleave = trigger.onblur = pop.onpointerleave = pop.onfocusout = leave
  pop.onpointerenter = ()=>clearTimeout(closeTimer)
  pop.onpointerdown = pop.onfocusin = ()=>{pinned = true}
  for (const type of ['click','mousedown','keydown','pointerdown']) root.addEventListener(type,e=>e.stopPropagation())
  const observer = new ResizeObserver(([entry])=>{
    host.toggleAttribute('data-small',entry.contentRect.width<680); position()
  })
  observer.observe(host.closest('.toolbar') || host.parentElement)
  window.addEventListener('resize',position,opts)
  window.addEventListener('scroll',position,{...opts,capture:true})
  function refresh(reconnect=false) {
    if (!available() || document.hidden) return
    if (!open() && !graph?.open && trigger.getClientRects().length) load('summary')
    else if (reconnect && waiting && open()) load()
  }
  window.addEventListener('focus',refresh,opts)
  document.addEventListener('visibilitychange',refresh,opts)
  host.hidden = !prefs.enabled
  host.parentElement.style.display = prefs.enabled?'inline-flex':'none'
  const autoRefresh = prefs.enabled && [15,30,60].includes(prefs.interval)
  const interval = autoRefresh ? setInterval(refresh,prefs.interval*1000) : null
  if (prefs.enabled) { theme(); badge(null); refresh() }
  function title(text,back) {
    const row = el(content,'div',null,'bar')
    if (back) button(row,'返回','back',back,'icon')
    el(row,'strong',text,'grow cut')
    controls(row)
  }
  function controls(row) {
    if (data) button(row,'刷新','refresh',()=>load(mode),'icon')
    button(row,'关闭','close',close,'icon')
  }
  function repoName(path) { return path.split(/[\\/]/).at(-1) || path }
  function repoStatus(value) {
    const branch = branchLabel(value) || '暂无提交', count = changeCount(value)
    return branch+' · '+(count?count+' 个改动':'工作区干净')
  }
  function repositories() {
    const {roots,selected} = client.project
    if (roots.length===1) {
      const row = el(el(content,'div',null,'section'),'div',null,'row')
      row.append(icon('folder'))
      const folder = el(row,'div','Git · '+repoName(data.root),'grow')
      return el(folder,'small',data.root,'path')
    }
    const group = el(content,'fieldset',null,'repos')
    el(group,'legend','项目关联仓库')
    const list = el(group,'div',null,'repo-list'), id = ticket, queue = []
    summaries.set(selected,repoStatus(data))
    const counts = new Map()
    for (const name of [...new Set(roots)].map(repoName)) counts.set(name,(counts.get(name) || 0)+1)
    roots.forEach((path,i)=>{
      const input = el(list,'input')
      input.type = 'radio'; input.name = 'repository'; input.id = 'git-repo-'+i
      input.value = path; input.checked = path===selected
      const row = el(list,'label',null,'repo-choice')
      row.htmlFor = input.id; row.title = path; row.append(icon('folder'))
      const body = el(row,'span',null,'grow'), name = repoName(path)
      el(body,'span',counts.get(name)>1 ? path : name,'cut')
      const sub = el(body,'small',summaries.get(path)||'正在读取…','cut')
      row.append(icon('check'))
      input.onchange = ()=>{if (input.checked) switchRepository(path)}
      if (!input.checked) queue.push({path,sub})
    })
    async function readRows() {
      while (queue.length && active(id)) {
        const {path,sub} = queue.shift()
        try {
          const value = await client.summary(path)
          if (!active(id)) return
          sub.textContent = repoStatus(value)
          summaries.set(path,sub.textContent)
        } catch { if (ticket===id) sub.textContent = '暂时无法读取' }
      }
    }
    void readRows(); void readRows()
  }
  async function switchRepository(path) {
    const {selected,roots} = client.project
    if (!available() || selected===path || !roots.includes(path)) return
    pinned = content.inert = true; ticket++
    message('正在切换到 '+repoName(path)+'…')
    let error
    try {
      const next = await client.select(path)
      if (!active()) return
      data = next; badge(data)
    } catch (e) { error = e.message }
    finally { content.inert = false }
    if (!active() || !open()) return
    render('overview')
    if (error) message(error,true)
    const choice = content.querySelector('.repos input:checked')
    choice?.focus({preventScroll:true}); choice?.nextElementSibling.scrollIntoView({block:'nearest'})
  }
  function showGraph() {
    close(); trigger.focus()
    graph = openEnhancedGitGraph(root,client.request,{el,button,icon},data.root)
  }
  function render(view,prepared) {
    const previous = mode
    mode = view; message(); content.replaceChildren(); pop.scrollTop = 0
    if (view==='confirm') views.confirm(prepared,previous)
    else {
      ticket++
      pop.classList.toggle('wide',['commit','changes','diff'].includes(view))
      views[view](data,repositories)
    }
    position()
  }
  async function load(view='overview') {
    const id = ++ticket, brief = view==='summary'
    const relevant = ()=>active(id) && (brief || open())
    if (!brief) {
      data = null; waiting = false; content.replaceChildren(); message(); mode = view
      title('正在读取仓库…')
    }
    try {
      const next = await client.request(brief?'summary':'overview')
      if (!relevant()) return
      if (brief) return badge(next)
      data = next; badge(data); render(view)
      if (feedback) { message(feedback.notice,feedback.warning); feedback = null }
    } catch (e) {
      if (!relevant()) return
      badge(null)
      if (e.offline) client.retry()
      if (brief) return
      waiting = !!e.offline
      content.replaceChildren(); title(waiting?'连接公共增强核心':'Git'); message(e.message,true)
      button(content,waiting?'重新连接':'重试','refresh',()=>load(),'primary')
    }
  }
  async function write(action,values={}) {
    if (!available()) return
    pinned = content.inert = true; message('正在处理…')
    try {
      const result = await client.request(action,{...values,revision:data.revision})
      if (!active()) return
      if (result.confirm) {
        content.inert = false
        if (open()) render('confirm',result)
        return
      }
      if (result.cancelled) return message()
      if (result.committed) { draft.message = ''; draft.includeAll = false }
      if (action==='create'||action==='switch') {draft.query = ''; draft.createName = ''; draft.includeAll = false}
      feedback = result
    } catch (e) {
      if (active()) feedback = {notice:e.message,warning:true}
    } finally {
      content.inert = false
      if (active() && feedback) {
        if (open()) await load(feedback.warning && !feedback.committed && mode!=='confirm'?mode:'overview')
        else refresh()
      }
    }
  }
  return ()=>{events.abort(); sidebarStyle.remove(); clearInterval(interval); close(); graph?.close(); observer.disconnect(); ticket++}
}

export function activate(ctx) {
  let preparing, stopped = false
  async function prepare() {
    const name = 'git-local'
    const usable = async()=>{
      const credentials = await ctx.core.request('credentials.list',{})
      if (!Array.isArray(credentials?.items)) throw Error()
      return credentials.items.find(item=>item.name===name)?.usable
    }
    if (await usable() || stopped) return
    const value = Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
    await ctx.core.request('credentials.save',{name,value})
    if (!await usable()) throw Error()
  }
  function credential() {
    return preparing ??= prepare().catch(()=>{throw Error('无法保存本机连接设置，请在 KimiCode+ 中检查 Git 插件权限。')}).finally(()=>{preparing=null})
  }
  const handle = ctx.ui.mount('composer-toolbar',slot=>{
    const alignOff = placeToolbarSlot(slot)
    slot.style.cssText = 'display:inline-flex;align-self:center;align-items:center;min-width:26px;max-width:142px;flex:0 1 auto'
    let current, cleanup, disposed = false
    const session = () => ctx.activeSessionId() || ''
    function clear() {
      current = null
      cleanup?.(); cleanup = null
      slot.replaceChildren()
    }
    async function mount() {
      if (disposed) return
      clear()
      const scope = current = {sid:session(),prefs:{enabled:true,hover:true,count:true,interval:30},credential}
      scope.sessionActive = ()=>scope===current && scope.sid===session()
      const host = slot.ownerDocument.createElement('span')
      host.dataset.ekdpOwned = ''
      host.lang = 'zh-CN'
      slot.append(host)
      try { Object.assign(scope.prefs,await ctx.storage.get('preferences')) }
      catch {scope.error='无法读取插件设置，请检查存储权限。'}
      if (scope.sessionActive()) cleanup = createChatGit(host,ctx,scope)
    }
    const poll = setInterval(()=>{if (current?.sid!==session()) void mount()},750)
    window.addEventListener('kimipp-git-settings',mount)
    void mount()
    return ()=>{
      disposed = true; clearInterval(poll)
      window.removeEventListener('kimipp-git-settings',mount)
      clear(); alignOff()
    }
  })
  ctx.onDispose(()=>{stopped=true;handle.dispose()})
}
