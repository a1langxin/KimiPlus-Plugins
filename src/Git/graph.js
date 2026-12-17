function openEnhancedGitGraph(root,request,{el,button},repo) {
  const dialog = el(root,'dialog')
  dialog.setAttribute('aria-labelledby','git-graph-title'); dialog.setAttribute('closedby','any')
  dialog.innerHTML = `<style>
    dialog:modal{margin:auto;padding:0;width:min(1160px,96vw);height:min(800px,91dvh);max-width:none;max-height:none;display:flex;flex-direction:column;overflow:hidden;overscroll-behavior:contain}
    dialog::backdrop{background:#1115;overflow:hidden;overscroll-behavior:contain}
    dialog header{padding:8px 12px 8px 18px;border-bottom:1px solid var(--line)}dialog h1{font-size:15px;font-weight:600;margin:0;flex:none}dialog header small{margin-left:6px}
    .history{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}.history .columns{display:grid;grid-template-columns:var(--lanes,44px) minmax(200px,1fr) 118px 118px 94px;align-items:center;min-width:calc(var(--lanes,44px) + 530px);width:100%;height:40px;padding:0;gap:0;border-radius:0;font-size:13px}
    .columns>span{padding:0 10px}.columns.heading{position:sticky;top:0;background:var(--paper);color:var(--muted);border-bottom:1px solid var(--line);height:34px}.heading span+span{border-left:1px solid var(--line)}.columns[aria-pressed=true],.columns[aria-pressed=true]:hover{background:var(--wash)}
    .columns .subject{display:flex;align-items:center;gap:6px;min-width:0}.columns .ref{font-size:12px;line-height:1.6;padding:0 5px;color:var(--ink);background:var(--wash);border:1px solid var(--line);border-radius:5px;max-width:35%}.columns .head{border-color:var(--ink)}.stamp{font-variant-numeric:tabular-nums}.sha{font:13px Consolas,monospace}
    .detail{flex:none;border-top:1px solid var(--line);background:var(--tint);padding:9px 18px;max-block-size:34%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;font-size:13px;line-height:1.45}.detail dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 14px;margin:0}.detail dt{color:var(--muted)}.detail dd{margin:0;overflow-wrap:anywhere}.detail .sha{line-height:inherit}.history>.more{margin:6px auto;color:var(--ink)}
    @media(max-width:740px){.history .columns{grid-template-columns:var(--lanes,44px) minmax(126px,1fr) 78px;min-width:calc(var(--lanes,44px) + 204px)}.columns .stamp,.columns .author{display:none}.columns>span{padding:0 5px}.columns .ref:not(.head){display:none}.detail{padding:10px}}
  </style><header class="row"><h1 id="git-graph-title">Git 图谱</h1><small class="grow cut"></small></header>
  <div class="history" role="region" aria-label="提交记录" tabindex="0"><div class="columns heading"><span>图</span><span>描述</span><span class="stamp">日期</span><span class="author">作者</span><span>提交</span></div><div class="records"></div></div>
  <section class="detail" aria-label="提交详情" hidden></section>`
  const bar = dialog.querySelector('header'), list = dialog.querySelector('.history'), records = dialog.querySelector('.records'), detail = dialog.querySelector('.detail')
  bar.querySelector('small').textContent = repo
  const refresh = button(bar,'刷新图谱','refresh',()=>load(true),'icon')
  button(bar,'关闭图谱','close',()=>dialog.close(),'icon').autofocus = true
  const more = button(list,'加载更多','',()=>load(false),'more')
  const date = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  const colors = ['var(--ink)','var(--green)','light-dark(#b36321,#ffc18c)','light-dark(#9052bb,#cda2ff)']
  let lanes = [], maxWidth = 44, selected, color = 0, generation = 0, offset = 0
  function lane(id) { return {id,stroke:colors[color++%colors.length]} }
  function draw(item) {
    const before = [...lanes]
    let at = lanes.findIndex(l=>l.id===item.id)
    if (at===-1) { at = lanes.length; lanes.push(lane(item.id)) }
    const node = lanes[at]
    lanes.splice(at,1)
    let next = at
    item.parents.forEach((id,i)=>{
      if (!lanes.some(l=>l.id===id)) lanes.splice(next++,0,i?lane(id):{id,stroke:node.stroke})
    })
    const svg = document.createElementNS('http://www.w3.org/2000/svg','svg')
    const width = Math.max(before.length,at+1,lanes.length)*15+25
    if (width>maxWidth) {maxWidth = width; list.style.setProperty('--lanes',width+'px')}
    svg.setAttribute('aria-hidden','true'); svg.setAttribute('width',width); svg.setAttribute('height',40)
    const x = n=>21+n*15
    function shape(tag,attrs) {
      const path = document.createElementNS(svg.namespaceURI,tag)
      for (const [k,v] of Object.entries(attrs)) path.setAttribute(k,v)
      svg.append(path)
    }
    function curve(a,b,y,stroke) {
      shape('path',{d:`M${x(a)} ${y} C${x(a)} ${y+12} ${x(b)} ${y+8} ${x(b)} ${y+20}`,stroke,'stroke-width':1.8,fill:'none'})
    }
    before.forEach((l,i)=>{
      curve(i,i,0,l.stroke)
      if (l!==node) curve(i,lanes.indexOf(l),20,l.stroke)
    })
    for (const id of item.parents) {
      const to = lanes.findIndex(l=>l.id===id)
      curve(at,to,20,lanes[to].stroke)
    }
    shape('circle',{cx:x(at),cy:20,r:4,fill:item.parents.length>1?'var(--paper)':node.stroke,stroke:node.stroke,'stroke-width':2})
    return svg
  }
  function select(row,item) {
    selected?.setAttribute('aria-pressed','false'); selected = row; row.setAttribute('aria-pressed','true')
    detail.hidden = false; detail.replaceChildren(); detail.scrollTop = 0
    const meta = el(detail,'dl')
    for (const [label,value] of [['描述',item.subject||'无标题'],['提交',item.id],['作者',item.author+' · '+new Date(item.time).toLocaleString()],['父提交',item.parents.join(' ')||'首次提交'],['引用',item.refs||'无']]) {
      el(meta,'dt',label); el(meta,'dd',value,['提交','父提交'].includes(label)?'sha':'')
    }
    if (row.matches(':focus')) row.scrollIntoView({block:'nearest'})
  }
  function append(item) {
    const row = el(records,'button',null,'columns'); row.type = 'button'; row.setAttribute('aria-pressed','false')
    row.append(draw(item))
    const desc = el(row,'span',null,'subject')
    for (const ref of item.refs.split(/, | -> /).filter(Boolean)) el(desc,'span',ref,'ref cut'+(ref==='HEAD'?' head':''))
    el(desc,'span',item.subject||'无标题','grow cut')
    el(row,'span',date.format(item.time),'stamp cut')
    el(row,'span',item.author,'author cut'); el(row,'span',item.id.slice(0,8),'sha')
    row.onclick = ()=>select(row,item)
    if (!selected) select(row,item)
  }
  async function load(reset) {
    const id = ++generation
    if (reset) {
      list.scrollTop = 0; lanes = []; color = offset = 0; maxWidth = 44; list.style.removeProperty('--lanes')
      selected = null; records.replaceChildren(); detail.hidden = true
    }
    refresh.disabled = more.disabled = true; more.hidden = false; more.textContent = '正在读取提交…'
    try {
      const result = await request('history',{offset})
      if (id!==generation || !dialog.open) return
      for (const item of result.items) append(item)
      offset += result.items.length; more.hidden = !result.more; more.textContent = '加载更多'
      if (!offset) el(records,'p','还没有提交记录。','note muted')
    } catch (e) {
      more.textContent = '重试'; detail.hidden = false; detail.textContent = e.message
    } finally {refresh.disabled = more.disabled = false}
  }
  dialog.onclose = ()=>{ generation++; dialog.remove() }
  dialog.showModal(); load(true)
  return dialog
}

