const fileMetadata = /^(?:\.git|\.hg|\.svn|\.bzr|\.jj|_darcs|CVS)$/i
const folderEntry = entry=>entry.kind==='directory' || entry.isDirectory===true
const checkPath = entry=>entry.path+(folderEntry(entry)?'/':'')
function fileEntry(entry) {
  return entry.kind!=='symlink' && typeof entry.path==='string' && entry.path.split('/').every(part=>
    part && part!=='.' && part!=='..' && !/[\\:\0]/.test(part) && !fileMetadata.test(part))
}
function fileDesktop(sid,project) {
  const {pinia,session,work,wid,trusted,sid:current} = desktop(sid)
  if (!trusted || sid!==current) throw Error('请先打开并信任当前本机项目。')
  const store = pinia._s.get('kimi.files')
  if (!store?.fileTreeBySession || !store.$onAction || !store.resolveFileTreeRoot || !work.sessionPanelRoots) {
    throw Error('未识别到文件树，请打开「文件」页后重试。')
  }
  const {root:cwd,roots} = work.sessionPanelRoots(session)
  const root = roots.length>1?store.resolveFileTreeRoot(wid,roots,cwd):cwd
  const normal = value=>value.replaceAll('\\','/').replace(/\/$/,'').toLowerCase()
  if (!root || !project.dirs.some(dir=>normal(dir)===normal(root))) throw Error('文件根目录已变化，请刷新 Git。')
  return {pinia,work,store,root,base:root===cwd?'.':root}
}

async function attachGitFiles(sid,project,client,active,report) {
  const bus = globalThis[Symbol.for('ekdp.dom-observer.v1')]
  const {pinia,work,store} = fileDesktop(sid,project)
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
  async function sync() {
    if (stopped || !active()) return
    let target
    try {target = fileDesktop(sid,project)} catch (e) {reset(); throw e}
    const pane = document.querySelector('.file-tree-sidebar')
    if (current?.root!==target.root || current.pane!==pane || current.base!==target.base) {
      reset()
      if (pane && !pane.querySelector('.fts-head input')) throw Error('未识别到文件搜索框，请更新 Git 插件。')
      const view = current = fileTreeView({...target,api,pane,sid,client,report,live:()=>{
        if (stopped || !active() || current!==view) return false
        try {return fileDesktop(sid,project).root===target.root} catch {return false}
      }})
      try {
        await view.start()
        if (current===view) view.search(caches)
      } catch (e) {
        if (current!==view) return
        reset(); throw e
      }
    } else await current.refresh()
  }
  function schedule() {
    if (frame || stopped) return
    frame = requestAnimationFrame(()=>{
      frame = null
      sync().catch(e=>report(e.message))
    })
  }
  const offWork = work.$subscribe?.(schedule,{detached:true})
  const offStore = store.$onAction(({name,after})=>{
    if (/^(commitFileTreeChildren|endFileTreeLoad|setFileTreeExpanded|selectFileTreeRoot|clearSessionFileTree|pruneFileTreeForRefresh)$/.test(name)) after(schedule)
  },true)
  const offPage = bus.observe({target:document.querySelector('#app'),childList:true,subtree:true},records=>{
    if (current?.pane && !current.pane.isConnected || records.some(record=>
      current?.pane?.contains(record.target) || [...record.addedNodes].some(node=>node.matches?.('.file-tree-sidebar') || node.querySelector?.('.file-tree-sidebar')))) schedule()
  })
  try {await sync()} catch (e) {stop(); throw e}
  return {stop,search(value){caches = value; current?.search(caches)}}
}

