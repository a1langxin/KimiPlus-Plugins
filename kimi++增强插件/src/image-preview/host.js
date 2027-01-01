const readLimit = 10 * 1024 * 1024
function scope(ctx) {
  const id = ctx.activeSessionId()
  const {pinia,wid,session,trusted,work} = desktop(id)
  const cwd = id && trusted && session ? session.cwd : ''
  const sessions = pinia?._s?.get('kimi.sessions')
  const sid=sessions?.activeSessionId, list=sessions?.sessions, active=work?.activeWorkspaceId
  const local=work?.isLocalWorkspace, trust=work?.trustByWorkspaceId?.[wid], dir=session?.cwd, remote=isRemote(session)
  const changed = ()=>sid!==sessions?.activeSessionId || list!==sessions?.sessions || active!==work?.activeWorkspaceId ||
    local!==work?.isLocalWorkspace || trust!==work?.trustByWorkspaceId?.[wid] || dir!==session?.cwd || remote!==isRemote(session)
  return {pinia,id,cwd,key:JSON.stringify([id,wid,cwd]),changed}
}

function imageMime(path, data) {
  if (typeof data !== 'string' || data.length < 16) return
  const ext = path.split('.').pop().toLowerCase().replace(/^jpg$/,'jpeg')
  if (ext==='webp' && /^[A-Za-z0-9+/]{16}/.test(data) && /^RIFF[\s\S]{4}WEBP$/.test(atob(data.slice(0,16)))) return 'image/webp'
  if (ext==='avif' && /^AAAA..Z0eXBhdml[mf]/.test(data)) return 'image/avif'
  if (ext!=='webp' && signatures.some(([prefix,type])=>type===ext && data.startsWith(prefix))) return 'image/'+ext
}

function normalizeMarkdownReads(api,ctx) {
  const client = api.deviceApi?.()
  if (!client || typeof client.readFile!=='function') return
  const original = client.readFile, descriptor = Object.getOwnPropertyDescriptor(client,'readFile')
  let active = true
  async function readFile(id,opts,...rest) {
    const result = await original.call(this,id,opts,...rest)
    if (!active || opts?.allowExternalSymlinks!==true || opts.length!==readLimit || opts.offset ||
        !result?.isBinary || result.encoding!=='base64' || result.truncated || result.mime!=='application/octet-stream') return result
    const current = scope(ctx)
    if (!current.cwd || current.id!==id || typeof opts.path!=='string') return result
    const path = localPath(opts.path,current.cwd)
    const mime = path && imageMime(path,result.content)
    return mime ? {...result,mime} : result
  }
  Object.defineProperty(client,'readFile',{value:readFile,configurable:true,writable:true,enumerable:descriptor?.enumerable})
  return ()=>{
    active=false
    if (client.readFile!==readFile) return
    if (descriptor) Object.defineProperty(client,'readFile',descriptor)
    else delete client.readFile
  }
}

function conversationReader(exports,api) {
  const functions = exports.filter(fn=>typeof fn==='function' && !fn.length)
  const find = (...tokens)=>functions.filter(fn=>{
    const body = Function.prototype.toString.call(fn)
    return tokens.every(token=>body.includes(token))
  })
  const access = find('mainConversationOf','mainTurnsOf','activeMainConversation')
  const factories = find('turn_id','reasoning','sessionId','.forget')
  if (access.length!==1 || factories.length!==1) return
  const {activeMainConversation} = access[0]()
  if (typeof activeMainConversation!=='function') return
  const getFileUrl = file=>api.getFileUrl(file)
  const getSessionMediaUrl = (id,file)=>api.getSessionMediaUrl(id,file)
  return state=>{
    const entry = activeMainConversation()
    if (!entry || entry.sessionId!==state.id || !Array.isArray(entry.view?.turns)) return
    const raw = entry.view.turns, version = entry.version?.value
    if (version===undefined || raw!==state.raw || version!==state.version) {
      state.project ??= factories[0]()
      const rows = state.project(raw,{sessionId:state.id,getFileUrl,getSessionMediaUrl})
      state.rows = new Map(rows.map(row=>[String(row.id),row]))
      state.raw = raw; state.version = version
    }
    return state.rows
  }
}

async function imageHost(pinia) {
  if (!pinia) throw Error('桌面端尚未就绪')
  for (const link of document.head.querySelectorAll('link[rel="modulepreload"][href]')) {
    const url = new URL(link.href)
    if (url.origin!==location.origin || !/^\/assets\/[\w.$-]+\.m?js$/.test(url.pathname)) continue
    try {
      const exports = Object.values(await import(url.href))
      if (!exports.includes(pinia)) continue
      const getters = exports.filter(clientGetter)
      if (getters.length!==1) break
      const api = getters[0]()
      if (typeof api?.readFile!=='function') break
      const rows = conversationReader(exports,api)
      if (rows) return {api,rows}
      break
    } catch (e) { console.warn('[聊天图片内联预览] 会话接口加载失败',e.message) }
  }
  return desktopClient(pinia,'images')
}

function imageRows(state) {
  const {host} = state
  if (host?.rows) {
    try { return host.rows(state) }
    catch (e) {
      console.warn('[聊天图片内联预览] 无法读取当前消息，改用页面图片引用',e.message)
      host.rows = undefined
    }
  }
  const rows = host?.client?.turns?.value
  if (rows) return new Map(rows.filter(row=>row.sessionId===state.id).map(row=>[String(row.id),row]))
}

async function resolve(item,state) {
  if (item.url) return item.url
  const {api} = state.host || {}
  if (!api) throw Error('当前客户端接口不可用')
  if (item.file) {
    const url = api.getSessionMediaUrl(state.id,item.file)
    if (!url) throw Error('找不到会话图片')
    return url
  }
  if (!state.cwd) throw Error('仅预览受信任的本机项目')
  const result = await api.readFile(state.id,{path:item.path,length:readLimit,allowExternalSymlinks:false})
  if (result.truncated) throw Error('图片超过 10 MiB')
  const ext = item.path.split('.').pop().toLowerCase().replace(/^jpg$/,'jpeg').replace(/^svg$/,'svg+xml')
  if (result.encoding === 'base64') return `data:image/${ext};base64,${result.content}`
  if (ext === 'svg+xml' && typeof result.content === 'string') return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(result.content)
  throw Error('图片格式不可用')
}

function acquire(item,state) {
  const key = item.key || item.url
  let entry = state.images.get(key)
  if (!entry) {
    entry = {refs:0}
    state.images.set(key,entry)
    const retire = ()=>{ if (state.images.get(key)===entry) state.images.delete(key) }
    entry.url = resolve(item,state).then(url=>{
      if (!entry.refs || url.length<65536 || !Uint8Array.fromBase64) return url
      const header = url.match(inlineImage)?.[0]
      if (!header) return url
      const bytes = Uint8Array.fromBase64(url.slice(header.length))
      entry.blob = URL.createObjectURL(new Blob([bytes],{type:header.slice(5,-8)}))
      return entry.blob
    }).finally(retire)
  }
  entry.refs++
  return {url:entry.url,release(){
    if (--entry.refs) return
    if (state.images.get(key)===entry) state.images.delete(key)
    if (entry.blob) URL.revokeObjectURL(entry.blob)
  }}
}
