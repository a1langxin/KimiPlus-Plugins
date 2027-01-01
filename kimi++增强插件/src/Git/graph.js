function createGitLanes(list) {
  const orange = 'light-dark(#d66a00,#ffac50)'
  const colors = ['light-dark(#1876ed,#69afff)','light-dark(#288653,#67d49d)','light-dark(#9250c8,#c193ff)',
    'light-dark(#bd4772,#ff91b9)','light-dark(#007e92,#55cddd)','light-dark(#906527,#e7c174)']
  const lanes = []
  let alternate = false, widest = 0
  const x = i=>18+i*18
  function free(start) {
    while (lanes[start]) start++
    return start
  }
  function color(at) {
    if (!at) return orange
    const used = new Set(lanes.map(lane=>lane?.color))
    const preferred = colors[alternate?1:0]
    const chosen = used.has(preferred) ? colors.find(c=>!used.has(c)) : preferred
    alternate = chosen===colors[0]
    return chosen ?? colors[(at-1)%colors.length]
  }
  function shape(parent,tag,attrs) {
    const node = list.ownerDocument.createElementNS('http://www.w3.org/2000/svg',tag)
    for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,value)
    parent.append(node)
    return node
  }
  function route(from,to) {
    const a = x(from), b = x(to)
    return a===b ? `M${a} 20V60` : `M${a} 20C${a} 35 ${b} 38 ${b} 60`
  }
  return function draw(row,item) {
    let at = lanes.findIndex(lane=>lane?.id===item.id)
    if (at<0) at = free(0)
    const ink = lanes[at]?.color ?? color(at)
    const svg = shape(row,'svg',{'aria-hidden':true,width:'100%',height:40,fill:'none','stroke-width':2})
    function connect(from,to) {
      const lane = lanes[to]
      const path = shape(svg,'path',{d:route(from,to),stroke:lane.color})
      lane.incoming.push({from,path})
    }
    lanes.forEach((lane,i)=>{
      if (!lane) return
      if (lane.id===item.id) {
        if (i!==at) for (const edge of lane.incoming) edge.path.setAttribute('d',route(edge.from,at))
        lanes[i] = null
      } else {
        lane.incoming = []
        connect(i,i)
      }
    })
    item.parents.forEach((id,index)=>{
      let to = index ? lanes.findIndex(lane=>lane?.id===id) : at
      if (to<0) to = free(at+1)
      lanes[to] ??= {id,color:index?color(to):ink,incoming:[]}
      connect(at,to)
    })
    while (lanes.length && !lanes.at(-1)) lanes.pop()
    const width = x(Math.max(at,lanes.length-1))+20
    if (width>widest) { widest = width; list.style.setProperty('--lanes',width+'px') }
    shape(svg,'circle',{cx:x(at),cy:20,r:4,fill:ink,stroke:'var(--paper)','stroke-width':1.8})
  }
}

