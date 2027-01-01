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
