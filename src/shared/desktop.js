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
