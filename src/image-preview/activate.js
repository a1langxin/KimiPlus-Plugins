const turnSelector = '.a-msg[data-turn-id], .u-bub[data-turn-id]'
const footerSelector = '.a-msg-ft, [data-block-key="footer"]'
export function activate(ctx) {
  const style = add(document.head,'style',css)
  const events = new AbortController(), cards = new Map(), observed = new Set(), pending = new Set(), near = new Set()
  let state, stopped=false, timer, frame
  const resolving = new Map()
  function release(el) {
    clearTimeout(resolving.get(el))
    resolving.delete(el)
    el.removeAttribute('data-kipp-resolving')
  }
  function reserve(turn) {
    if (!turn.matches('.a-msg')) return
    for (const box of turn.querySelectorAll('.md p > .image-node-container')) {
      const el = box.parentElement
      if (resolving.has(el) || el.hasAttribute('data-kipp-folded') || el.closest('pre,code,'+owned)) continue
      if (!splitImage(box)) continue
      el.setAttribute('data-kipp-resolving','')
      resolving.set(el,setTimeout(()=>release(el),1800))
    }
  }
  function clear(turn) {
    cards.get(turn)?.forEach(entry=>entry.remove())
    cards.delete(turn)
  }
  function reset() {
    for (const el of resolving.keys()) release(el)
    for (const turn of cards.keys()) clear(turn)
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
    cards.set(turn,previous)
  }
  function flush() {
    frame = 0
    if (stopped || !state?.id || !state.ready) return
    const client = state.host?.client
    const rows = new Map((client?.turns?.value || []).filter(row=>row.sessionId === state.id).map(row=>[String(row.id),row]))
    for (const turn of pending) {
      pending.delete(turn)
      if (!turn.isConnected || !near.has(turn)) continue
      const row = rows.get(turn.dataset.turnId)
      if (client && !row && turn.matches('.a-msg')) { clear(turn); continue }
      reconcile(turn,row)
      if (pending.size) { frame = requestAnimationFrame(flush); break }
    }
  }
  function queue(turn) {
    if (!turn || stopped) return
    if (!observed.has(turn)) { observed.add(turn); viewport.observe(turn) }
    if (!near.has(turn)) return
    pending.add(turn)
    if (!frame) frame = requestAnimationFrame(flush)
  }
  const viewport = new IntersectionObserver(entries=>{
    for (const {target,isIntersecting} of entries) {
      if (isIntersecting) { near.add(target); queue(target) }
      else near.delete(target)
    }
  },{rootMargin:'650px'})
  function sync() {
    if (stopped) return
    const next = scope(ctx)
    if (state?.key === next.key && state.pinia === next.pinia) {
      if (!state.retryAt || Date.now()<state.retryAt || state.attempt>=3) return
      next.attempt=state.attempt+1
    } else next.attempt=1
    reset(); state = next
    desktopClient(next.pinia,'images').then(host=>{next.host=host}).catch(()=>{
      next.retryAt=Date.now()+1200
      if (next.attempt===3) console.warn('[聊天图片内联预览] 桌面图片接口未就绪，请核对客户端版本。')
    }).finally(()=>{
      if (stopped || state!==next) return
      next.ready=true
      document.querySelectorAll(turnSelector).forEach(queue)
    })
  }
  const observer = new MutationObserver(records=>{
    sync()
    for (const turn of observed) {
      if (turn.isConnected) continue
      viewport.unobserve(turn); observed.delete(turn); near.delete(turn); pending.delete(turn); clear(turn)
    }
    const touched = new Set()
    for (const change of records) {
      const el = change.target.nodeType===1 ? change.target : change.target.parentElement
      if (!el || el.closest(owned)) continue
      if (change.type==='childList' && [...change.addedNodes,...change.removedNodes].every(node=>node.matches?.(owned))) continue
      const parent = el.closest(turnSelector)
      if (parent) touched.add(parent)
      else for (const node of change.addedNodes) {
        if (node.matches?.(turnSelector)) touched.add(node)
        node.querySelectorAll?.(turnSelector).forEach(turn=>touched.add(turn))
      }
    }
    for (const turn of touched) if (turn.isConnected) { reserve(turn); queue(turn) }
  })
  observer.observe(document.body,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['src','href','data-turn-id']})
  const changed = e=>{ if (e.target.matches?.('.image-node-container img,.media-tool img')) queue(e.target.closest(turnSelector)) }
  for (const type of ['load','error']) document.addEventListener(type,changed,{capture:true,signal:events.signal})
  timer = setInterval(sync,700)
  ctx.onDispose(()=>{
    stopped=true; clearInterval(timer); cancelAnimationFrame(frame); events.abort()
    viewport.disconnect(); observer.disconnect(); reset(); style.remove()
    pending.clear(); observed.clear(); near.clear()
  })
  sync()
}