function openEnhancedGitGraph(root,request,{el,button,icon},repo) {
  const dialog = el(root,'dialog')
  dialog.setAttribute('aria-labelledby','git-graph-title'); dialog.setAttribute('closedby','any')
  dialog.innerHTML = `<style>
    dialog:modal{margin:auto;padding:0;width:min(1160px,96vw);height:min(800px,91dvh);max-width:none;max-height:none;display:flex;flex-direction:column;overflow:hidden;overscroll-behavior:contain}
    dialog::backdrop{background:#1115;overflow:hidden;overscroll-behavior:contain}
    dialog header{padding:8px 12px 8px 18px;border-bottom:1px solid var(--line)}dialog h1{font-size:15px;font-weight:600;margin:0;flex:none}dialog header small{margin-left:6px}
    .history{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;--lanes:38px}
    .history .columns{display:grid;grid-template-columns:var(--lanes) minmax(200px,1fr) 118px 118px 94px;align-items:center;min-width:calc(var(--lanes) + 530px);width:100%;height:40px;padding:0;gap:0;border-radius:0;font-size:13px}
    .columns>span{padding:0 10px}.columns.heading{position:sticky;top:0;z-index:1;background:var(--paper);color:var(--muted);border-bottom:1px solid var(--line);height:34px}.heading span+span{border-left:1px solid var(--line)}.columns[aria-pressed=true],.columns[aria-pressed=true]:hover{background:var(--wash)}
    .records .columns>svg{display:block;position:relative;pointer-events:none;overflow:visible}.records .columns:last-child>svg{overflow:hidden}
    .records .columns>svg path{stroke-opacity:.72}.records .stamp,.records .author,.records .sha{color:var(--muted)}
    .columns .subject{display:flex;align-items:center;gap:6px;min-width:0;border-left:1px solid var(--line);height:100%}
    .columns .merge{display:inline-flex;flex:none}.columns .merge svg{width:14px;height:14px;color:light-dark(#146ae0,#80baff)}
    .columns .refs{display:flex;flex:none;gap:4px;max-width:44%;overflow:hidden}.columns .refs:empty{display:none}
    .columns .ref{flex:none;font-size:12px;line-height:1.6;padding:0 5px;color:var(--ink);background:var(--wash);border:1px solid var(--line);border-radius:5px;max-width:100%}.columns .head{border-color:var(--ink)}.stamp{font-variant-numeric:tabular-nums}.sha{font:13px Consolas,monospace}
    .detail{flex:none;border-top:1px solid var(--line);background:var(--tint);padding:9px 18px;max-block-size:34%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;font-size:13px;line-height:1.45}.detail dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:2px 14px;margin:0}.detail dt{color:var(--muted)}.detail dd{margin:0;overflow-wrap:anywhere}.detail .sha{line-height:inherit}.history>.more{margin:6px auto;color:var(--ink)}
    @media(max-width:740px){.history .columns{grid-template-columns:var(--lanes) minmax(126px,1fr) 78px;min-width:calc(var(--lanes) + 204px)}.columns .stamp,.columns .author{display:none}.columns>span{padding:0 5px}.columns .ref:not(.head){display:none}.detail{padding:10px}}
  </style><header class="row"><h1 id="git-graph-title">Git 图谱</h1><small class="grow cut"></small></header>
  <div class="history" role="region" aria-label="提交记录" tabindex="0"><div class="columns heading"><span>图</span><span>描述</span><span class="stamp">日期</span><span class="author">作者</span><span>提交</span></div><div class="records"></div></div>
  <section class="detail" aria-label="提交详情" hidden></section>`
  const bar = dialog.querySelector('header'), list = dialog.querySelector('.history'), records = dialog.querySelector('.records'), detail = dialog.querySelector('.detail')
  bar.querySelector('small').textContent = repo
  const refresh = button(bar,'刷新图谱','refresh',()=>load(true),'icon')
  button(bar,'关闭图谱','close',()=>dialog.close(),'icon').autofocus = true
  const failure = el(list,'div',null,'error')
  failure.setAttribute('role','alert')
  const more = button(list,'加载更多','',()=>load(false),'more')
  const date = new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'})
  let draw, selected, generation = 0, offset = 0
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
    draw(row,item)
    const desc = el(row,'span',null,'subject')
    if (item.refs) {
      const refs = el(desc,'span',null,'refs')
      refs.title = item.refs
      for (const ref of item.refs.split(/, | -> /).filter(Boolean)) el(refs,'span',ref,'ref cut'+(ref==='HEAD'?' head':''))
    }
    el(desc,'span',item.subject||'无标题','cut')
    if (item.parents.length>1) {
      const mark = el(desc,'span',null,'merge')
      mark.title = `合并提交 · ${item.parents.length} 个父提交`
      mark.setAttribute('role','img'); mark.setAttribute('aria-label',mark.title)
      mark.append(icon('merge'))
    }
    el(row,'span',date.format(item.time),'stamp cut')
    el(row,'span',item.author,'author cut'); el(row,'span',item.id.slice(0,8),'sha')
    row.onclick = ()=>select(row,item)
    if (!selected) select(row,item)
  }
  async function load(reset) {
    const id = ++generation
    if (reset) {
      list.scrollTop = 0; draw = createGitLanes(list); offset = 0; list.style.removeProperty('--lanes')
      selected = null; records.replaceChildren(); detail.hidden = true
    }
    failure.textContent = ''
    refresh.disabled = more.disabled = true; more.hidden = false; more.textContent = '正在读取提交…'
    try {
      const result = await request('history',{offset})
      if (id!==generation || !dialog.open) return
      for (const item of result.items) append(item)
      offset += result.items.length; more.hidden = !result.more; more.textContent = '加载更多'
      if (!offset) el(records,'p','还没有提交记录。','note muted')
    } catch (e) {
      more.textContent = '重试'; failure.textContent = e.message
    } finally {refresh.disabled = more.disabled = false}
  }
  dialog.onclose = ()=>{ generation++; dialog.remove() }
  dialog.showModal(); load(true)
  return dialog
}

