function isRemote(item) {
  return !!(item?.hostId || item?.host_id || item?.remoteHostId)
}
function trustedWorkspace(work,id,active=false) {
  if (!id || work?.trustByWorkspaceId?.[id]!==true) return false
  const workspace=work.workspaceById?.get?.(id) ?? work.workspaces?.find?.(w=>w.id===id)
  if (active && work.isLocalWorkspace===false) return false
  return workspace ? !isRemote(workspace) : active && work.isLocalWorkspace===true
}
function desktop(expectedSessionId) {
  const pinia=document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$pinia
  const stores=pinia?._s
  function store(name,matches) {
    const named=stores?.get(name)
    if (named && matches(named)) return named
    const found=Array.from(stores?.values() ?? []).filter(matches)
    if (found.length===1) return found[0]
  }
  const work=store('kimi.workspaces',s=>'trustByWorkspaceId' in s)
  const sessions=store('kimi.sessions',s=>Array.isArray(s.sessions) && 'activeSessionId' in s)
  const session=sessions?.sessions.find(s=>s.id===sessions.activeSessionId)
  const sessionWid=session && (work?.workspaceIdForSession?.(session) ?? session.workspaceId)
  const wid=work?.activeWorkspaceId ?? sessionWid ?? work?.storedActiveWorkspaceId
  const belongs=session && (work?.sessionBelongsToWorkspace?.(session,wid) ?? (sessionWid ? sessionWid===wid : undefined))
  const sid=belongs ? session.id : undefined
  const current=session ? belongs!==false && (belongs || work?.activeWorkspaceId===wid) : !sessions?.activeSessionId
  const matches=expectedSessionId===undefined || (session ? session.id===expectedSessionId : !sessions && work?.activeWorkspaceId===wid)
  const trusted=current && matches && trustedWorkspace(work,wid,true) && !isRemote(session) && !location.pathname.startsWith('/devices/')
  return {pinia,work,wid,sid,session,trusted,scope:JSON.stringify([wid,sid,trusted])}
}

