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
