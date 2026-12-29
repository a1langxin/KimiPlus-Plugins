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
