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
