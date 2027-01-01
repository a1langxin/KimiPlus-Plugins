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
const answerBodies = ':scope > .md, :scope > .msg > .md, :scope > .block-list > [data-history-key^="text-"] > .msg > .md'
function finalAnswer(turn,row) {
  if (row?.role && row.role!=='assistant') return
  if (row?.daemonTurnState && row.daemonTurnState!=='completed') return
  if (row?.daemonTurnContinuation==='turn') return
  const bodies = [...turn.querySelectorAll(answerBodies)]
  if (!bodies.length) return
  const blocks = row?.blocks
  if (!blocks?.length) {
    if (bodies.length!==1 || bodies[0].parentElement.dataset.blockKey) return
    return {body:bodies[0],text:row?.text}
  }
  const hasText = b=>b.kind==='text' && b.text?.trim()
  let index = blocks.findLastIndex(b=>b.final && hasText(b))
  if (index<0) index = blocks.findLastIndex(b=>b.kind==='tool' || b.kind==='thinking' || hasText(b))
  const block = blocks[index]
  if (block?.kind!=='text' || block.streaming) return
  const match = bodies.find(el=>el.parentElement.dataset.blockKey===`text-${index}`)
  const body = match || (bodies.length===1 && !bodies[0].parentElement.dataset.blockKey && bodies[0])
  if (body) return {body,text:block.text}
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
  const answer = finalAnswer(turn,row)
  if (!answer) return found
  const {body,text} = answer
  function push(item, anchor = body, fold) {
    if (!item || rendered.has(item.key)) return
    const entry = found.get(item.key) ?? {...item,anchor,fold:new Set()}
    if (item.embedded) entry.embedded = item.embedded
    if (item.native) entry.native = item.native
    if (fold) entry.fold.add(fold)
    found.set(item.key, entry)
  }
  if (row===null) {
    for (const box of body.querySelectorAll('.image-node-container')) {
      const split = state.splits.get(box)
      if (split) push({key:box,missing:true,label:split.alt || '内嵌图片'},split.paragraph,split.paragraph)
    }
    return found
  }
  const markdown = markdownImages(text)
  const handled = new Set()
  function originalFor(alt) {
    const match = alt && markdown.find(m=>!m.used && m.alt === alt) || markdown.find(m=>!m.used)
    if (match) match.used = true
    return source(match?.src,state,true)
  }
  for (const box of body.querySelectorAll('.image-node-container,p,.node-content,a,[data-file-path]')) {
    if (box.closest(owned+',pre,code,.gt-body,.media-tool,.md-code-wrap,.diff-wrap,[contenteditable=true]') || handled.has(box.closest('p,.node-content'))) continue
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
    handled.add(box)
    push(item,box.closest('p') || box,box)
  }
  for (const el of body.querySelectorAll('a,code,[data-path],[data-file-path],p,li')) {
    if (handled.has(el) || handled.has(el.closest('p,.node-content')) || el.closest(owned+',pre,.gt-body,.media-tool,.md-code-wrap,.diff-wrap,[contenteditable=true]')) continue
    if (el.matches('li') && el.querySelector('p,li,a,code,.image-node-container')) continue
    const anchor = el.closest('p,li') || el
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
  return found
}