function fileTreeView({api,store,pane,root,base,sid,client,report,live}) {
  const lifetime = new AbortController(), {signal} = lifetime
  const layers = new Map(), marked = new Map()
  const state = ()=>store.fileTreeBySession[sid]
  const storePath = path=>base==='.'?path || '.':path?base+'/'+path:base
  let ready = false, search, notice
  function message(text) {
    if (!live()) return
    report(text)
    if (notice && notice.textContent!==text) {notice.textContent = text; notice.hidden = !text}
  }
  function restore(node,title) {
    node.removeAttribute('data-git-ignored')
    if (node.title==='Git 已忽略') {
      if (title==null) node.removeAttribute('title')
      else node.title = title
    }
    marked.delete(node)
  }
  function mark() {
    const ignored = new Set()
    for (const layer of layers.values()) for (const path of layer.hits || []) ignored.add(path.replace(/\/$/,''))
    for (const [node,title] of marked) if (!node.isConnected || !ignored.has(node.dataset.filePath)) restore(node,title)
    for (const row of pane.querySelectorAll('.tree-row[data-file-path]')) {
      if (!ignored.has(row.dataset.filePath) || marked.has(row)) continue
      marked.set(row,row.getAttribute('title'))
      row.dataset.gitIgnored = ''; row.title = 'Git 已忽略'
    }
  }
  async function load(key,original) {
    const previous = layers.get(key)
    if (previous && (previous.shown===original || previous.original===original)) return
    const layer = {original}
    layers.set(key,layer)
    const fresh = ()=>live() && layers.get(key)===layer && state()?.children[key]===original && !state().loading[key]
    try {
      const result = await api.listDirectory(sid,{path:key,showHidden:true,allowIgnoredGlobs:['**'],allowExternalSymlinks:false})
      if (!fresh()) return
      const items = result.items.filter(fileEntry)
      const visible = new Set(items.map(entry=>entry.path))
      for (const entry of original) if (!visible.has(entry.path) && !fileMetadata.test(entry.name)) items.push(entry)
      const paths = items.filter(fileEntry).map(checkPath)
      const {hits,skipped} = paths.length?await client.ignored(root,paths,signal):{skipped:new Set()}
      if (!fresh()) return
      layer.hits = hits; layer.truncated = result.truncated; layer.skipped = skipped.size
      state().children[key] = skipped.size?items.filter(item=>!skipped.has(checkPath(item)) || original.some(row=>row.path===item.path)):items
      layer.shown = state().children[key]
    } catch (e) {
      if (fresh()) {layer.error = e.message; throw e}
    } finally {
      if (!layer.shown && !layer.error && layers.get(key)===layer) layers.delete(key)
    }
  }
  async function refresh() {
    if (!ready || !pane || !live()) return
    const tree = state()
    if (!tree) return
    for (const [key,layer] of layers) if (!tree.children[key]) layers.delete(key)
    const queue = [base]
    for (let i=0;i<queue.length;i++) {
      const key = queue[i], entries = tree.children[key]
      if (entries && !tree.loading[key]) {
        await load(key,entries)
        if (!live() || state()!==tree) return
        for (const entry of tree.children[key] || []) {
          if (!folderEntry(entry) || !fileEntry(entry)) continue
          const child = storePath(entry.path)
          if (tree.expanded[child] && !queue.includes(child)) queue.push(child)
        }
      }
    }
    mark()
    const visible = queue.map(key=>layers.get(key))
    const notes = [visible.find(layer=>layer?.error)?.error]
    if (visible.some(layer=>layer?.skipped)) notes.push('部分条目无法核对，请刷新文件页。')
    if (visible.some(layer=>layer?.truncated)) notes.push('目录内容较多，仅显示部分条目。')
    message(notes.filter(Boolean).join(' '))
  }
  async function reveal(path,item) {
    const split = path.lastIndexOf('/'), key = storePath(split<0?'':path.slice(0,split))
    const layer = layers.get(key)
    if (!layer?.truncated || !layer.shown || layer.shown.some(row=>row.path===path)) return
    const entry = path===item.path?item:{path,name:path.slice(split+1),kind:'directory'}
    const {hits,skipped} = await client.ignored(root,[checkPath(entry)],signal)
    if (!live() || layers.get(key)!==layer || state()?.children[key]!==layer.shown) return
    if (skipped.size) throw Error('条目已失效，请刷新文件页后重试。')
    if (hits.size) (layer.hits ??= new Set()).add(checkPath(entry))
    state().children[key] = [...layer.shown,entry]
    layer.shown = state().children[key]
  }
  async function start() {
    await client.ignored(root,[],signal)
    if (!live()) return
    if (pane) {
      notice = document.createElement('small'); notice.dataset.ekdpManaged = 'true'; notice.hidden = true
      notice.setAttribute('role','status'); notice.style.cssText = 'padding:4px 10px;overflow-wrap:anywhere'
      pane.querySelector('.fts-head').after(notice)
      search = fileSearch({pane,root,api,client,live,state,storePath,signal,message,reveal,entries:()=>[...layers.values()].flatMap(layer=>layer.shown || [])})
    }
    ready = true
    await refresh()
  }
  function stop() {
    ready = false; lifetime.abort(); search?.stop(); notice?.remove()
    for (const [key,layer] of layers) {
      if (layer.shown && state()?.children[key]===layer.shown) state().children[key] = layer.original
    }
    layers.clear()
    for (const [node,title] of marked) restore(node,title)
  }
  return {root,base,pane,start,refresh,stop,search:value=>search?.configure(value)}
}
