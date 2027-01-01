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
const owned = '[data-kipp-gallery], .kipp-viewer'
const limit = 16 * 1024 * 1024
const suffix = /\.(?:png|jpe?g|webp|gif|bmp|avif|svg)$/i
const inlineImage = /^data:image\/(?:png|jpe?g|webp|gif|bmp|avif|svg\+xml);base64,/i
const signatures = [['iVBORw0KGgo','png'],['/9j/','jpeg'],['UklGR','webp'],['R0lGOD','gif'],['Qk','bmp'],['PHN2Zy','svg+xml']]
function localPath(value,cwd) {
  let path = value.replace(/\\/g,'/').replace(/^file:\/\/\/(?=[a-z]:\/)/i,'').split(/[?#]/,1)[0]
  try { path = decodeURIComponent(path) } catch { return }
  path = path.replace(/\\/g,'/').replace(/^\.\//,'')
  if (/^[A-Za-z]:\//.test(path) || path.startsWith('/')) {
    const root = cwd?.replace(/\\/g,'/').replace(/\/+$/,'') + '/'
    if (!cwd || !path.toLowerCase().startsWith(root.toLowerCase())) return
    path = path.slice(root.length)
  }
  if (!suffix.test(path) || path.length > 2048 || /[:<>"|?*\x00-\x1f]/.test(path) || path.split('/').some(p=>!p || /[. ]$/.test(p))) return
  return path
}
function encoded(raw) {
  if (raw.length > limit*1.5) return
  const header = raw.match(inlineImage)?.[0]
  const format = signatures.find(([prefix])=>raw.startsWith(prefix))?.[1] || (/^AAAA..Z0eXBhdml[mf]/.test(raw) && 'avif')
  if (!header && (!format || raw.length < 32)) return
  const data = raw.slice(header?.length || 0).replace(/\s/g,'')
  if (!data || data.length > Math.ceil(limit/3)*4 || /[^a-z0-9+/=]/i.test(data)) return
  return (header || `data:image/${format};base64,`) + data
}
function source(value, state, media = false) {
  if (typeof value !== 'string') return
  const raw = value.trim().replace(/^<(.+)>$/,'$1')
  if (raw.length < 4) return
  const data = encoded(raw)
  if (data) return {key:data,url:data,label:'内嵌图片'}
  if (raw.length > 4096) return
  if (media && location.origin !== 'null' && raw.startsWith(`blob:${location.origin}/`)) return {key:raw,url:raw,label:'会话图片'}
  if (/^https?:\/\//i.test(raw)) {
    let url
    try { url = new URL(raw) } catch { return }
    if (url.username || url.password || (!media && !suffix.test(url.pathname))) return
    return {key:url.href,url:url.href,remote:url.host,label:url.pathname.split('/').pop() || url.host}
  }
  const path = localPath(raw,state.cwd)
  if (path) return {key:'local:'+path,path,label:path.split('/').pop()}
}
function references(text, push) {
  if (typeof text !== 'string' || text.length > limit*1.5) return
  const raw = text.trim()
  if (inlineImage.test(raw) || (raw.length >= 32 && !/[^a-zA-Z0-9+/=\s]/.test(raw))) { push(raw); return }
  if (raw.length > 65536) return
  if (suffix.test(raw) && !/[\n<>"`]/.test(raw) && !/\s(?:https?:|[a-z]:[\\/])/i.test(raw) && (!/\s/.test(raw) || /^(?:[a-z]:[\\/]|\.?[\\/]|[^\s/\\]+[\\/])/i.test(raw)) && !/\.(?:png|jpe?g|gif|webp|avif|bmp|svg)\s/i.test(raw)) { push(raw); return }
  for (const m of raw.matchAll(/(?:^|[\s"'`(=（：\[])(https?:\/\/[^\s<>"'`]+?\.(?:png|jpe?g|gif|webp|avif|bmp|svg)(?:[?#][^\s<>"'`)]*)?|(?:[a-z]:[\\/]|\.\.?[\\/])?[^\s<>"'`()：，。]+?\.(?:png|jpe?g|gif|webp|avif|bmp|svg))(?=$|[\s"'`),.;，。；）\]])/gi)) push(m[1])
}
function toolImages(tool, state, push) {
  if (!tool || tool.status !== 'ok') return
  let media = tool.media
  function readStructured(text, depth) {
    if (typeof text !== 'string' || text.length > limit*1.5 || !/^\s*[[{]/.test(text)) return false
    try {
      part(JSON.parse(text), depth)
      return true
    } catch { return false }
  }
  const addReference = value => push(source(value,state))
  function part(item,depth=0) {
    if (depth>6 || !item || typeof item !== 'object') return
    if (Array.isArray(item)) { item.slice(0,64).forEach(child=>part(child,depth+1)); return }
    if (item.kind === 'image' || item.type === 'image' || item.type === 'image_url') {
      const file = item.fileId || item.file_id || item.source?.file_id
      if (item.sessionId && item.sessionId !== state.id) return
      const path = source(item.path,state)
      const raw = item.url || item.imageUrl?.url || item.image_url?.url || item.data || item.source?.data
      const media = file && /^[\w.-]{1,180}$/.test(file) && !file.includes('..')
        ? {key:'media:'+file,file,original:item.url,label:path?.label || '工具图片'}
        : source(raw,state,true)
      if (path?.path && state.cwd) push({...path,preview:media?.remote ? undefined : media})
      else push(media || path)
    }
    if (item.type === 'text') {
      if (readStructured(item.text, depth+1)) return
      references(item.text, addReference)
    }
    if (Array.isArray(item.outputFiles)) {
      const output = item.outputFiles
      if (output.length===1 && /(?:^|__)oil_ui_image$/.test(tool.name) && media?.kind==='image' && !media.path && source(output[0],state)?.path) {
        media = {...media,path:output[0]}
      }
      output.slice(0,64).forEach(addReference)
    }
    if (item.content) part(item.content,depth+1)
    if (item.structuredContent) part(item.structuredContent,depth+1)
  }
  const text = tool.resultText || (Array.isArray(tool.output) ? tool.output.join('\n') : tool.output)
  const structured = readStructured(text, 0)
  part(media)
  if (structured || media || /^(Bash|Grep|Glob|Read|WebSearch|FetchURL)$/i.test(tool.name)) return
  references(text, addReference)
}
// Markstream can parse ++ inside a data URI as <ins>, losing bytes after the placeholder.
function splitImage(box) {
  const paragraph = box.parentElement
  if (!paragraph?.matches('p') || box.querySelector('img[src]')) return
  const lead = box.querySelector('.image-node__raw-text') || box
  const head = lead.firstChild?.nodeType===3 ? lead.firstChild.substringData(0,1200).trimStart() : ''
  const match = /^!\[([^\]\n]{0,1024})\]\(\s*<?data:(?:image\/[\w.+-]+|application\/octet-stream);base64,[a-z\d+/]{16}/i.exec(head)
  if (!match) return
  const tail = paragraph.textContent.trim()
  if (tail.length < 1024 || tail.length > limit*1.5 || !tail.startsWith(match[0])) return
  if (!/^[a-z\d+/\s]+=*>?\)?$/i.test(tail.slice(match[0].length))) return
  return {paragraph,alt:match[1]}
}
function imageText(el) {
  const text = el.textContent.trim()
  if (text.length < 32 || text.length > limit * 1.5) return
  const start = /^!?\[([^\]\n]{0,1024})\]\(\s*<?/.exec(text)
  let value = text
  if (start) {
    if (!text.endsWith(')')) return
    value = text.slice(start[0].length,-1).trim().replace(/>?(?:\s+"[^"\n]*")?$/,'')
  }
  const url = encoded(value.replace(/^data:application\/octet-stream;base64,/i,''))
  if (url) return {url,alt:start?.[1]}
}
function markdownImages(text) {
  if (typeof text !== 'string') return []
  const prose = text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/g,'')
  const images = prose.matchAll(/!\[([^\]\n]*)\]\(\s*(<[^>]+>|[^\n]*?)\s*\)(?=\s|$|[，。！、)])/g)
  return Array.from(images, ([,alt,src]) => ({alt,src:src.replace(/\s+["'][^"']*["']$/,''),used:false}))
}
function collect(turn, row, state) {
  const found = new Map(), rendered = new Set()
  function push(item, anchor = turn, fold) {
    if (!item || rendered.has(item.key) || (item.original && rendered.has(item.original))) return
    const entry = found.get(item.key) ?? {...item,anchor,fold:new Set()}
    if (item.preview) entry.preview = item.preview
    if (item.embedded) entry.embedded = item.embedded
    if (item.native) entry.native = item.native
    if (fold) entry.fold.add(fold)
    found.set(item.key, entry)
  }
  if (row===null) {
    for (const box of turn.querySelectorAll('.image-node-container')) {
      const split = state.splits.get(box)
      if (split) push({key:box,missing:true,label:split.alt || '内嵌图片'},split.paragraph,split.paragraph)
    }
    return found
  }
  const markdown = markdownImages(row?.text)
  const handled = new Set(), aliases = new Set()
  function originalFor(alt) {
    const match = alt && markdown.find(m=>!m.used && m.alt === alt) || markdown.find(m=>!m.used)
    if (match) match.used = true
    return source(match?.src,state,true)
  }
  for (const box of turn.querySelectorAll('.md .image-node-container,.md p,.md .node-content,.md a,.md [data-file-path]')) {
    if (box.closest(owned+',pre,code,.md-code-wrap,.diff-wrap,[contenteditable=true]') || handled.has(box.closest('p,.node-content'))) continue
    if (box.matches('.image-node-container')) {
      const img = box.querySelector('img'), error = box.querySelector('.image-error')
      const split = state.splits.get(box)
      const original = originalFor(split?.alt || img?.alt || error?.textContent.trim())
      if (split) {
        handled.add(split.paragraph)
        push(original || {key:box,missing:true,label:split.alt || '内嵌图片'},split.paragraph,split.paragraph)
        continue
      }
      const value = img?.getAttribute('src') || box.getAttribute('data-src')
      const item = original || source(value,state,true)
      if (item?.path && !error && (!value && box.matches('.md-image-pending') || /^data:image\/gif;base64,[\w+/=]+#\d+$/.test(value))) {
        rendered.add(item.key)
      } else if (item?.path && state.cwd && (inlineImage.test(value) || value?.startsWith(`blob:${location.origin}/`))) {
        push({...item,native:value},box.closest('p') || box,box)
        aliases.add(value)
      } else if (img?.naturalWidth) {
        if (item) rendered.add(item.key)
        if (value) rendered.add(value)
      } else if (error || img?.complete || !img) push(item,box.closest('p') || box,box)
      continue
    }
    if (box.querySelector('.image-node-container,pre,code,figure') || box.matches('.node-content') && box.querySelector('p,li,ul,ol')) continue
    const data = imageText(box)
    if (!data) continue
    const original = data.alt !== undefined || markdown.length===1 ? originalFor(data.alt) : null
    const item = original?.path ? {...original,embedded:data.url} : {key:data.url,url:data.url,label:data.alt || '内嵌图片'}
    aliases.add(data.url)
    handled.add(box)
    push(item,box.closest('p') || box,box)
  }
  for (const media of turn.querySelectorAll('.media-tool img')) {
    if (media.naturalWidth) rendered.add(media.getAttribute('src'))
  }
  for (const el of turn.querySelectorAll('.md a,.md code,.md [data-path],.md [data-file-path],.md p,.md li,.u-text,.gt-body pre,.gt-body a,.gt-body code')) {
    if (handled.has(el) || handled.has(el.closest('p,.node-content')) || el.closest(owned+',.md-code-wrap,.diff-wrap,[contenteditable=true]') || el.closest('pre') && !el.closest('.gt-body')) continue
    if (el.matches('li') && el.querySelector('p,li,a,code,.image-node-container')) continue
    const anchor = el.closest('p,li,pre,.u-text-wrap') || el
    const href = el.getAttribute('data-path') || el.getAttribute('data-file-path') || el.getAttribute('href')
    const link = href && source(href,state)
    const text = el.textContent.trim()
    if (link) push(link,anchor,link.url && inlineImage.test(link.url) && text.length>64 && (href===text || href.endsWith(','+text)) ? el : null)
    if (el.matches('p') && el.querySelector('a,code,.image-node-container')) {
      if (text.length>64 && !el.querySelector('.image-node-container') && !el.querySelector(owned)) {
        const data = encoded(text)
        if (data) push({key:data,url:data,label:'内嵌图片'},anchor,el)
      }
      continue
    }
    if (link && text.length < 64) continue
    references(text,v=>{
      const item = source(v,state)
      push(item,anchor,item?.url && inlineImage.test(item.url) && v===text ? el : null)
    })
  }
  for (const m of markdown) if (!m.used) push(source(m.src,state,true))
  for (const tool of row?.tools || []) toolImages(tool,state,item=>{
    if (item && !aliases.has(item.key) && !aliases.has(item.original)) push(item)
  })
  return found
}
const css = `
[data-kipp-folded]{display:none!important}
[data-kipp-resolving]{display:none!important}
[data-kipp-gallery]{display:grid!important;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:10px;margin:9px 0 14px;max-width:100%;width:100%;line-height:1.45;white-space:normal;text-align:left;box-sizing:border-box}
[data-kipp-gallery]:empty{display:none!important}
[data-kipp-gallery] figure{min-width:0;margin:0;align-self:start;overflow:hidden;border-radius:12px;background:color-mix(in srgb,currentColor 4%,transparent);border:1px solid color-mix(in srgb,currentColor 12%,transparent)}
[data-kipp-gallery] button,dialog.kipp-viewer button{font:inherit;color:inherit;cursor:pointer;border:0;background:transparent;padding:5px 8px;border-radius:6px;white-space:nowrap}
[data-kipp-gallery] button:hover,dialog.kipp-viewer button:hover{background:color-mix(in srgb,currentColor 10%,transparent)}
[data-kipp-gallery] button:focus-visible,dialog.kipp-viewer button:focus-visible{outline:2px solid #5796ed;outline-offset:-2px}
[data-kipp-gallery] .kipp-picture{position:relative;display:block;width:100%;padding:0;cursor:zoom-in;overflow:hidden;border-radius:0}
[data-kipp-gallery] .kipp-picture img{display:block;margin:0;width:100%;height:auto;max-height:min(54vh,520px);object-fit:contain;border-radius:0}
[data-kipp-gallery] figure:not(:only-child) img{height:clamp(165px,25vh,310px)}
[data-kipp-gallery] figcaption,dialog.kipp-viewer footer{display:flex;align-items:center;gap:2px;padding:5px 7px 5px 11px;font:12px/1.5 system-ui,sans-serif;flex-wrap:wrap}
[data-kipp-gallery] figcaption span,dialog.kipp-viewer output{flex:1 1 76px;min-width:0;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;opacity:.82}
dialog.kipp-viewer{position:fixed;inset:0;width:94vw;height:92vh;max-width:none;max-height:none;margin:auto;border:none;background:#15171b;color:#fafafa;padding:0;border-radius:14px;overflow:hidden}
dialog.kipp-viewer[open]{display:flex;flex-direction:column}dialog.kipp-viewer::backdrop{background:#000b}
dialog.kipp-viewer section{flex:auto;min-height:0;overflow:hidden;display:grid;place-items:center;grid-template:100% / 100%;touch-action:none;cursor:grab;background:#0c0e11}
dialog.kipp-viewer img{display:block;max-width:100%;max-height:100%;user-select:none;pointer-events:none}
dialog.kipp-viewer footer{font-size:14px;padding:9px;gap:6px}
`
function add(parent, tag, text) {
  const el = document.createElement(tag)
  if (text) el.textContent = text
  parent.append(el)
  return el
}
function button(parent, label, action) {
  const el = add(parent,'button',label)
  el.type = 'button'
  el.addEventListener('click', event => { event.stopPropagation(); action(el) })
  return el
}

function viewer(current) {
  const images = [...document.querySelectorAll('[data-kipp-gallery] .kipp-picture img')]
  let index = images.indexOf(current), zoom, x, y, drag
  const dialog = add(document.body,'dialog')
  dialog.className = 'kipp-viewer'
  dialog.setAttribute('aria-label','查看图片')
  dialog.setAttribute('closedby','any')
  const stage = add(dialog,'section'), img = add(stage,'img'), bar = add(dialog,'footer')
  const label = add(bar,'output')
  function draw(factor=1) {
    zoom = Math.min(12,Math.max(.25,zoom*factor))
    img.style.transform = `translate(${x}px,${y}px) scale(${zoom})`
    label.textContent = `${index+1} / ${images.length} · ${img.alt} · ${Math.round(zoom*100)}%`
  }
  function show(step) {
    index = (index+step+images.length)%images.length
    const next = images[index]
    img.alt = next.alt
    img.referrerPolicy = 'no-referrer'
    img.src = next.src
    zoom = 1; x = y = 0; draw()
  }
  if (images.length>1) {
    button(bar,'上一张',()=>show(-1)); button(bar,'下一张',()=>show(1))
  }
  button(bar,'缩小',()=>draw(.8)); button(bar,'复位',()=>show(0)); button(bar,'放大',()=>draw(1.25))
  button(bar,'关闭',()=>dialog.close()).autofocus = true
  dialog.onkeydown = e=>{
    if (e.key==='ArrowLeft' || e.key==='ArrowRight') { e.preventDefault(); show(e.key==='ArrowLeft'?-1:1) }
  }
  stage.onwheel = e=>{ e.preventDefault(); draw(e.deltaY>0?.88:1/.88) }
  stage.onpointerdown = e=>{ stage.setPointerCapture(e.pointerId); drag = [e.clientX-x,e.clientY-y] }
  stage.onpointermove = e=>{ if (drag) { x=e.clientX-drag[0]; y=e.clientY-drag[1]; draw() } }
  stage.onlostpointercapture = ()=>{ drag=null }
  dialog.onclose = ()=>dialog.remove()
  show(0); dialog.showModal()
}
async function copyImage(img) {
  if (img.naturalWidth * img.naturalHeight > 32000000) throw Error()
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth; canvas.height = img.naturalHeight
  canvas.getContext('2d').drawImage(img,0,0)
  const png = new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error()),'image/png'))
  await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
}
function mount(item,group,state,valid) {
  const card = add(group,'figure')
  const caption = add(card,'figcaption'), label = add(caption,'span',item.label)
  let done = false, active = true, folded = item.fold, lease
  const current = ()=>active && card.isConnected && valid()
  function display(on) {
    for (const el of folded) {
      el.toggleAttribute('data-kipp-folded',on)
      if (on) el.removeAttribute('data-kipp-resolving')
    }
  }
  function control(text,action) {
    button(caption,text,async el=>{
      if (!current()) return
      try { await action(); if (current()) label.textContent = text==='复制'?'已复制':item.label }
      catch { label.textContent = `${text}失败，请使用原图` }
    })
  }
  async function load() {
    if (!current()) return
    caption.querySelectorAll('button').forEach(b=>b.remove())
    label.textContent = '加载图片中…'
    try {
      const img = new Image()
      img.alt = item.label; img.referrerPolicy = 'no-referrer'; img.decoding = 'async'
      let failure, preview = false
      for (const candidate of [item.native && {url:item.native},item,item.embedded && {url:item.embedded},item.preview]) {
        if (!candidate || !current()) continue
        try {
          lease = acquire(candidate,state)
          const url = await lease.url
          if (!current()) return
          img.src = url
          if (!img.naturalWidth) await img.decode()
          if (!img.naturalWidth) throw Error('图片格式不可用')
          preview = candidate===item.preview
          failure = null
          break
        } catch (error) {
          lease?.release(); lease = null
          failure ??= error
        }
      }
      if (!current()) return
      if (failure) throw failure
      const zoom = button(card,'',()=>{ if (current()) viewer(img) })
      zoom.className = 'kipp-picture'; zoom.setAttribute('aria-label','放大查看 '+item.label)
      img.width = img.naturalWidth; img.height = img.naturalHeight
      zoom.append(img); card.prepend(zoom)
      label.textContent = `${img.naturalWidth} × ${img.naturalHeight} · ${preview?'工具预览 · ':''}${item.label}`
      label.title = item.path || item.label
      control('复制',()=>copyImage(img))
      if (!item.remote) control('保存',()=>{
        const a = document.createElement('a')
        a.href = img.src; a.download = preview?'工具预览':suffix.test(item.label)?item.label:'图片'; a.click()
      })
      if (item.path && state.host?.api?.revealFile) control('目录',()=>state.host.api.revealFile(state.id,{path:item.path}))
      done = true; display(true)
    } catch (error) {
      if (!current()) return
      for (const el of folded) if (el.hasAttribute('data-kipp-resolving')) el.setAttribute('data-kipp-folded','')
      label.textContent = /^(当前客户端|找不到|仅预览|图片超过|图片格式)/.test(error?.message)?error.message:`未能预览 · ${item.label}`
      button(caption,'重试',load)
    }
  }
  if (item.missing) {
    label.textContent = `找不到原图 · ${item.label}`
    button(caption,'重试',()=>{ if (current()) state.retry(card.closest(turnSelector)) })
  } else if (item.remote) button(caption,'加载 '+item.remote,load)
  else void load()
  return {
    anchor:item.anchor,card,
    matches(next) {
      return next?.anchor===item.anchor && next.native===item.native && next.embedded===item.embedded && next.preview?.key===item.preview?.key
    },
    update(next) {
      for (const el of folded) if (!next.fold.has(el)) el.removeAttribute('data-kipp-folded')
      folded = next.fold
      if (done) display(true)
    },
    remove() {
      active=false; lease?.release(); lease=null
      display(false); card.remove()
      if (!group.childElementCount) group.remove()
    }
  }
}
const turnSelector = '.a-msg[data-turn-id], .u-bub[data-turn-id]'
const footerSelector = '.a-msg-ft, [data-block-key="footer"]'
const previewKey = Symbol.for('kimipp.image-preview.active')
export function activate(ctx) {
  document[previewKey]?.()
  const style = add(document.head,'style',css)
  const events = new AbortController(), cards = new Map(), observed = new Set(), pending = new Set(), near = new Set()
  let state, stopped=false, timer, frame, restore, unwatch, chat
  function reserve(turn) {
    if (!turn.matches('.a-msg')) return
    for (const box of turn.querySelectorAll('.md p > .image-node-container')) {
      const el = box.parentElement
      if (el.closest('pre,code,'+owned)) continue
      if (!state.splits.has(box)) state.splits.set(box,splitImage(box))
      const split = state.splits.get(box)
      el.toggleAttribute('data-kipp-resolving',!!split && !el.hasAttribute('data-kipp-folded'))
    }
    for (const el of turn.querySelectorAll('[data-kipp-resolving]')) {
      if (!el.querySelector('.image-node-container')) el.removeAttribute('data-kipp-resolving')
    }
  }
  function clear(turn) {
    cards.get(turn)?.forEach(entry=>entry.remove())
    cards.delete(turn)
  }
  function forget(turn) {
    if (!observed.delete(turn)) return
    viewport.unobserve(turn); near.delete(turn); pending.delete(turn); clear(turn)
    turn.querySelectorAll('[data-kipp-resolving]').forEach(el=>el.removeAttribute('data-kipp-resolving'))
  }
  function reset() {
    cancelAnimationFrame(frame); frame=0
    for (const turn of observed) forget(turn)
    document.querySelectorAll('dialog.kipp-viewer').forEach(dialog=>{dialog.close();dialog.remove()})
  }
  function reconcile(turn,row) {
    const next = collect(turn,row,state), previous = cards.get(turn) || new Map()
    const snapshot = state, id = turn.dataset.turnId
    const valid = ()=>!stopped && state === snapshot && scope(ctx).key === snapshot.key && turn.dataset.turnId === id
    for (const [key,entry] of previous) {
      if (!entry.matches(next.get(key)) || !turn.contains(entry.card)) { entry.remove(); previous.delete(key) }
    }
    const groups = new Map()
    for (const entry of previous.values()) groups.set(entry.anchor,entry.card.parentElement)
    const footer = [...turn.children].find(el=>el.matches(footerSelector))
    for (const [key,item] of next) {
      let group = groups.get(item.anchor)
      if (!group) {
        group = document.createElement('div'); group.dataset.kippGallery = ''
        groups.set(item.anchor,group)
      }
      if (item.anchor === turn) {
        if (!group.isConnected || footer && group.nextElementSibling!==footer) turn.insertBefore(group,footer || null)
      } else if (item.anchor.nextElementSibling!==group) item.anchor.after(group)
      if (previous.has(key)) previous.get(key).update(item)
      else previous.set(key,mount(item,group,state,valid))
    }
    if (previous.size) cards.set(turn,previous)
    else cards.delete(turn)
  }
  function flush() {
    frame = 0
    if (stopped || !state?.id || !state.ready || document.hidden || !pending.size) return
    const rows = imageRows(state), deadline = performance.now()+6
    for (const turn of pending) {
      pending.delete(turn)
      if (!turn.isConnected || !near.has(turn)) continue
      const row = rows?.get(turn.dataset.turnId)
      reconcile(turn,rows && !row && turn.matches('.a-msg') ? null : row)
      if (pending.size && performance.now()>=deadline) { frame = requestAnimationFrame(flush); break }
    }
  }
  function queue(turn) {
    if (!turn || stopped) return
    if (!observed.has(turn)) { observed.add(turn); viewport.observe(turn) }
    if (!near.has(turn)) return
    pending.add(turn)
    if (!frame && state?.ready && !document.hidden) frame = requestAnimationFrame(flush)
  }
  const viewport = new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) {
      if (!observed.has(target)) continue
      if (isIntersecting) { near.add(target); pending.add(target) }
      else { near.delete(target); pending.delete(target) }
    }
    if (!frame) flush()
  },{rootMargin:'650px'})
  function attach(next,attempt=1) {
    imageHost(next.pinia).then(host=>{
      if (stopped || state!==next) return
      next.host=host
      try { restore=normalizeMarkdownReads(host.api,ctx) }
      catch (e) { console.warn('[聊天图片内联预览] 图片类型适配未启用',e.message) }
    }).catch(e=>{
      if (stopped || state!==next) return
      if (attempt<3) timer=setTimeout(()=>attach(next,attempt+1),1200)
      else console.warn('[聊天图片内联预览] 桌面图片接口未就绪',e.message)
    }).finally(()=>{
      if (stopped || state!==next) return
      next.ready=true
      if (attempt>1 && next.host) {
        for (const turn of cards.keys()) clear(turn)
        near.forEach(turn=>pending.add(turn))
      }
      if (!frame) flush()
    })
  }
  function scan() {
    (chat || document).querySelectorAll(turnSelector).forEach(turn=>{reserve(turn);queue(turn)})
  }
  function sync() {
    if (stopped) return
    const next = scope(ctx)
    if (state?.key === next.key && state.pinia === next.pinia) {
      state.changed=next.changed
      return
    }
    clearTimeout(timer)
    const host = state?.pinia===next.pinia && state?.host
    if (!host) { restore?.(); restore=null }
    reset()
    state = Object.assign(next,{host,ready:!!host,images:new Map(),splits:new WeakMap(),retry:queue})
    if (!host) attach(next)
    scan()
  }
  function visit(node,fn) {
    if (node.nodeType!==1 || node.matches(owned)) return
    if (node.matches(turnSelector)) fn(node)
    node.querySelectorAll(turnSelector).forEach(fn)
  }
  function observeChat() {
    observer.disconnect()
    unwatch?.()
    const app = document.querySelector('#app')
    const vm = app?._vnode?.component?.proxy
    unwatch = vm?.$watch?.(()=>scope(ctx).key,sync,{flush:'post'})
    chat = app?.querySelector('.chat')
    const root = chat || document.body
    observer.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['src','href','data-turn-id','data-file-path','data-path']})
    for (let parent=chat?.parentElement; parent; parent=parent.parentElement) observer.observe(parent,{childList:true})
  }
  const observer = new MutationObserver(records=>{
    if (chat && !chat.isConnected) {
      reset(); observeChat(); sync(); scan()
      return
    }
    const touched = new Set(), dirty = new Set()
    for (const change of records) {
      const el = change.target.nodeType===1 ? change.target : change.target.parentElement
      if (!el || chat && !chat.contains(el) || el.closest(owned)) continue
      if (change.type==='childList' && [...change.addedNodes,...change.removedNodes].every(node=>node.matches?.(owned))) continue
      if (change.attributeName==='data-turn-id' && observed.has(el)) forget(el)
      const parent = el.closest(turnSelector)
      if (parent) {
        const paragraph = el.closest('p')
        if (paragraph) dirty.add(paragraph)
        touched.add(parent)
      } else {
        for (const node of change.removedNodes) if (!node.isConnected) visit(node,forget)
        for (const node of change.addedNodes) if (node.isConnected) visit(node,turn=>touched.add(turn))
      }
    }
    if (!chat && touched.size && document.querySelector('#app .chat')) observeChat()
    if (touched.size || !unwatch && state?.changed() || !state?.pinia) sync()
    for (const p of dirty) for (const box of p.querySelectorAll('.image-node-container')) state.splits.delete(box)
    for (const turn of touched) if (turn.isConnected && (!chat || chat.contains(turn))) { reserve(turn); queue(turn) }
  })
  observeChat()
  const changed = e=>{ if (e.target.matches?.('.image-node-container img,.media-tool img')) queue(e.target.closest(turnSelector)) }
  for (const type of ['load','error']) document.addEventListener(type,changed,{capture:true,signal:events.signal})
  window.addEventListener('popstate',sync,{signal:events.signal})
  document.addEventListener('visibilitychange',()=>{if (!document.hidden) { sync(); if (!frame) flush() }},{signal:events.signal})
  function dispose() {
    if (stopped) return
    stopped=true; clearTimeout(timer); events.abort(); unwatch?.(); restore?.()
    viewport.disconnect(); observer.disconnect(); reset(); style.remove()
    state=null
    if (document[previewKey]===dispose) delete document[previewKey]
  }
  document[previewKey]=dispose
  ctx.onDispose(dispose)
  sync()
}