function clientGetter(fn) {
  if (typeof fn!=='function' || fn.length) return false
  const source=Function.prototype.toString.call(fn)
  if (!source.includes('app-client') && !source.includes('initClientApi')) return false
  const body=source.slice(source.indexOf('{')+1,source.lastIndexOf('}')).trim()
  return /^if\s*\(\s*([$\w]+)\s*===?\s*null\s*\)\s*throw new Error\(["'][^"']+["']\);?\s*return\s+\1;?$/.test(body)
}
function imageClient(exports) {
  const factories=exports.filter(fn=>{
    if (typeof fn!=='function' || fn.length) return false
    const source=Function.prototype.toString.call(fn)
    return /\bturns\s*:/.test(source) && /\bresolveImageUrl\s*:/.test(source)
  })
  if (factories.length===1) {
    try {
      const client=factories[0]()
      if (Array.isArray(client?.turns?.value) && typeof client.resolveImageUrl==='function') return client
    } catch (e) { console.warn('[聊天图片内联预览] 工具卡片读取失败',e.message);return }
  }
  console.warn('[聊天图片内联预览] 未识别到工具卡片接口，仅处理已显示的图片引用。')
}
async function desktopClient(pinia,kind) {
  if (!pinia) throw Error('桌面端尚未就绪')
  const matches=kind==='images' ? api=>typeof api?.readFile==='function' :
    api=>typeof api?.listDirectory==='function' && typeof api.listWorkspaceDirectory==='function' && typeof api.suggestFilesAtRoots==='function'
  const links=document.head.querySelectorAll('link[rel="modulepreload"][href]')
  for (const link of links) {
    const url=new URL(link.href)
    if (url.origin!==location.origin || !/^\/assets\/[\w.$-]+\.m?js$/.test(url.pathname)) continue
    try {
      const exports=Object.values(await import(url.href))
      if (!exports.includes(pinia)) continue
      const direct=exports.filter(matches)
      let api
      if (direct.length===1) api=direct[0]
      else {
        const getters=exports.filter(clientGetter)
        if (getters.length!==1) continue
        api=getters[0]()
        if (!matches(api)) continue
      }
      return {api,client:kind==='images' ? imageClient(exports) : undefined}
    } catch (e) { console.warn('[Kimi++] 桌面接口加载失败',url.pathname,e.message) }
  }
  throw Error('未识别到当前窗口的桌面接口，请刷新或更新插件。')
}
function placeToolbarSlot(slot) {
  const bar = slot.closest('.toolbar, .composer-toolbar, .composer-actions, .composer-footer')
  if (!bar) return () => {}
  function align() {
    if (!bar.isConnected) return
    const left = bar.querySelector(':scope > .toolbar-left') || bar
    const topOf = el => {
      let node = el
      while (node && node.parentElement !== left) node = node.parentElement
      return node
    }
    const anchor = left.querySelector('.perm-pill') || left.querySelector('.composer-attach')
    const reference = anchor && topOf(anchor)
    const before = reference ? reference.nextSibling : (left === bar ? null : left.firstChild)
    if (slot.parentElement === left && (reference ? slot.previousElementSibling === reference : slot.nextSibling === before)) return
    if (typeof left.moveBefore === 'function' && left.isConnected === slot.isConnected) left.moveBefore(slot, before)
    else left.insertBefore(slot, before)
  }
  align()
  const order = new MutationObserver(() => align())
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

function createGitClient(ctx,scope,opts,{active,version,resume,changed,resolved}) {
  const {sid:sessionId,workspace} = scope
  const readOnly = !sessionId
  let project, connection, retryTimer, retryDelay = 1500, discover = false, pending
  const address = 'http://127.0.0.1:48177/v1/git'
  const post = (body,options)=>ctx.net.fetch(address,{
    method:'POST',headers:{'Content-Type':'application/json'},credential:'git-local',body:JSON.stringify(body)
  },options)
  const viewer = crypto.getRandomValues(new Uint32Array(4)).join('-')
  let order = 0
  const target = path=>({sessionId,cwd:project.cwd,projectId:project.projectId,path,...(discover?{viewer,order:++order}:{})})
  function check(id) {
    if (!active(id)) throw Error('会话已切换。')
  }
  function localOnly(session) {
    if (location.pathname.startsWith('/devices/') || session?.hostId || session?.host_id || session?.remoteHostId) throw Error('仅支持本机项目。')
  }
  function offline(reason) {
    connection = null
    const message = reason || '正在等待公共增强核心。请双击「公共增强核心」文件夹中的「更新公共核心.vbs」。'
    return Object.assign(Error(message),{offline:true})
  }
  function retry() {
    if (!active() || retryTimer) return
    retryTimer = setTimeout(()=>{retryTimer = null; resume()},retryDelay)
    retryDelay = Math.min(retryDelay*2,30000)
  }
  opts.signal.addEventListener('abort',()=>clearTimeout(retryTimer),{once:true})
  async function send(action,values={},signal=opts.signal) {
    check()
    let body = {action,...values}
    for (let i=0;i<480;i++) {
      signal.throwIfAborted()
      let response
      try {
        response = await post(body,{signal})
      } catch { signal.throwIfAborted(); check(); throw Object.assign(offline(),{unreachable:true}) }
      signal.throwIfAborted()
      check()
      let result
      try { result = JSON.parse(response.body) } catch { throw Error('公共增强核心响应异常，请检查版本。') }
      if (response.status===401) throw offline(result.error)
      if (response.status!==200 || result.error) throw Error(result.error || '本机 Git 请求失败。')
      if (!result.job) return result.value
      await new Promise(resolve=>{
        const finish = ()=>{clearTimeout(timer); signal.removeEventListener('abort',finish); resolve()}
        const timer = setTimeout(finish,350)
        signal.addEventListener('abort',finish,{once:true})
      })
      check()
      body = {action:'result',job:result.job}
    }
    throw Error('操作等待超时，请先刷新状态再决定是否重试。')
  }
  async function connect() {
    await scope.credential()
    const coreVersion = await send('initialize')
    const minor = Number(coreVersion?.match(/^1\.(\d+)\./)?.[1])
    if (readOnly && !(minor>=13)) throw Error('无会话 Git 需要公共增强核心 1.13.0 或更新版，请双击「更新公共核心.vbs」。')
    if (!coreVersion?.startsWith('1.') || coreVersion==='1.0.0') throw Error('请双击「更新公共核心.vbs」以加载新版核心。')
    discover = minor>=11
  }
  async function rpc(action,values,signal=opts.signal) {
    check()
    localOnly()
    if (readOnly) {
      if (!workspace) throw Error('请先打开并信任当前本机项目。')
      if (action==='summary') action = 'overview'
      if (!['repositories','overview','ignored'].includes(action)) throw Error('无会话时仅可查看 Git，操作前请打开本机项目会话。')
      values = {...values,workspaceId:workspace.wid}
    }
    connection ??= connect().catch(error=>{connection=null; throw error})
    await connection
    check()
    const request = signal===opts.signal?signal:AbortSignal.any([opts.signal,signal])
    const value = await send(action,discover?{...values,discover:true}:values,request)
    clearTimeout(retryTimer); retryTimer=null; retryDelay=1500
    return value
  }
  async function refreshProject(id,rediscover,onVerified) {
    localOnly()
    let cwd = workspace?.cwd
    if (!readOnly) {
      const view = await ctx.core.request('sessions.view',{id:sessionId},opts)
      check(id)
      const session = view?.session ?? view
      localOnly(session)
      if (!session?.cwd) throw Error('当前会话没有工作目录，请打开本机项目后重试。')
      cwd = session.cwd
    }
    if (project && project.cwd!==cwd) {
      changed(); project = null; resolved(null)
    }
    if (project?.selected && discover) {
      onVerified()
      if (!rediscover && performance.now()-project.scanned<30000) return
    }
    if (project && !discover) connection = null
    const {projectId,roots,dirs,warnings=[]} = await rpc('repositories',{sessionId,cwd})
    check(id)
    const key = projectId && 'repo-'+projectId
    let saved
    if (key && roots.length>1) {
      try {saved = await ctx.storage.get(key)} catch {warnings.push('读取上次选择失败，请核对当前仓库。')}
    }
    check(id)
    const selected = roots.includes(saved)?saved:roots[0]
    if (selected!==project?.selected || projectId!==project?.projectId || cwd!==project?.cwd) changed()
    project = {cwd,projectId,roots,key,selected,dirs,warnings,discover,scanned:performance.now()}
    resolved(project)
  }
  async function select(path) {
    const id = version()
    discard()
    const next = await rpc('overview',target(path))
    check(id)
    if (next.root!==path) throw Error('仓库目录已变化，请刷新。')
    await ctx.storage.set(project.key,path)
    if (await ctx.storage.get(project.key)!==path) throw Error('未能记住项目仓库，请重试。')
    check(id)
    project.selected = path
    changed()
    return next
  }
  function discard() {
    if (!pending) return
    const body = pending
    pending = null
    post(body,{}).then(response=>{
      const result = JSON.parse(response.body)
      if (response.status!==200 || result.error) throw Error(result.error || response.status)
    }).catch(e=>console.warn('[Git] 取消确认请求失败',e.message))
  }
  async function prepare(rediscover,onVerified) {
    const id = version()
    check(id)
    if (scope.error) throw Error(scope.error)
    try { await refreshProject(id,rediscover,onVerified) }
    catch (e) {
      if (active(id) && !e.unreachable) {project = null; resolved(null)}
      throw e
    }
    check(id)
    if (!project.selected) throw Error('当前项目及其下一级目录中没有可用的 Git 仓库。')
  }
  async function request(action,values={}) {
    const id = version()
    check(id)
    if (!project?.selected) throw Error('请先刷新仓库。')
    const where = target(project.selected)
    if (action==='confirm') pending = null
    const preparing = discover && ['commit','push','commitPush','switch','create'].includes(action)
    if (preparing) pending = {action:'discard',...where,discover:true}
    try {
      const result = await rpc(action,{...values,...where})
      if (preparing && result?.confirm) {
        pending = {action:'discard',...where,discover:true,confirm:result.confirm}
        if (!active(id)) discard()
      }
      return result
    } catch (e) {
      if (preparing) discard()
      throw e
    }
  }
  async function ignored(root,paths,signal) {
    const {cwd,projectId} = project
    const hits = new Set(), skipped = new Set(), encoder = new TextEncoder()
    let batch = [], size = 0
    async function flush() {
      signal.throwIfAborted()
      const result = await rpc('ignored',{sessionId,cwd,projectId,root,paths:batch,partial:true},signal)
      signal.throwIfAborted()
      for (const path of result.hits) hits.add(path)
      for (const path of result.skipped) skipped.add(path)
      batch = []; size = 0
    }
    for (const path of paths) {
      const bytes = encoder.encode(JSON.stringify(path)).length+1
      if (batch.length && (batch.length>=128 || size+bytes>52000)) await flush()
      batch.push(path); size+=bytes
    }
    if (batch.length || !paths.length) await flush()
    return {hits,skipped}
  }
  return {prepare,request,select,retry,discard,ignored,summary:path=>rpc('summary',target(path)),get project(){return project}}
}

function repoName(path) { return path.split(/[\\/]/).at(-1) || path }
function repositoryPicker({content,el,icon},{project,data,summary,active,select}) {
  const {roots,selected,warnings} = project
  if (warnings?.length) el(content,'div',warnings.join('\n'),'note error')
  if (!selected) return
  const many = roots.length>1
  const group = el(content,many?'fieldset':'div',null,many?'repos':'section')
  if (many) el(group,'legend','项目关联仓库')
  const current = el(group,many?'button':'div',null,many?'repo-toggle':'row')
  current.append(icon('folder'))
  const folder = el(current,'span','Git · '+repoName(selected),'grow')
  el(folder,'small',selected,'path')
  if (!many) return
  current.type = 'button'
  const badge = el(current,'span',String(roots.length-1),'repo-count')
  badge.setAttribute('aria-label',`另有 ${roots.length-1} 个仓库`)
  current.append(icon('up'))
  const list = el(group,'div',null,'repo-list'), queue = []
  list.id = 'git-repositories'
  current.before(list)
  current.setAttribute('aria-controls',list.id)
  let started = false
  function start() {
    if (started) return
    started = true
    void readRows(); void readRows()
  }
  function expand(on,focus=true) {
    if (on) start()
    list.hidden = !on
    current.setAttribute('aria-expanded',String(on))
    if (!focus) return
    const checked = list.querySelector(':checked')
    if (on) {
      checked.focus({preventScroll:true})
      checked.nextElementSibling.scrollIntoView({block:'nearest'})
    } else current.focus()
  }
  expand(false,false)
  current.onclick = ()=>expand(list.hidden)
  group.onkeydown = event=>{
    if (event.key==='Escape' && !list.hidden) {
      event.preventDefault(); event.stopPropagation(); expand(false)
    } else if (event.target===current && event.key==='ArrowUp') {
      event.preventDefault(); expand(true)
    }
  }
  function status(value) {
    const branch = value.branch || value.oid?.slice(0,8) || '暂无提交'
    const count = value.count ?? value.files.length
    return branch+' · '+(count?count+' 个改动':'工作区干净')
  }
  const names = new Map()
  for (const path of roots) names.set(repoName(path),(names.get(repoName(path)) || 0)+1)
  roots.forEach((path,i)=>{
    const input = el(list,'input')
    input.type = 'radio'; input.name = 'repository'; input.id = 'git-repo-'+i
    input.value = path; input.checked = path===selected
    const row = el(list,'label',null,'repo-choice')
    row.htmlFor = input.id; row.title = path; row.append(icon('folder'))
    const body = el(row,'span',null,'grow'), name = repoName(path)
    el(body,'span',names.get(name)>1?path:name,'cut')
    const sub = el(body,'small',input.checked?(data?status(data):'读取失败'):'正在读取…','cut')
    row.append(icon('check'))
    input.onclick = ()=>{ if (path===selected) expand(false) }
    input.onchange = ()=>{ if (input.checked) select(path) }
    if (!input.checked) queue.push({path,sub})
  })
  async function readRows() {
    while (queue.length && active()) {
      const {path,sub} = queue.shift()
      try {
        const value = await summary(path)
        if (active()) sub.textContent = status(value)
      } catch (e) {
        if (active()) {sub.textContent = '暂时无法读取'; sub.title = e.message}
      }
    }
  }
  if (!project.discover) start()
}
const cacheSegment = /^(?:node_modules|bower_components|__pycache__|\.pytest_cache|\.mypy_cache|\.ruff_cache|\.venv|\.cache|\.next|\.nuxt|\.turbo|\.vite|\.gradle|\.parcel-cache|\.pnpm-store|\.yarn|\.tox|CMakeFiles)$/i
function insideBuildCache(path) {
  const parts = path.split('/')
  parts.pop()
  return parts.some(part=>cacheSegment.test(part)) || /(?:^|\/)(?:源码\/work\/(?:gocache|gomodcache|go-build|npm-cache|npm|web-inputs|host-ui-local-test)|target\/(?:debug|release)\/\.fingerprint)(?:\/|$)/i.test(path)
}
function fileSearch({pane,root,api,client,live,state,storePath,signal,message,reveal,entries}) {
  const input = pane.querySelector('.fts-head input')
  const style = document.createElement('style'), list = document.createElement('div')
  style.dataset.ekdpManaged = list.dataset.ekdpManaged = 'true'
  style.textContent = `
    .file-tree-sidebar .tree-row[data-git-ignored] .tree-name,.git-file-results button[data-git-ignored]{color:var(--color-text-secondary,GrayText);font-style:italic}
    .file-tree-sidebar:has(>.git-file-results:not([hidden]))>.fts-body{display:none}
    .git-file-results{flex:1;min-height:0;overflow:auto;scrollbar-width:thin;padding:4px;font:inherit}
    .git-file-results button{border:0;color:inherit;background:none;border-radius:6px;text-align:left;font:inherit;padding:7px 8px;cursor:pointer;display:flex;align-items:center;gap:7px;width:100%}
    .git-file-results button:hover,.git-file-results button:focus-visible{background:color-mix(in srgb,currentColor 7%,transparent)}
    .git-file-results svg{width:16px;height:16px;flex:none}.git-file-results span,.git-file-results small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .git-file-results small{max-width:44%;margin-left:auto;color:var(--color-text-faint,GrayText)}
    .git-file-results p{font-size:12px;margin:8px;overflow-wrap:anywhere}`
  list.className = 'git-file-results'; list.hidden = true
  list.setAttribute('aria-label','文件和文件夹搜索结果')
  const fallback = document.createElement('small')
  fallback.dataset.ekdpManaged = 'true'; fallback.hidden = true; fallback.setAttribute('role','status')
  pane.querySelector('.fts-head').after(fallback)
  pane.append(style,list)
  let caches, timer, running, navigation
  const text = ()=>input.value.trim()
  function hint(value) {
    const p = document.createElement('p'); p.setAttribute('role','status'); p.textContent = value; list.append(p)
  }
  async function locate(item) {
    input.value = ''; input.dispatchEvent(new Event('input',{bubbles:true}))
    const token = navigation = {}, parts = item.path.split('/')
    const valid = ()=>live() && navigation===token && !text() && pane.isConnected
    let path = ''
    for (const part of parts) {
      path = path?path+'/'+part:part
      const deadline = performance.now()+6000
      let row
      while (valid() && performance.now()<deadline) {
        row = pane.querySelector(`.tree-row[data-file-path="${CSS.escape(path)}"]`)
        if (row) break
        await reveal(path,item)
        await new Promise(resolve=>setTimeout(resolve,35))
      }
      if (!valid()) return
      if (!row || row.hasAttribute('data-file-symlink')) return message('无法定位 '+path+'，请刷新文件页后重试。')
      const folder = row.dataset.fileKind==='folder'
      if (!folder && path!==item.path) return message('文件目录已变化，请重新搜索。')
      if (!folder || !state()?.expanded[storePath(path)]) row.click()
      if (path===item.path) {
        row.scrollIntoView({block:'nearest'}); row.focus({preventScroll:true})
      }
    }
  }
  function result(item,ignored) {
    const button = document.createElement('button'), folder = folderEntry(item)
    button.type = 'button'; button.dataset.filePath = item.path; button.dataset.fileKind = folder?'folder':'file'
    button.title = item.path+(ignored?' · Git 已忽略':'')
    if (ignored) button.dataset.gitIgnored = ''
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
    svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('aria-hidden','true')
    const shape = document.createElementNS(svg.namespaceURI,'path')
    shape.setAttribute('d',folder?'M2 6V5H9L12 8H22V20H2Z':'M5 3H14L19 8V21H5ZM14 3V8H19')
    shape.setAttribute('stroke','currentColor'); shape.setAttribute('stroke-width','1.6'); shape.setAttribute('fill','none'); svg.append(shape)
    const name = document.createElement('span'); name.textContent = item.name
    button.append(svg,name)
    if (item.path.includes('/')) {
      const dir = document.createElement('small'); dir.textContent = item.path.slice(0,item.path.lastIndexOf('/')); button.append(dir)
    }
    button.onclick = ()=>locate(item).catch(e=>message(e.message))
    list.append(button)
  }
  async function search(query) {
    const controller = running = new AbortController()
    const request = AbortSignal.any([signal,controller.signal])
    const valid = ()=>!request.aborted && live() && text()===query
    if (!valid()) return
    try {
      const {items,truncated} = await api.suggestFilesAtRoots([root],{query,limit:100,showHidden:true},{signal:request})
      if (!valid()) return
      const found = new Map()
      for (const entry of [...entries().filter(entry=>entry.path.toLowerCase().includes(query.toLowerCase())),...items]) {
        const item = {...entry,path:entry.path.replace(/\/$/,'')}
        if (fileEntry(item) && (caches || !insideBuildCache(item.path))) found.set(item.path,item)
      }
      const matches = [...found.values()].slice(0,100)
      const {hits,skipped} = matches.length?await client.ignored(root,matches.map(checkPath),request):{skipped:new Set()}
      if (!valid()) return
      if (matches.length && skipped.size===matches.length) throw Error('无法核对搜索结果，请刷新后重试。')
      list.replaceChildren()
      for (const item of matches) if (!skipped.has(checkPath(item))) result(item,hits.has(checkPath(item)))
      if (skipped.size) hint('部分搜索结果已失效，请刷新后重试。')
      if (!matches.length) hint('没有匹配的文件或文件夹。')
      if (truncated || found.size>matches.length) hint('仅显示部分结果，请输入更具体的名称或路径。')
    } catch (e) {
      if (valid()) {
        list.hidden = true; list.replaceChildren()
        fallback.textContent = '增强搜索失败，已恢复原搜索：'+e.message
        fallback.hidden = false
      }
    }
  }
  function change() {
    navigation = null; clearTimeout(timer); running?.abort()
    const query = text()
    fallback.hidden = true; list.hidden = !query; list.replaceChildren()
    if (!query || !live()) return
    hint('正在搜索…')
    timer = setTimeout(()=>search(query),260)
  }
  input.addEventListener('input',change,{signal})
  input.addEventListener('keydown',event=>{
    if (event.isComposing || list.hidden) return
    if (event.key==='ArrowDown') {event.preventDefault(); list.querySelector('button')?.focus()}
    if (event.key==='Enter') {event.preventDefault(); list.querySelector('button')?.click()}
  },{signal})
  list.onkeydown = e=>{
    if (e.key==='ArrowDown' || e.key==='ArrowUp' || e.key==='Escape') {
      e.preventDefault()
      const next = e.key==='ArrowDown'?e.target.nextElementSibling:e.key==='ArrowUp'?e.target.previousElementSibling:null
      if (next?.matches('button')) next.focus()
      else input.focus()
    }
  }
  return {
    configure(value){if (value!==caches) {caches = value; change()}},
    stop(){clearTimeout(timer); navigation = null; running?.abort(); list.remove(); style.remove(); fallback.remove()}
  }
}
const fileCacheLimits = {roots:4,layers:32,items:128,age:60000,recent:6,warm:6,concurrent:3}

function gitFileCache() {
  const roots = new Map(), waiting = new Set()
  let work, unsubscribe, running = 0, background = 0
  function discard(key,scope) {
    roots.delete(key)
    scope.items.clear(); scope.recent.clear(); scope.heavy.clear()
  }
  function forget(projectId) {
    for (const [key,scope] of roots) if (scope.projectId===projectId) discard(key,scope)
  }
  function stop() {
    unsubscribe?.(); unsubscribe = work = null
    for (const [key,scope] of roots) discard(key,scope)
  }
  function scope(target,projectId) {
    if (target.work!==work) {
      stop(); work = target.work
      unsubscribe = work.$subscribe?.(()=>{
        for (const [key,item] of roots) {
          const workspace = work.workspaceById?.get?.(item.wid) ?? work.workspaces?.find?.(w=>w.id===item.wid)
          if (work.trustByWorkspaceId[item.wid]!==true || isRemote(workspace) || (work.activeWorkspaceId===item.wid && work.isLocalWorkspace===false)) discard(key,item)
        }
      },{detached:true,flush:'sync'})
    }
    const {wid,root} = target, key = JSON.stringify([wid,projectId,root])
    const current = roots.get(key) ?? {wid,projectId,items:new Map(),recent:new Set(),heavy:new Set()}
    touch(roots,key,current,fileCacheLimits.roots)
    return current
  }
  function pump() {
    for (const job of waiting) if (job.signal.aborted) {waiting.delete(job); job.resolve()}
    while (running<fileCacheLimits.concurrent) {
      let job, rank = Infinity
      for (const candidate of waiting) {
        const priority = candidate.priority()
        if (priority<rank && (priority<2 || background<fileCacheLimits.concurrent-1)) {job = candidate; rank = priority}
      }
      if (!job) return
      waiting.delete(job); running++; if (rank>=2) background++
      void job.run().then(job.resolve,job.reject).finally(()=>{
        running--; if (rank>=2) background--; pump()
      })
    }
  }
  function enqueue(signal,priority,run) {
    return new Promise((resolve,reject)=>{
      waiting.add({signal,priority,run,resolve,reject}); pump()
    })
  }
  return {scope,forget,stop,enqueue,pump}
}

function touch(collection,key,value,limit) {
  collection.delete(key)
  if (collection instanceof Map) collection.set(key,value)
  else collection.add(key)
  if (collection.size>limit) collection.delete(collection.keys().next().value)
}

function warmFolder(path) {
  return !insideBuildCache(path+'/_')
}
const fileMetadata = /^(?:\.git|\.hg|\.svn|\.bzr|\.jj|_darcs|CVS)$/i
const folderEntry = entry=>entry.kind==='directory' || entry.isDirectory===true
const checkPath = entry=>entry.path+(folderEntry(entry)?'/':'')
const parentPath = path=>path.slice(0,Math.max(0,path.lastIndexOf('/')))
function fileEntry(entry) {
  return entry.kind!=='symlink' && typeof entry.path==='string' && entry.path.split('/').every(part=>
    part && part!=='.' && part!=='..' && !/[\\:\0]/.test(part) && !fileMetadata.test(part))
}
function fileDesktop(scope,project) {
  const {sid,workspace} = scope
  const {pinia,session,work,wid:currentWid,trusted,sid:currentSid} = sid?desktop(sid):desktop()
  if (!scope.sessionActive() || (sid?(!trusted || sid!==currentSid):!workspace)) throw Error('请先打开并信任当前本机项目。')
  const store = pinia._s.get('kimi.files')
  if (!store?.fileTreeBySession || !store.$onAction || !store.resolveFileTreeRoot || (sid && !work.sessionPanelRoots)) {
    throw Error('未识别到文件树，请打开「文件」页后重试。')
  }
  const wid = workspace?.wid ?? currentWid
  const {root:cwd,roots} = workspace?{root:workspace.cwd,roots:workspace.roots}:work.sessionPanelRoots(session)
  const root = roots.length>1?store.resolveFileTreeRoot(wid,roots,cwd):cwd
  const normal = value=>value.replaceAll('\\','/').replace(/\/$/,'').toLowerCase()
  if (!root || !project.dirs.some(dir=>normal(dir)===normal(root))) throw Error('文件根目录已变化，请刷新 Git。')
  return {pinia,work,wid,store,root,base:root===cwd?'.':root,treeId:sid || `workspace:${root}`,workspace:!sid}
}

async function attachGitFiles(scope,project,client,active,report,validate) {
  const bus = globalThis[Symbol.for('ekdp.dom-observer.v1')]
  const {pinia,work,store} = fileDesktop(scope,project)
  if (!bus?.observe) throw Error('当前窗口不支持监听文件页，请更新 KimiCode+。')
  const {api} = await desktopClient(pinia,'files')
  if (!active()) throw Error('项目已切换。')
  let current, frame, caches = false, stopped = false
  function reset() {
    current?.stop(); current = null
  }
  function stop() {
    stopped = true; cancelAnimationFrame(frame)
    offWork?.(); offStore(); offPage(); reset()
  }
  function sync() {
    if (stopped || !active()) return
    let target
    try {target = fileDesktop(scope,project)} catch (e) {reset(); throw e}
    if (current?.root!==target.root || current.base!==target.base || current.wid!==target.wid) {
      reset()
      const view = current = fileTreeView({...target,api,client,cache:scope.fileCache,report,projectId:project.projectId,changed:schedule,live:()=>{
        if (stopped || !active() || current!==view) return false
        try {
          const now = fileDesktop(scope,project)
          return now.root===target.root && now.base===target.base && now.wid===target.wid && now.store===store
        } catch {return false}
      }})
    }
    current.setPane(document.querySelector('.file-tree-sidebar'),caches)
    current.refresh()
  }
  function schedule() {
    if (frame || stopped) return
    frame = requestAnimationFrame(()=>{
      frame = null
      try {sync()} catch (e) {report(e.message)}
    })
  }
  const offWork = work.$subscribe?.(()=>{
    if (current && !current.live()) reset()
    schedule()
  },{detached:true,flush:'sync'})
  const offStore = store.$onAction(({name,args,after})=>{
    if (name==='selectFileTreeRoot') return after(schedule)
    if (args[0]!==current?.treeId) return
    if (name==='commitFileTreeChildren') after(()=>{current?.acceptNative(args[3],true); schedule()})
    if (name==='setFileTreeExpanded') after(()=>{current?.expand(args[1],args[2]); schedule()})
    if (name==='clearSessionFileTree' || name==='pruneFileTreeForRefresh' || name==='invalidateSessionFileTree') after(()=>{current?.invalidate(); schedule()})
    if (name==='endFileTreeLoad' || name==='failFileTreeLoad') after(schedule)
  },true)
  const offPage = bus.observe({target:document.querySelector('#app'),childList:true,subtree:true},records=>{
    if (current?.pane && !current.pane.isConnected || records.some(record=>
      current?.pane?.contains(record.target) || [...record.addedNodes].some(node=>node.matches?.('.file-tree-sidebar') || node.querySelector?.('.file-tree-sidebar')))) schedule()
  })
  try {
    sync()
    if (validate) await current?.validate()
  } catch (e) {stop(); throw e}
  return {stop,search(value){caches = value; current?.search(caches)}}
}

function fileTreeView({api,store,work,wid,root,base,treeId,workspace,client,cache,projectId,report,changed,live}) {
  const lifetime = new AbortController(), {signal} = lifetime
  const saved = cache.scope({work,wid,root},projectId)
  const layers = new Map(), marked = new Map(), reads = new Map(), warm = new Set(), warmed = new Set()
  const state = ()=>store.fileTreeBySession[treeId]
  const storePath = path=>base==='.'?path || '.':path?base+'/'+path:base
  const relative = key=>key===base?'':base==='.'?key:key?.startsWith(base+'/')?key.slice(base.length+1):null
  let pane, search, notice, timer, lastMessage, rootPrepared, shallowPrepared, warmRunning = 0, generation = new AbortController()
  function message(text) {
    if (!live()) return
    if (lastMessage!==text) {lastMessage = text; report(text)}
    if (notice && notice.textContent!==text) {notice.textContent = text; notice.hidden = !text}
  }
  function restoreMark(node,title) {
    node.removeAttribute('data-git-ignored')
    if (node.title==='Git 已忽略') {
      if (title==null) node.removeAttribute('title')
      else node.title = title
    }
    marked.delete(node)
  }
  function mark() {
    const ignored = new Set()
    for (const layer of layers.values()) for (const path of layer.data?.hits ?? []) ignored.add(path.replace(/\/$/,''))
    for (const [node,title] of marked) if (!node.isConnected || !ignored.has(node.dataset.filePath)) restoreMark(node,title)
    for (const row of pane.querySelectorAll('.tree-row[data-file-path]')) {
      if (!ignored.has(row.dataset.filePath) || marked.has(row)) continue
      marked.set(row,row.getAttribute('title'))
      row.dataset.gitIgnored = ''; row.title = 'Git 已忽略'
    }
  }
  function restoreLayer(path,layer) {
    const tree = state(), key = storePath(path)
    if (tree && (layer.shown || layer.withheld) && tree.children[key]===layer.shown) {
      if (layer.original===undefined) delete tree.children[key]
      else tree.children[key] = layer.original
    }
    layers.delete(path)
  }
  function publish(path,layer,data) {
    const tree = state(), key = storePath(path)
    if (!tree || !live() || layers.get(path)!==layer) return
    const current = tree.children[key]
    const previous = layer.data
    layer.data = data
    if (layer.shown && current===layer.shown && previous?.items===data.items &&
      (previous.skipped===data.skipped || (!previous.skipped?.size && !data.skipped?.size))) return
    if (current!==layer.shown) {layer.original = current; layer.shown = undefined}
    layer.withheld = false
    const items = data.items.filter(item=>!data.skipped?.has(checkPath(item)))
    const paths = new Set(items.map(item=>item.path))
    for (const entry of layer.original ?? []) {
      if (!paths.has(entry.path) && !fileMetadata.test(entry.name) && (data.truncated || entry.kind==='symlink' || data.skipped?.has(checkPath(entry)))) items.push(entry)
    }
    if (current?.length===items.length && current.every((item,i)=>item===items[i])) return
    tree.children[key] = items
    layer.shown = tree.children[key]
    changed()
  }
  function acceptNative(key,committed=false) {
    const path = relative(key), layer = layers.get(path)
    if (!layer || !live()) return
    if (layer.data) publish(path,layer,layer.data)
    else if (committed && path && reads.has(path) && state()?.children[key]?.length===0) {
      layer.original = state().children[key]; layer.withheld = true
      delete state().children[key]
    }
  }
  function snapshot(path) {
    const data = saved.items.get(path)
    if (data && Date.now()-data.time<=fileCacheLimits.age) {
      touch(saved.items,path,data,fileCacheLimits.layers)
      return data
    }
    saved.items.delete(path)
  }
  function queueWarm(paths) {
    const candidates = [...paths,...warm]
    warm.clear()
    for (const path of candidates) {
      if (!warmFolder(path) || warmed.has(path) || reads.has(path) || layers.has(path) || saved.heavy.has(path)) continue
      if (warm.size>=fileCacheLimits.warm) break
      warm.add(path)
    }
    scheduleWarm()
  }
  function warmChildren(path,data) {
    if (data.truncated || data.items.length>fileCacheLimits.items) return
    const dirs = data.items.filter(entry=>folderEntry(entry) && !data.skipped?.has(checkPath(entry))).map(entry=>entry.path)
    const recent = [...saved.recent].reverse().filter(dir=>!path || dirs.includes(dir))
    queueWarm([...recent,...dirs])
  }
  function scheduleWarm() {
    if (timer!==undefined || !warm.size || warmRunning>=2) return
    timer = setTimeout(()=>{
      timer = undefined
      if (!live()) return
      while (warm.size && warmRunning<2) {
        const path = warm.values().next().value
        warm.delete(path)
        if (layers.has(path)) continue
        touch(warmed,path,null,fileCacheLimits.layers)
        warmRunning++
        void read(path).done.finally(()=>{warmRunning--; scheduleWarm()})
      }
    },0)
  }
  function read(path) {
    if (reads.has(path)) return reads.get(path)
    const request = generation.signal
    const valid = ()=>!request.aborted && live()
    const job = {...Promise.withResolvers(),data:snapshot(path)}
    reads.set(path,job)
    const setData = data=>{
      job.data = data
      const layer = layers.get(path)
      if (layer) publish(path,layer,data)
    }
    job.done = (async()=>{
      try {
        let data
        await cache.enqueue(request,()=>layers.has(path)?0:2,async()=>{
          if (!valid()) return
          const params = {path:storePath(path),depth:1,showHidden:true,allowIgnoredGlobs:['**'],allowExternalSymlinks:false}
          const result = await (workspace?api.listWorkspaceDirectory(wid,params):api.listDirectory(treeId,params))
          if (!valid()) return
          const items = result.items.filter(entry=>fileEntry(entry) && parentPath(entry.path)===path)
          const heavy = result.truncated || items.length>fileCacheLimits.items
          if (heavy) {
            touch(saved.heavy,path,null,fileCacheLimits.layers)
            saved.items.delete(path)
          } else saved.heavy.delete(path)
          if (heavy && !layers.has(path)) return
          data = {items,truncated:result.truncated,hits:layers.get(path)?.data?.hits ?? job.data?.hits}
          setData(data)
          if (!path && shallowPrepared!==generation) {
            shallowPrepared = generation; warmChildren(path,data)
          } else if (path && layers.has(path)) warmChildren(path,data)
        })
        job.resolve()
        if (!valid() || !data) return
        await cache.enqueue(request,()=>layers.has(path)?1:2,async()=>{
          if (!valid() || (!layers.has(path) && (data.truncated || data.items.length>fileCacheLimits.items))) return
          const paths = data.items.map(checkPath)
          const {hits,skipped} = paths.length?await client.ignored(root,paths,request):{hits:new Set(),skipped:new Set()}
          if (!valid()) return
          const checked = {...data,hits,skipped,time:Date.now()}
          if (!checked.truncated && !skipped.size && checked.items.length<=fileCacheLimits.items) touch(saved.items,path,checked,fileCacheLimits.layers)
          else saved.items.delete(path)
          setData(checked)
        })
      } catch (e) {
        job.resolve(e)
        if (valid()) {
          const layer = layers.get(path)
          if (layer) {
            layer.error = e.message
            if (layer.withheld) {
              const children = state()?.children, key = storePath(path)
              if (children && children[key]===undefined) children[key] = layer.original
              layer.withheld = false
            }
          } else if (!path) message(e.message)
        }
      } finally {
        if (reads.get(path)===job) reads.delete(path)
        if (valid()) changed()
      }
    })()
    return job
  }
  function ensure(path) {
    let layer = layers.get(path)
    if (!layer) layers.set(path,layer = {original:state()?.children[storePath(path)]})
    if (layer.generation!==generation) {
      layer.generation = generation; layer.error = ''
      const job = read(path)
      if (job.data) publish(path,layer,job.data)
      if (path && job.data) warmChildren(path,job.data)
      cache.pump()
    }
    return layer
  }
  function expand(key,on) {
    if (!pane || !on || !live()) return
    const path = relative(key)
    if (path && fileEntry({path})) {
      touch(saved.recent,path,null,fileCacheLimits.recent)
      queueMicrotask(refresh)
    }
  }
  function refresh() {
    if (!live()) return
    if (rootPrepared!==generation) {
      rootPrepared = generation
      if (!pane || !state()) read('')
      queueWarm([...saved.recent].reverse())
    }
    if (!pane || !state()) return
    const visible = new Set([''])
    for (const path of visible) {
      const layer = ensure(path), key = storePath(path)
      if (layer.data) acceptNative(key)
      for (const item of state().children[key] ?? []) {
        if (folderEntry(item) && fileEntry(item) && state().expanded[storePath(item.path)]) visible.add(item.path)
      }
    }
    for (const [path,layer] of layers) if (!visible.has(path)) restoreLayer(path,layer)
    mark()
    const notes = [[...layers.values()].find(layer=>layer.error)?.error]
    if ([...layers.values()].some(layer=>layer.data?.skipped?.size)) notes.push('部分条目无法核对，请刷新文件页。')
    if ([...layers.values()].some(layer=>layer.data?.truncated)) notes.push('目录内容较多，仅显示部分条目。')
    message(notes.filter(Boolean).join(' '))
  }
  function invalidate() {
    generation.abort(); generation = new AbortController()
    reads.clear(); saved.items.clear(); warm.clear(); warmed.clear()
  }
  async function reveal(path,item) {
    const parent = parentPath(path), layer = layers.get(parent)
    if (!layer?.data?.truncated || (layer.shown ?? layer.original)?.some(row=>row.path===path)) return
    const data = layer.data, request = generation.signal
    const entry = path===item.path?item:{path,name:path.split('/').at(-1),kind:'directory'}
    const {hits,skipped} = await client.ignored(root,[checkPath(entry)],request)
    if (request.aborted || !live() || layers.get(parent)!==layer || layer.data!==data) return
    if (skipped.size) throw Error('条目已失效，请刷新文件页后重试。')
    publish(parent,layer,{...data,items:[...data.items,entry],hits:new Set([...data.hits ?? [],...hits])})
  }
  function detachPane() {
    search?.stop(); notice?.remove(); search = notice = null
    for (const [path,layer] of layers) restoreLayer(path,layer)
    for (const [node,title] of marked) restoreMark(node,title)
  }
  function setPane(next,caches) {
    if (pane===next) return
    detachPane(); pane = null
    if (!next) return
    if (!next.querySelector('.fts-head input')) throw Error('未识别到文件搜索框，请更新 Git 插件。')
    pane = next
    notice = document.createElement('small'); notice.dataset.ekdpManaged = 'true'; notice.hidden = true
    notice.setAttribute('role','status'); notice.style.cssText = 'padding:4px 10px;overflow-wrap:anywhere'
    pane.querySelector('.fts-head').after(notice)
    search = fileSearch({pane,root,api,client,live,state,storePath,signal,message,reveal,entries:()=>[...layers.values()].flatMap(layer=>layer.shown ?? [])})
    search.configure(caches)
  }
  function stop() {
    clearTimeout(timer); generation.abort(); lifetime.abort(); detachPane(); reads.clear(); warm.clear(); cache.pump()
  }
  return {root,base,wid,treeId,live,get pane(){return pane},setPane,refresh,expand,acceptNative,invalidate,stop,
    async validate(){const error = await read('').promise; if (error) throw error},search:value=>search?.configure(value)}
}
function fileSettings(ctx,scope,client,{el,button,active}) {
  let state, paint = ()=>{}
  const valid = item=>state===item && active()
  const options = value=>({show:value?.show!==false,caches:value?.caches===true})
  async function enable(item,validate=false) {
    const adapter = await attachGitFiles(scope,item.project,client,()=>valid(item),message=>{
      if (valid(item)) {item.message = message; paint()}
    },validate)
    if (!valid(item)) {adapter.stop(); return}
    item.adapter = adapter
    adapter.search(item.prefs.caches)
  }
  async function resolve(project) {
    const signature = project && JSON.stringify([project.projectId,project.cwd,project.dirs,project.discover])
    if (signature && state?.signature===signature && !state.error) return
    state?.adapter?.stop()
    state = null
    if (!project) return
    const item = state = {project,signature,prefs:options(),busy:true,key:'files-'+project.projectId}
    if (!project.discover) item.reason = '请双击「更新公共核心.vbs」加载 1.11 或更高版本。'
    else if (!project.projectId || !project.dirs?.length) item.reason = '无法核实本机项目，请重新打开项目。'
    try {
      if (item.reason) return
      item.prefs = options(await ctx.storage.get(item.key))
      if (!valid(item)) return
      if (item.prefs.show) await enable(item)
      else scope.fileCache.forget(item.project.projectId)
    } catch (e) {
      item.error = e.message || '无法读取项目设置。'
      item.prefs.show = false
    } finally {item.busy = false; if (valid(item)) paint()}
  }
  async function toggle(name,checked) {
    const item = state
    if (!item || item.busy || !valid(item)) return
    const before = item.prefs, next = {...before,[name]:checked}
    item.busy = true; item.error = ''; item.message = ''; item.prefs = next; paint()
    try {
      if (next.show && !item.adapter) await enable(item,true)
      if (!valid(item)) return
      await ctx.storage.set(item.key,next)
      const saved = await ctx.storage.get(item.key)
      if (saved?.show!==next.show || saved?.caches!==next.caches) throw Error('项目设置保存失败，请重试。')
      if (!valid(item)) return
      if (next.show) item.adapter.search(next.caches)
      else {item.adapter?.stop(); item.adapter = null; scope.fileCache.forget(item.project.projectId)}
    } catch (e) {
      item.prefs = before
      if (!before.show) {item.adapter?.stop(); item.adapter = null; scope.fileCache.forget(item.project.projectId)}
      item.error = e.message || '无法更新文件显示。'
    } finally {item.busy = false; if (valid(item)) paint()}
  }
  function mount(row) {
    const group = el(row.parentNode,'div',null,'file-settings')
    group.id = 'git-file-settings'; group.hidden = true
    const gear = button(row,'项目文件设置','gear',()=>{
      group.hidden = !group.hidden
      gear.setAttribute('aria-expanded',String(!group.hidden))
      paint()
    },'icon')
    gear.title = '项目文件设置'; gear.setAttribute('aria-controls',group.id); gear.setAttribute('aria-expanded','false')
    function option(name,text) {
      const label = el(group,'label',null,'row')
      el(label,'span',text,'grow')
      const input = el(label,'input')
      input.type = 'checkbox'; input.name = name; input.setAttribute('switch',''); input.setAttribute('role','switch')
      input.onchange = ()=>toggle(name,input.checked)
      return input
    }
    const show = option('show','显示 Git 忽略项'), caches = option('caches','搜索依赖与构建缓存')
    const note = el(group,'small'); note.setAttribute('role','status')
    paint = ()=>{
      if (!group.isConnected) return
      show.checked = !!state?.prefs.show
      caches.checked = !!state?.prefs.caches
      show.disabled = !state || !!state.reason || state.busy
      caches.disabled = show.disabled || !show.checked
      note.textContent = !state?'请先连接公共增强核心并打开本机项目。':state.reason || state.error || state.message || (state.busy?'正在更新…':'仅影响本项目的「文件」页。')
      note.className = state?.error?'error':''
    }
    paint()
  }
  return {resolve,mount}
}
function createGitViews({content,el,button,icon,title,controls,message},{render,write,showGraph,request,version,readOnly},draft) {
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
    const tracking = data.upstream?`${data.upstream} · 领先 ${data.ahead}，落后 ${data.behind}`:data.branch?'未关联远程分支':'分离状态'
    if (readOnly) {
      const branch = el(el(content,'div',null,'section'),'div',null,'row')
      branch.append(icon('branch'))
      el(el(branch,'span',branchName(data),'grow'),'small',tracking,'path')
    } else {
      const branch = button(content,branchName(data),'branch',()=>render('branches'))
      branch.append(icon('down'))
      el(branch.querySelector('span'),'small',tracking,'sub')
    }
    const changes = button(content,files.length?'待提交 · '+files.length+' 个文件':'没有未提交的更改','changes',()=>render('changes'))
    stats(changes,files)
    if (readOnly) el(content,'div','当前为项目只读概览。打开本机项目会话后可查看图谱、切换分支、提交与推送。','note muted')
    else {
      button(content,'Git 图谱','graph',showGraph)
      button(content,'提交与推送','push',()=>render('commit'))
    }
  }
  function changes(data) {
    title('全部变更 · '+data.files.length+' 个文件',()=>render('overview'))
    const list = el(content,'div',null,'list')
    for (const file of data.files) fileRow(list,file)
    if (!data.files.length) el(list,'div','工作区干净。','note muted')
    if (!readOnly) {
      if (data.files.length) button(content,'查看工作区差异','file',()=>render('diff'))
      button(content,'提交与推送','push',()=>render('commit'),'line primary')
    }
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
    .repo-list{max-height:min(30dvh,225px);overflow:auto;scrollbar-width:thin;overscroll-behavior:contain;border-bottom:1px solid var(--line);padding-bottom:4px;margin-bottom:4px}
    .repo-toggle{align-items:flex-start}.repo-toggle>svg{margin-top:2px}.repo-toggle[aria-expanded=true]>svg:last-child{transform:rotate(180deg)}
    .repo-count{padding:0 6px;min-width:21px;text-align:center;background:var(--tint);border-radius:6px;font-size:13px;font-variant-numeric:tabular-nums}
    .bar button[aria-expanded=true]{background:var(--wash);color:var(--ink)}.file-settings{padding:5px 9px;border-block-start:1px solid var(--line);margin:5px 4px}
    .file-settings label{padding:7px 0;cursor:pointer}.file-settings label:has(:disabled){cursor:default;color:var(--muted)}.file-settings small{display:block;white-space:pre-wrap}
    .file-settings input{appearance:none;background:var(--muted);border-radius:20px;width:32px;height:18px;padding:2px;margin:0;cursor:inherit;flex:none}
    .file-settings input::before{content:'';display:block;background:white;border-radius:50%;width:14px;height:14px}
    .file-settings input:checked{background:var(--ink)}.file-settings input:checked::before{transform:translateX(14px);background:var(--paper)}
    .file-settings input:disabled{opacity:.5}.file-settings input:focus-visible{outline-offset:2px}
    @media(forced-colors:active){.file-settings input{appearance:auto}.file-settings input::before{display:none}}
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
    up:'m6 15 6-6 6 6',gear:'M9.5 4 10 2h4l.5 2 2.8 1.6 2-.5 2 3.5-1.5 1.6v3.6l1.5 1.6-2 3.5-2-.5-2.8 1.6-.5 2h-4l-.5-2-2.8-1.6-2 .5-2-3.5 1.5-1.6v-3.6L2.7 8.6l2-3.5 2 .5Z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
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
  let data, mode, graph, feedback, reading, summary, warmTimer, progressTimer
  let deferred, updated = -Infinity
  const fresh = ()=>data && performance.now()-updated<3000
  function invalidate() {
    clearTimeout(warmTimer)
    data = summary = deferred = null
    updated = -Infinity
  }
  const draft = {message:'',createName:'',query:'',includeAll:false}
  const native = 'popover' in HTMLElement.prototype
  const open = ()=>native?pop.matches(':popover-open'):!pop.hidden
  const active = (id=ticket)=>id===ticket && !events.signal.aborted && host.isConnected && prefs.enabled && sessionActive()
  const available = ()=>!content.inert && active()
  const client = createGitClient(ctx,scope,opts,{
    active,version:()=>ticket,resume:()=>refresh(true),resolved:project=>settings.resolve(project),
    changed(){
      invalidate(); badge(null); draft.message = draft.createName = draft.query = ''; draft.includeAll = false; feedback = null
      if (open() && !content.inert) pendingOverview()
    }
  })
  const readOnly = !scope.sid
  const settings = fileSettings(ctx,scope,client,{el,button,active})
  const views = createGitViews({content,el,button,icon,title,controls,message},{render,write,showGraph,request:client.request,version:()=>ticket,readOnly},draft)
  const branchLabel = value=>value?.branch || value?.oid?.slice(0,8)
  const changeCount = value=>value?.count ?? value?.files?.length
  function badge(value) {
    const name = branchLabel(value) || 'Git', n = changeCount(value)
    trigger.querySelector('.cut').textContent = name
    trigger.querySelector('.count').textContent = n && prefs.count?'('+n+')':''
    trigger.setAttribute('aria-label','Git · '+name+(n?'，'+n+' 个未提交文件':''))
    trigger.removeAttribute('title')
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
  function sync(visible=open()) {
    trigger.setAttribute('aria-expanded',String(visible))
    if (!visible) {
      pinned = false; draft.includeAll = false; client.discard()
      clearTimeout(progressTimer)
      if (reading && active(reading.id) && mode==='overview' && !content.inert) reading.view = null
      else ticket++
    }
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
    if (!content.inert) showOverview()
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
    pop.addEventListener('beforetoggle',event=>sync(event.newState==='open'))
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
  trigger.addEventListener('pointerenter',event=>{if (event.pointerType!=='touch') warm()},opts)
  trigger.addEventListener('focus',warm,opts)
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
    if (!open() && !graph?.open && (scope.workspace || trigger.getClientRects().length)) {
      if (reading && active(reading.id) && (!reconnect || reading.scan)) return
      load('summary',!!reconnect)
    }
    else if (reconnect && waiting && open() && mode==='overview') load()
  }
  window.addEventListener('focus',()=>refresh(),opts)
  document.addEventListener('visibilitychange',()=>refresh(),opts)
  if (scope.workspace && prefs.enabled) document.querySelector('#app')?.addEventListener('click',event=>{
    if (!event.target.closest?.('.file-tree-sidebar .fts-head button')) return
    requestAnimationFrame(()=>{
      if (!available() || document.hidden) return
      if (reading && active(reading.id)) reading.rescan = true
      else void load(open()?mode:'summary',true)
    })
  },{...opts,capture:true})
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
  function controls(row,ready=!!data) {
    if (mode==='overview' && ready) settings.mount(row)
    if (data) button(row,'刷新','refresh',()=>{
      if (!reading?.scan || !active(reading.id)) void load(mode)
    },'icon')
    button(row,'关闭','close',close,'icon')
  }
  function repositories() {
    const id = ticket
    repositoryPicker({content,el,icon},{project:client.project,data,summary:client.summary,active:()=>active(id),select:switchRepository})
  }
  async function switchRepository(path) {
    const {selected,roots} = client.project
    if (!available() || selected===path || !roots.includes(path)) return
    pinned = content.inert = true
    const id = ++ticket
    message('正在切换到 '+repoName(path)+'…')
    let error
    try {
      const next = await client.select(path)
      if (!active()) return
      remember(next)
    } catch (e) { error = e.message }
    finally { content.inert = false }
    if (!active() || !open()) return
    if (id!==ticket) return load()
    if (data) render('overview')
    else failed()
    if (error) message(error,true)
    content.querySelector('.repo-toggle')?.focus()
  }
  function showGraph() {
    close(); trigger.focus()
    graph = openEnhancedGitGraph(root,client.request,{el,button,icon},data.root)
  }
  function render(view,prepared) {
    const previous = mode
    if (previous==='overview' && view!=='overview' && reading && active(reading.id)) {
      deferred = reading
      updated = -Infinity
    }
    if (view==='overview' && deferred) {
      const {next} = deferred
      deferred = null
      if (next) remember(next)
      else return load('overview',true)
    }
    if (previous==='confirm') client.discard()
    mode = view; message(); content.replaceChildren(); pop.scrollTop = 0
    if (view==='confirm') views.confirm(prepared,previous)
    else {
      ticket++
      pop.classList.toggle('wide',['commit','changes','diff'].includes(view))
      views[view](data,repositories)
    }
    position()
  }
  function failed() {
    mode = 'overview'
    content.replaceChildren()
    const row = el(content,'div',null,'bar')
    el(row,'strong',waiting?'连接公共增强核心':'Git','grow')
    controls(row,true)
    if (client.project) repositories()
    button(content,waiting?'重新连接':'重试','refresh',()=>load(),'primary')
  }
  function remember(next) {
    waiting = false; data = next; summary = null; updated = performance.now()
    badge(next)
  }
  function warm() {
    if (!available() || open() || graph?.open || document.hidden || !client.project?.discover ||
        !client.project.selected || fresh() || (reading && active(reading.id))) return
    void load('warm',false)
  }
  function pendingOverview() {
    content.replaceChildren(); message(); pop.classList.remove('wide')
    const name = reading?.verified && client.project?.selected
    const row = el(content,'div',null,'bar')
    el(row,'strong',summary && name ? `${repoName(name)} · ${branchLabel(summary) || '暂无提交'} · ${summary.count} 个改动` : name ? repoName(name) : 'Git','grow cut')
    button(row,'关闭','close',close,'icon')
    clearTimeout(progressTimer)
    progressTimer = setTimeout(()=>{
      if (reading && active(reading.id) && open() && !data) message('正在读取仓库…')
    },160)
  }
  function showOverview() {
    mode = 'overview'
    if (reading && active(reading.id) && (!client.project || client.project.discover)) {
      reading.view = 'overview'
      reading.full = true
      if (data && reading.verified) paintOverview()
      else pendingOverview()
      return
    }
    void load('overview',false)
  }
  function paintOverview() {
    const scroll = pop.scrollTop
    const expanded = content.querySelector('.repo-toggle[aria-expanded=true]')
    const gear = content.querySelector('[aria-controls=git-file-settings][aria-expanded=true]')
    const focus = root.activeElement
    const label = focus?.getAttribute('aria-label')
    content.replaceChildren(); message(); pop.classList.remove('wide')
    views.overview(data,repositories)
    if (expanded) content.querySelector('.repo-toggle')?.click()
    if (gear) content.querySelector('[aria-controls=git-file-settings]')?.click()
    if (label) content.querySelector(`[aria-label="${CSS.escape(label)}"]`)?.focus({preventScroll:true})
    pop.scrollTop = scroll; position()
  }
  async function load(view='overview',rediscover=true) {
    clearTimeout(warmTimer)
    deferred = null
    const background = view==='summary' || view==='warm'
    const job = reading = {id:++ticket,view:background?null:view,full:view!=='summary'||readOnly,scan:rediscover}
    const current = ()=>active(job.id)
    if (!background) {
      const keep = data && mode===view && rediscover && !feedback && client.project?.discover && view==='overview' && content.querySelector('.section, .repos, .file')
      mode = view
      if (!keep) {
        content.replaceChildren()
        if (!client.project?.discover) invalidate()
        pendingOverview()
      }
    }
    try {
      const previous = client.project
      await client.prepare(rediscover,()=>{
        job.verified = true
        if (job.view!=='overview' || !data || (rediscover && !background)) return
        paintOverview()
        if (performance.now()-updated>30000) message('上次概览，正在更新…')
      })
      if (!current()) return
      job.verified = true
      if (job.view==='overview' && !rediscover && fresh() && previous===client.project && !feedback) return
      if (!job.full) {
        const next = await client.request('summary')
        if (!current()) return
        const changed = data && (next.branch!==data.branch || next.oid!==data.oid || next.count!==data.files.length)
        if (changed) {
          updated = -Infinity
          if (job.view) message('上次概览，正在更新…')
        }
        summary = next; badge(next)
        if (!job.full) {
          if ((!data || changed) && client.project.discover) warmTimer = setTimeout(warm,180)
          return
        }
      }
      if (job.view && !data) pendingOverview()
      const next = await client.request('overview')
      if (!current()) {
        if (active() && deferred===job && next.root===client.project?.selected) job.next = next
        return
      }
      if (next.root!==client.project.selected) throw Error('仓库目录已变化，请刷新。')
      const unchanged = data && previous===client.project && next.revision===data.revision
      remember(next)
      if (!job.view || !open()) return
      if (job.view==='overview' && !rediscover && unchanged) message()
      else if (job.view==='overview' && content.querySelector('.section, .repos') && !feedback) paintOverview()
      else render(job.view)
      if (feedback) { message(feedback.notice,feedback.warning); feedback = null }
    } catch (e) {
      if (!current()) {
        if (!active() || deferred!==job || !e.offline || e.unreachable) return
        ticket++
      }
      if (e.offline) client.retry()
      if (e.unreachable && data && data.root===client.project?.selected && client.project.discover && (!job.view || job.view==='overview')) {
        waiting = true; updated = -Infinity; trigger.title = e.message
        if (job.view && open()) message('连接中断，显示上次概览。'+e.message,true)
        return
      }
      invalidate(); badge(null); trigger.title = e.message
      if (!job.view || !open()) return
      waiting = !!e.offline
      failed(); message(e.message,true)
    } finally {
      if (reading===job) {
        reading = null; clearTimeout(progressTimer)
        if (job.rescan && available() && !document.hidden) void load(open()?mode:'summary',true)
      }
    }
  }
  async function write(action,values={}) {
    if (!available()) return
    if (waiting) return message('连接中断，请返回仓库概览并刷新后重试。',true)
    deferred = null
    const id = ++ticket
    updated = -Infinity
    pinned = content.inert = true; message('正在处理…')
    try {
      const result = await client.request(action,{...values,revision:data.revision})
      if (!active()) return
      if (result.confirm) {
        content.inert = false
        if (open() && active(id)) render('confirm',result)
        else client.discard()
        return
      }
      if (result.cancelled) return message()
      if (result.committed) { draft.message = ''; draft.includeAll = false }
      if (action==='create'||action==='switch') {draft.query = ''; draft.createName = ''; draft.includeAll = false}
      feedback = result
    } catch (e) {
      if (active(id) || (active() && action==='confirm')) feedback = {notice:e.message,warning:true}
    } finally {
      content.inert = false
      if (action==='confirm') invalidate()
      if (active() && open() && id!==ticket) await load()
      else if (active() && feedback) {
        if (open()) await load(feedback.warning && !feedback.committed && mode!=='confirm'?mode:'overview')
        else refresh()
      }
    }
  }
  return ()=>{
    invalidate(); clearTimeout(progressTimer); client.discard(); settings.resolve(null)
    events.abort(); clearInterval(interval); close(); graph?.close(); observer.disconnect(); ticket++
  }
}

function selectedGitWorkspace(work,sessions,hosts) {
  const hidden = new Set(work.hiddenWorkspaceIds)
  const desktopVisible = item=>item.visibility===undefined || item.visibility.includes('desktop')
  const available = item=>!hidden.has(item.id) && desktopVisible(item) && !hosts?.unavailable?.(item.hostId)
  const preferredId = work.activeWorkspaceId===undefined?work.storedActiveWorkspaceId:work.activeWorkspaceId
  const preferred = work.workspaces.find(item=>item.id===preferredId)
  if (preferred && preferred.kind!=='implicit' && available(preferred)) return preferred
  const registered = new Map(), inferred = new Map(), counts = new Map()
  for (const item of work.workspaces) if (!registered.has(item.id)) registered.set(item.id,item)
  for (const session of sessions.sessions) {
    if (!session.cwd || !desktopVisible(session)) continue
    const id = work.workspaceIdForSession?.(session) ?? session.workspaceId ?? session.cwd
    counts.set(id,(counts.get(id) ?? 0)+1)
    if (!registered.has(id) && !inferred.has(id)) inferred.set(id,{id,root:session.cwd,hostId:session.hostId,kind:'implicit',sessionCount:0})
  }
  const candidates = [...registered.values(),...[...inferred.values()].sort((a,b)=>a.root.localeCompare(b.root))].filter(item=>{
    const count = counts.get(item.id) ?? 0
    const hasSession = work.sessionsHasMoreByWorkspace?.[item.id]===false?count>0:Math.max(item.sessionCount ?? 0,count)>0
    return available(item) && (item.kind!=='implicit' || hasSession)
  })
  let selected = candidates.find(item=>item.id===preferredId)
  if (!selected && work.activeWorkspaceId===undefined) {
    const order = new Map(work.workspaceOrder?.map((id,index)=>[id,index]))
    const recency = item=>{
      const opened = Date.parse(item.lastOpenedAt)
      return Math.max(work.workspaceRecencyFloor?.[item.id] ?? -Infinity,Number.isNaN(opened)?-Infinity:opened)
    }
    candidates.sort(work.workspaceSortMode==='recent'?(a,b)=>recency(b)-recency(a):(a,b)=>(order.get(a.id) ?? -1)-(order.get(b.id) ?? -1))
    selected = candidates[0]
  }
  return registered.get(selected?.id)
}

function gitWorkspaceContext() {
  const {pinia,work} = desktop()
  const sessions = pinia?._s.get('kimi.sessions'), hosts = pinia?._s.get('kimi.hosts')
  const workspace = work?.workspaces && sessions && !sessions.activeSessionId && selectedGitWorkspace(work,sessions,hosts)
  const wid = workspace?.id, cwd = workspace?.root
  const allowed = typeof cwd==='string' && /^[a-z]:[\\/]/i.test(cwd) &&
    !isRemote(workspace) && trustedWorkspace(work,wid,true) && !location.pathname.startsWith('/devices/')
  return {work,sessions,hosts,workspace:allowed?{wid,cwd,roots:[cwd,...workspace.additionalDirs ?? []]}:null}
}

let gitSettingsPromise
async function importGitSettings(source) {
  const url = URL.createObjectURL(new Blob([source],{type:'text/javascript'}))
  try { return await import(url) } catch (error) {
    try { return await import('data:text/javascript;charset=utf-8,'+encodeURIComponent(source)) } catch { throw error }
  } finally { URL.revokeObjectURL(url) }
}
function mountGitSettings(ctx) {
  const title = 'Git 设置'
  const hint = '无法打开 Git 设置，请更新 KimiCode+ 或重新授权侧栏入口和右侧面板。'
  if ([ctx.rightPanel?.mount,ctx.entry?.add,ctx.assets?.readText].some(fn=>typeof fn!=='function')) { console.warn('[Git]',hint); return }
  let entry, view, release, disposed = false
  const dispose = ()=>{
    if (disposed) return
    disposed = true
    try { release?.() } finally { try { entry?.dispose() } finally { view?.dispose() } }
  }
  try {
    view = ctx.rightPanel.mount({title,width:420,render(target) {
      release?.()
      const doc = target.ownerDocument, scroll = doc.createElement('div')
      scroll.style.cssText = 'box-sizing:border-box;height:100%;overflow:auto;padding:16px'
      target.append(scroll)
      let cycle, generation = 0, released = false
      function clear() {
        generation++
        const previous = cycle
        cycle = null
        if (!previous) return
        previous.controller.abort()
        try { previous.off?.() } finally { previous.mount.remove() }
      }
      function sync() {
        if (target.hidden) { clear(); return }
        if (cycle || disposed) return
        const mount = doc.createElement('div'), controller = new AbortController(), id = ++generation
        cycle = {mount,controller}
        scroll.append(mount)
        const current = ()=>id===generation && !target.hidden
        void (async()=>{
          try {
            const settings = await (gitSettingsPromise ??= Promise.resolve().then(()=>ctx.assets.readText('assets/settings.mjs'))
              .then(importGitSettings).catch(error=>{gitSettingsPromise=null;throw error}))
            if (!current()) return
            const off = await settings.renderSettings(ctx,mount,controller.signal)
            if (current()) cycle.off = off
            else off?.()
          } catch {
            if (!current()) return
            const retry = doc.createElement('button')
            retry.type = 'button'; retry.textContent = '重新加载'
            retry.addEventListener('click',()=>{clear();sync()},{once:true,signal:controller.signal})
            mount.replaceChildren('无法加载 Git 设置。',retry)
          }
        })()
      }
      const observer = new MutationObserver(records=>{
        if (records.some(record=>record.oldValue===null)) clear()
        sync()
      })
      observer.observe(target,{attributeFilter:['hidden'],attributeOldValue:true})
      sync()
      return release = ()=>{
        if (released) return
        released = true
        observer.disconnect()
        try { clear() } finally { scroll.remove() }
      }
    }})
    entry = ctx.entry.add({id:'settings',title,icon:'M4 7h16M4 12h16M4 17h16M8 5v4m8 1v4m-6 1v4',open:()=>view.open()})
    return dispose
  } catch { dispose(); console.warn('[Git]',hint) }
}

export function activate(ctx) {
  const fileCache = gitFileCache()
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
    let current, cleanup, subscriptions = [], disposed = false
    function context() {
      const sid = ctx.activeSessionId() || ''
      if (sid) return {sid,key:sid}
      const {work,sessions,hosts,workspace} = gitWorkspaceContext()
      return {sid,work,sessions,hosts,workspace,key:JSON.stringify(workspace)}
    }
    const same = ({key,work,sessions,hosts},next)=>key===next?.key && work===next.work && sessions===next.sessions && hosts===next.hosts
    function clear() {
      current = null
      for (const off of subscriptions.splice(0)) off()
      cleanup?.(); cleanup = null
      slot.replaceChildren()
    }
    function sync() {
      if (!disposed && !same(context(),current)) void mount()
    }
    async function mount() {
      if (disposed) return
      clear()
      const scope = current = {...context(),prefs:{enabled:true,hover:true,count:true,interval:30},credential,fileCache}
      if (!scope.sid) for (const store of [scope.work,scope.sessions,scope.hosts]) {
        if (store?.$subscribe) subscriptions.push(store.$subscribe(sync,{detached:true,flush:'sync'}))
      }
      scope.sessionActive = ()=>scope===current && same(scope,context())
      const host = slot.ownerDocument.createElement('span')
      host.dataset.ekdpOwned = ''
      host.lang = 'zh-CN'
      slot.append(host)
      try { Object.assign(scope.prefs,await ctx.storage.get('preferences')) }
      catch {scope.error='无法读取插件设置，请检查存储权限。'}
      if (scope.sessionActive()) {
        if (!scope.prefs.enabled) fileCache.stop()
        cleanup = createChatGit(host,ctx,scope)
      }
    }
    const poll = setInterval(sync,750)
    window.addEventListener('kimipp-git-settings',mount)
    window.addEventListener('popstate',sync)
    void mount()
    return ()=>{
      disposed = true; clearInterval(poll)
      window.removeEventListener('kimipp-git-settings',mount)
      window.removeEventListener('popstate',sync)
      clear(); alignOff()
    }
  })
  const releaseSettings = mountGitSettings(ctx)
  ctx.onDispose(()=>{
    if (stopped) return
    stopped = true
    try { releaseSettings?.() } finally { try { handle.dispose() } finally { fileCache.stop() } }
  })
}
