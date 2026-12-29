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

