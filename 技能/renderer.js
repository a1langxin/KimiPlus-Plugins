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
  const entry = ctx.entry.add({id:'open',title,icon,open:() => panel.open()})
  ctx.onDispose(() => { entry.dispose(); panel.dispose() })
}
function skillMeta(text) {
  const normalized=text.replace(/\r\n?/g,'\n')
  const match = normalized.match(/^---\s*\n([\s\S]*?)\n---(?:\n|$)/)
  if (!match) throw Error('每个技能必须以 YAML frontmatter 开头，并包含 --- 分隔线。')
  const name = match[1].match(/^name:\s*["']?([a-z0-9]+(?:-[a-z0-9]+)*)["']?\s*$/m)?.[1]
  const description = match[1].match(/^description:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim()
  if (!name || name.length>64 || !description || description.length>1024) throw Error('SKILL.md 需要有效的 name 与 description frontmatter。')
  return {name,description}
}
function plainTitle(name) { return name.replaceAll('-',' ') }
function files(ctx,target,back) {
  const {head,main,say,alive,dispose}=view(ctx,target,'离线文件')
  button(head,'返回本机',back)
  let rows=[],busy=false,query='',editing=false
  const list=node(main,'section')
  const search=field(node(main,'search'),'搜索技能','q','search')
  search.oninput=()=>{query=search.value.trim().toLowerCase();render()}
  const picker=node(head,'input');picker.type='file';picker.accept='.md,.markdown,text/markdown';picker.multiple=true;picker.webkitdirectory=true;picker.hidden=true
  picker.onchange=()=>{void importFiles(Array.from(picker.files||[]));picker.value=''}
  button(head,'导入技能目录',()=>picker.click(),'primary')
  async function importFiles(files){
    const candidates=files.filter(file=>{const relative=(file.webkitRelativePath||file.name).replace(/\\/g,'/');return(relative.endsWith('/SKILL.md')||/^SKILL\.md$/i.test(file.name))&&file.size<=1024*1024}).slice(0,300)
    const imported=await Promise.all(candidates.map(async file=>{
      try{const text=await file.text(),meta=skillMeta(text),relative=file.webkitRelativePath||file.name;return{folder:relative.replace(/\\/g,'/').replace(/\/SKILL\.md$/i,''),text,...meta,source:file.name}}
      catch{return null}
    }))
    if(!alive())return
    const valid=imported.filter(Boolean)
    rows.push(...valid)
    rows.sort((a,b)=>a.name.localeCompare(b.name));if(!editing)render()
    say(valid.length?`已导入 ${valid.length} 个有效技能${valid.length<files.length?'，其余文件格式无效或不符合导入条件':''}。修改后可分别导出 SKILL.md。`:'未发现格式有效的 SKILL.md。请检查 frontmatter、文件大小和技能目录结构。',valid.length===0)
  }
  function render(){
    if(editing)return
    list.replaceChildren()
    const bar=node(list,'div','','row');node(bar,`${rows.length?'b':'span'}`,rows.length?`${rows.length} 个已导入技能`:'尚未导入技能','grow')
    button(bar,'导入目录',()=>picker.click())
    button(bar,'新建技能',()=>edit(null),'primary')
    if(!rows.length){node(list,'p','选择包含一个或多个技能子目录的文件夹；插件仅读取其中的 SKILL.md，不访问目录内其他文件。');node(list,'p','编辑结果会通过浏览器下载为单独的 SKILL.md 文件，请手动放回你的技能目录。');return}
    const matches=rows.filter(x=>(x.name+' '+x.description+' '+x.folder).toLowerCase().includes(query))
    if(!matches.length)node(list,'p',query?'没有匹配的 SKILL.md。':'没有有效技能。')
    for(const item of matches){
      const article=node(list,'article'),row=node(article,'div','','row')
      node(row,'b',plainTitle(item.name),'grow');button(row,'编辑',()=>edit(item));button(row,'导出',()=>download(item.name,item.text))
      node(article,'small',item.description);node(article,'code',item.folder+'/SKILL.md','tag')
    }
  }
  function edit(item){
    editing=true
    list.replaceChildren();node(list,'h3',item?'编辑技能':'新建技能')
    const article=node(list,'form');article.setAttribute('aria-label',item?'编辑技能':'新建技能')
    const title=field(article,'名称（小写英文、数字与短横线）','name','text',item?.name||'');title.required=true;title.readOnly=!!item;title.maxLength=64;title.pattern='[a-z0-9]+(-[a-z0-9]+)*'
    const description=field(article,'简短说明','description','text',item?.description||'');description.required=true;description.maxLength=1024
    const content=field(article,'SKILL.md 全文','content','textarea',item?.text||'');content.rows=16;content.required=true;content.maxLength=1000000
    node(article,'p','保存会下载 SKILL.md 文件；请将它放回你的技能目录。Kimi Code 会按自身技能发现规则加载，插件不能清除已打开会话的技能缓存。')
    const actions=node(article,'footer');button(actions,'取消',()=>{editing=false;render()});node(actions,'button','生成 SKILL.md','primary').type='submit'
    article.onsubmit=event=>{event.preventDefault();save(item,title.value.trim(),description.value.trim(),content.value)};title.focus()
  }
  function save(item,name,description,text){
    if(busy)return
    let meta
    try{meta=skillMeta(text)}catch{say('SKILL.md 格式无效，请检查 frontmatter。',true);return}
    if(meta.name!==name||meta.description!==description)return say('表单名称和说明必须与 SKILL.md 的 frontmatter 一致。',true)
    if(!item&&rows.some(x=>x.name===name))return say('已导入同名技能。',true)
    download(name,text)
    const updated={folder:item?.folder||name,text,...meta,source:name+'.md'}
    if(item)rows=rows.map(row=>row===item?updated:row);else rows.push(updated)
    editing=false;render();say('已生成文件下载，请核对浏览器下载结果。')
  }
  function download(name,text){
    const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='SKILL.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)
  }
  render()
  return ()=>{rows=[];dispose()}
}
const offline='请依次双击「公共增强核心」里的「停用公共核心.vbs」和「启用公共核心.vbs」，再刷新。'
function bridge(ctx,signal) {
  const name='skills-local'
  let pending
  async function send(action,params={}) {
    signal.throwIfAborted()
    let response,data
    try {
      response=await ctx.net.fetch('http://127.0.0.1:48177/v1/skills',{method:'POST',credential:name,headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...params})},{signal})
      data=JSON.parse(response.body)
    } catch { throw Error(offline) }
    if (response.status===401) throw Error(offline)
    if (response.status!==200 || data.error) throw Error(data.error||offline)
    return data.value
  }
  async function initialize() {
    const entry=async()=> (await ctx.core.request('credentials.list',{})).items.find(x=>x.name===name)
    const current=await entry()
    if (!current?.usable) {
      if (current?.stored) throw Error('请先解锁 KimiCode+ 凭据库。')
      const value=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
      signal.throwIfAborted()
      await ctx.core.request('credentials.save',{name,value})
      if (!(await entry())?.usable) throw Error('请检查技能管理的凭据权限。')
    }
    if (!/^1\.(?:[4-9]|\d{2,})\./.test(await send('initialize'))) throw Error('技能开关需要新版公共增强核心。'+offline)
  }
  return async(action,params)=>{
    pending??=initialize().finally(()=>{pending=null})
    await pending
    if (action) return send(action,params)
  }
}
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
  const models=store('kimi.models',s=>'skillsByWorkspace' in s || 'skillsBySession' in s)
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
  return {pinia,models,work,wid,sid,session,trusted,scope:JSON.stringify([wid,sid,trusted])}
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
async function desktopClient(pinia=desktop().pinia,kind='plugins') {
  if (!pinia) throw Error('桌面端尚未就绪')
  const matches=kind==='images' ? api=>typeof api?.readFile==='function' :
    kind==='files' ? api=>typeof api?.listDirectory==='function' && typeof api.listWorkspaceDirectory==='function' && typeof api.suggestFilesAtRoots==='function' :
    api=>typeof api?.listPlugins==='function' && typeof api.getPluginInfo==='function'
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
function isMask(skill) {
  return skill.source==='user' && skill.description==='Kimi++ · 已停用' && /[\\/]\.kimipp-off-[a-f0-9]{64}[\\/]SKILL\.md$/i.test(skill.path)
}
function watchCatalog(signal) {
  let current,unsubscribe,filtering=false
  function attach() {
    const {models}=desktop()
    if (current===models && unsubscribe) return
    unsubscribe?.();unsubscribe=null;current=models
    if (!models?.$subscribe || !models.setSkillsForSession || !models.setSkillsForWorkspace) return
    let workspaceCache,sessionCache
    const checked=new WeakSet()
    function filter() {
      if (filtering || signal.aborted || (workspaceCache===models.skillsByWorkspace && sessionCache===models.skillsBySession)) return
      filtering=true
      try {
        for (const [source,set] of [[models.skillsByWorkspace,models.setSkillsForWorkspace],[models.skillsBySession,models.setSkillsForSession]]) {
          for (const [id,items] of Object.entries(source||{})) {
            if (!Array.isArray(items) || checked.has(items)) continue
            if (items.some(isMask)) set(id,items.filter(x=>!isMask(x)))
            else checked.add(items)
          }
        }
        workspaceCache=models.skillsByWorkspace;sessionCache=models.skillsBySession
      } finally { filtering=false }
    }
    unsubscribe=models.$subscribe(filter,{detached:true,flush:'sync'})
    filter()
  }
  attach()
  const timer=setInterval(attach,1500)
  signal.addEventListener('abort',()=>{clearInterval(timer);unsubscribe?.()},{once:true})
  return ()=>{attach();return !!unsubscribe}
}
async function projectSkills(refresh,warnings) {
  const {models,work,wid,sid,trusted,scope}=desktop()
  if (!work || !models) {
    warnings.push('未识别到桌面端技能列表，请刷新或更新技能管理。')
    return []
  }
  if (!trusted) {
    warnings.push('打开已信任的本机项目后，点刷新查看内置和项目技能。')
    return []
  }
  let live
  if (models.loadSkillsForWorkspace) {
    try {
      if (refresh) {
        for (const id of Object.keys(models.skillsByWorkspace||{})) {
          if (id===wid || trustedWorkspace(work,id)) models.invalidateSkillsForWorkspace?.(id)
        }
      }
      if (await models.loadSkillsForWorkspace(wid)!==false) live=models.skillsByWorkspace?.[wid]
      if (!Array.isArray(live)) throw Error()
    } catch { warnings.push('项目技能刷新失败。') }
  }
  if (scope!==desktop().scope) return []
  if (sid && (refresh || !live) && models.loadSkillsForSession) {
    try {
      if (await models.loadSkillsForSession(sid)===false) throw Error()
    } catch { warnings.push('当前会话的 / 技能列表刷新失败。') }
  }
  if (Array.isArray(live)) return live
  const session=sid && models.skillsBySession?.[sid]
  if (Array.isArray(session)) {
    warnings.push('正在显示当前会话的技能列表。')
    return session
  }
  const cached=models.skillsByWorkspace?.[wid]
  if (Array.isArray(cached)) {
    warnings.push('正在显示项目已加载的技能。')
    return cached
  }
  warnings.push('无法同步内置和项目技能，请刷新或更新技能管理。')
  return []
}
async function catalog(refresh=false) {
  const warnings=[], rows=[]
  const live=await projectSkills(refresh,warnings)
  const known=new Set()
  try {
    const {api}=await desktopClient(), plugins=await api.listPlugins()
    await Promise.all(plugins.filter(p=>p.skillCount!==0).map(async p=>{
      try {
        const {skills}=await api.getPluginInfo(p.id,'zh-CN')
        for (const skill of skills) {
          const name=skill.name.startsWith(p.id+':')?skill.name:p.id+':'+skill.name
          const loaded=live.find(x=>x.name===name)
          known.add(name)
          rows.push({kind:'插件',name,description:skill.description||loaded?.description,alias:skill.displayName,path:loaded?.path,
            group:'插件 · '+(p.displayName||p.id),plugin:p,enabled:p.enabled,
            canManage:typeof api.setPluginEnabled==='function' && typeof p.enabled==='boolean'})
        }
      } catch { warnings.push('无法读取插件 '+p.id) }
    }))
  } catch {
    warnings.push(live.length ? '插件管理接口不可用，暂时只列出已加载的插件技能。请刷新或更新技能管理。' : '插件管理接口不可用，请刷新或更新技能管理。')
  }
  for (const skill of live) {
    if (skill.source==='user' || known.has(skill.name)) continue
    const kind=skill.source==='builtin'?'Kimi 内置':skill.source==='project'?'当前项目':skill.name.includes(':')?'插件':'其他来源'
    rows.push({...skill,kind,group:kind==='插件'?'插件 · '+skill.name.split(':')[0]:kind,enabled:true})
  }
  return {rows,warnings,live}
}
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
