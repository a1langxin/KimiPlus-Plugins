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
