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
