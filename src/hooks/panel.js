const styles=`
:host{display:block;width:100%;height:100%;min-width:0;min-height:0;flex:1;overflow:hidden;font:13px/1.55 var(--font-ui,system-ui,sans-serif);color:inherit;--ink:light-dark(#145cbc,#92c1ff);--muted:light-dark(#626975,#aab3bf);--line:color-mix(in srgb,currentColor 14%,transparent);--tint:color-mix(in srgb,currentColor 5%,transparent);--wash:color-mix(in srgb,var(--ink) 10%,transparent);--bad:light-dark(#ae3027,#ffaaa1)}
*{box-sizing:border-box;min-width:0;overflow-wrap:anywhere}[hidden]{display:none!important}
.shell{height:100%;display:flex;flex-direction:column;user-select:text}
header,footer,.bar,article,h3{display:flex;align-items:center;gap:8px}
header{padding:13px 15px;border-bottom:1px solid var(--line);flex-wrap:wrap}
h2,h3{font-size:15px;font-weight:600;margin:0}h3{font-size:13px;margin:18px 0 7px}
main{overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;flex:1;min-height:0;padding:0 15px 18px}
small,p,output{display:block;font-weight:400;font-size:12px;color:var(--muted);margin:0}
.grow{flex:1}.bar{margin-top:12px;flex-wrap:wrap}.bar input{flex:1 0 130px}
input,button,select,textarea{color:inherit;font:inherit;border-radius:7px;border:1px solid var(--line);padding:7px 9px;background:transparent;max-width:100%}
input,select,textarea{width:100%;background:var(--tint)}option{color:CanvasText;background:Canvas}
.organize p{margin:12px 0}.choice{display:flex;align-items:center;gap:10px;padding:8px;margin:0;border-radius:8px;cursor:pointer;font-weight:400}
.choice:hover{background:var(--wash)}.choice input{width:16px;height:16px;flex:none;accent-color:var(--ink)}.choice span{flex:1}.choice code{white-space:pre-wrap;max-height:6.4em;overflow:auto}
button,summary{cursor:pointer}button{font-size:12px;padding:5px 10px;min-height:31px}button:disabled{cursor:default;opacity:.55}
button:enabled:hover{background:var(--wash);color:var(--ink)}.primary,button.primary:enabled:hover{background:var(--ink);color:light-dark(white,#142842);border-color:transparent}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}.error,:user-invalid{color:var(--bad)}
.group{border-radius:10px;background:var(--tint)}article{padding:4px 12px 4px 4px}.item+.item,.bundle article,.bundle footer{border-top:1px solid var(--line)}
.item{position:relative}.bundle{border:0;margin:0}.bundle summary{padding:12px;margin:0;border-radius:9px}.bundle summary:hover{background:var(--wash)}
.bundle summary::marker{color:var(--muted)}.bundle summary small{margin:3px 0 0 15px}.bundle article{margin-left:16px}.bundle .state{flex:none}
.bundle footer{margin:0;padding:8px 12px}.bundle footer button{color:var(--ink)}.item:has(>.switch) summary{padding-right:58px}
.bundle+.switch{position:absolute;right:12px;top:18px}.switch[aria-checked=mixed]:before{background:radial-gradient(circle at center,white 6px,transparent 7px),#657b9b}
.inspect{border:0;padding:4px;color:var(--muted)}::placeholder{color:var(--muted);opacity:1}
.rule{flex:1;text-align:left;border:none;padding:8px;font-size:13px}.rule b{font-weight:600}.rule small{margin-top:3px}
code,textarea,pre{font:12px/1.6 Consolas,monospace}code,.rule small{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}code{margin-top:4px;color:var(--muted)}
.switch{width:34px;flex:none;border:0;padding:0;background:transparent!important}.switch:before{content:'';display:block;border-radius:10px;height:18px;background:radial-gradient(circle at 9px 50%,white 6px,transparent 7px),#828892}
.switch[aria-checked=true]:before{background:radial-gradient(circle at 25px 50%,white 6px,transparent 7px),#2169c4}
.empty{padding:18px 12px;background:var(--tint);border-radius:9px;text-align:center}
output{padding:10px 15px;border-top:1px solid var(--line)}output:empty{display:none}
label,summary,dt{display:block;font-weight:600;margin:16px 0 5px}summary{display:list-item}details{margin-top:16px;border-top:1px solid var(--line)}
textarea{resize:vertical;min-height:92px;display:block}form small,main>p{margin-top:7px}footer{justify-content:flex-end;margin-top:20px;flex-wrap:wrap}dd{margin:0;white-space:pre-wrap}pre{white-space:pre-wrap;padding:10px;background:var(--tint);border-radius:8px;margin:0}
`
function node(parent,tag,text='',className='') {
  const el=document.createElement(tag)
  el.className=className
  el.textContent=text
  parent.append(el)
  return el
}
function button(parent,text,click,style) {
  const el=node(parent,'button',text,style)
  el.type='button'
  el.onclick=click
  return el
}
function panel(ctx,target) {
  const host=node(target,'section')
  host.dataset.ekdpOwned=''
  host.lang='zh-CN'
  const root=host.attachShadow({mode:'open'})
  const theme=t=>{host.style.colorScheme=t?.scheme==='dark'?'dark':'light'}
  theme(ctx.ui.theme())
  const watch=ctx.ui.onThemeChange?.(theme)
  node(root,'style',styles)
  const shell=node(root,'div','','shell'),head=node(shell,'header'),main=node(shell,'main'),status=node(shell,'output')
  status.setAttribute('role','status')
  const controller=new AbortController(), {signal}=controller
  const store=hookStore(ctx,async()=>{
    try { return await coreRequest(ctx,signal,'check') }
    catch (err) {
      if (err instanceof Issue) throw err
      throw new Issue('无法核对磁盘配置。请启用公共增强核心 1.9 后重试。')
    }
  })
  let rows=[], groups=[], warnings=[], query='', ready=false, busy=false, scroll=0
  function say(text='',error=false) {
    status.textContent=text
    status.className=error?'error':''
  }
  function page(title,source='本机 · 用户') {
    head.replaceChildren()
    main.replaceChildren()
    main.scrollTop=0
    node(head,'h2',title,'grow')
    node(head,'small',source)
    say()
  }
  let labels=new Map(),commands=[]
  const expanded=new Set()
  function regroup(group) {
    page(group?'编辑分组':'新建分组','仅更改列表')
    const form=node(main,'form','','organize')
    node(form,'label','分组名称').htmlFor='group-name'
    const name=node(form,'input')
    name.id='group-name'; name.required=true; name.maxLength=60; name.value=group?.name || ''
    node(form,'p','勾选属于同一个插件的钩子。分组保存在本机，启停状态和实际命令保持原样。')
    const choices=new Map()
    for (const {rule} of rows) {
      const key=signature(rule)
      if (pluginOwner(rule,commands) || (labels.has(key) && labels.get(key)!==group?.name) || choices.has(key)) continue
      const label=node(form,'label','','choice')
      const input=node(label,'input')
      input.type='checkbox';input.checked=labels.has(key)
      choices.set(key,input)
      const text=node(label,'span',events[rule.event]?.[0] || rule.event)
      node(text,'code',rule.command).title=rule.command
    }
    async function apply(remove) {
      if (busy) return
      const title=name.value.trim()
      const selected=[...choices].filter(([,el])=>el.checked)
      if (!remove && (!title || selected.length<2)) return say('请填写分组名称并至少选择两条不同的规则。',true)
      if (!remove && title!==group?.name && [...labels.values()].includes(title)) return say('分组名称已存在，请换一个。',true)
      busy=form.inert=true
      try {
        const next=new Map(labels)
        for (const key of choices.keys()) next.delete(key)
        if (!remove) for (const [key] of selected) next.set(key,title)
        ensure(signature(await store.read())===signature(rows),changed)
        signal.throwIfAborted()
        labels=await saveLabels(ctx,rows,labels,next)
        query='';list()
      } catch (error) { say(error instanceof Issue?error.message:'分组保存失败，请刷新后重试。',true) }
      finally {busy=form.inert=false}
    }
    const actions=node(form,'footer')
    if (group) button(actions,'解散分组',()=>apply(true))
    button(actions,'取消',list)
    button(actions,'保存分组',null,'primary').type='submit'
    form.onsubmit=e=>{e.preventDefault();apply(false)}
    name.focus()
  }
  async function manage(group) {
    const name=group.id+'.open'
    try {
      const commands=await ctx.commands?.list()
      if (!commands?.some(cmd=>cmd.name===name && cmd.pluginId===group.id)) {
        say(`请从右侧「可打开」进入「${group.name}」。更新两个插件并允许命令权限后即可直达。`,true)
        return
      }
      if (!signal.aborted) await ctx.commands.invoke(name)
    } catch { say(`打开失败，请确认「${group.name}」已启用，或从右侧「可打开」进入。`,true) }
  }
  function list() {
    page('钩子')
    const count=node(head,'small')
    const bar=node(main,'div','','bar')
    const search=node(bar,'input')
    search.type='search'
    search.setAttribute('aria-label','搜索钩子')
    search.placeholder='搜索事件、命令或插件'
    search.value=query
    const installed=groupRules(rows,labels,commands)
    button(bar,'刷新',load)
    if (new Set(installed.filter(g=>!g.id).map(g=>signature(g.members[0].rule))).size>1) button(bar,'分组',()=>regroup())
    button(bar,'＋ 新建',()=>edit(-1),'primary').disabled=!ready
    for (const text of warnings) node(main,'p',text,'error')
    const body=node(main,'div')
    const plugins=groups.filter(g=>g.hooks.length).map(g=>({...g,readonly:true,members:g.hooks.map(rule=>({rule,enabled:g.enabled}))}))
    const total=installed.length+plugins.length
    function draw() {
      body.replaceChildren()
      const term=query.trim().toLowerCase()
      let shown=0
      function section(name,items) {
        const found=items.filter(g=>g.members.some(({rule:r})=>[name,g.name,g.id,r.event,events[r.event]?.[0],r.matcher,r.command].join(' ').toLowerCase().includes(term)))
        if (!found.length && (term || !ready || items===plugins)) return
        shown+=found.length
        const title=node(body,'h3',name)
        node(title,'small',String(found.length),'grow')
        if (!found.length) node(body,'p','还没有个人钩子。点击「新建」添加第一条规则。','empty')
        const box=node(body,'div','','group')
        for (const g of found) {
          const line=node(box,g.id?'div':'article','','item')
          let parent=line
          const repeats=new Set(g.members.map(row=>row.rule.event)).size<g.members.length
          if (g.id) {
            const key=(g.readonly?'native:':'managed:')+g.id
            parent=node(line,'details','','bundle')
            parent.open=!!term || expanded.has(key)
            parent.ontoggle=()=>{
              if (!term && parent.isConnected) parent.open?expanded.add(key):expanded.delete(key)
            }
            const summary=node(parent,'summary')
            node(summary,'b',g.name)
            const info=g.readonly?`插件已${g.enabled?'启用':'停用'} · 只读`:g.conflict?'规则冲突，请核对设置':g.summary
            node(summary,'small',`${info} · ${g.members.length} ${repeats?'条规则':'个事件'}`)
          }
          for (const row of g.members) {
            const {rule,enabled}=row,index=rows.indexOf(row)
            const item=g.id?node(parent,'article'):line
            const open=button(item,'',()=>{
              scroll=main.scrollTop
              if (g.readonly) detail(g,rule)
              else edit(index)
            },'rule')
            open.title=g.readonly?'查看钩子详情':'编辑钩子'
            const label=events[rule.event]?.[0]
            if (g.id) {
              node(open,'span',label || rule.event)
              node(open,'small',rule.event)
              if (repeats) node(open,'code',[rule.matcher,rule.command].filter(Boolean).join(' · ')).title=rule.command
              if (g.readonly) button(item,'查看',open.onclick,'inspect')
              else node(item,'small',enabled?'已启用':'已停用','state')
            } else {
              node(open,'b',rule.event)
              node(open,'small',[label,rule.matcher || '全部匹配'].filter(Boolean).join(' · '))
              node(open,'code',rule.command).title=rule.command
            }
          }
          if (g.readonly) continue
          if (g.manual) button(node(parent,'footer'),'编辑分组',()=>regroup(g))
          else if (g.id===budgetId || (g.id && commands.some(c=>c.pluginId===g.id && c.name===g.id+'.open'))) {
            button(node(parent,'footer'),'管理设置',()=>manage(g))
          }
          const on=g.members.filter(row=>row.enabled).length
          const mixed=on>0 && on<g.members.length
          const toggle=button(line,'',()=>{
            scroll=main.scrollTop
            const row=g.members[0]
            save(g.id?toggleGroup(rows,g):rows.with(rows.indexOf(row),{...row,enabled:!row.enabled}))
          },'switch')
          toggle.disabled=!!g.conflict
          toggle.setAttribute('role',mixed?'checkbox':'switch')
          toggle.setAttribute('aria-checked',mixed?'mixed':String(!!on))
          toggle.setAttribute('aria-label',g.name || `${g.members[0].rule.event} 第 ${rows.indexOf(g.members[0])+1} 条`)
          toggle.title=mixed?`已启用 ${on} 项，点击全部启用`:on?'停用':'启用'
        }
      }
      section('已安装',installed)
      section('插件提供',plugins)
      count.textContent=term?`${shown} / ${total} 项`:`共 ${total} 项`
      if (!shown && term) node(body,'p','没有匹配的钩子，请换个关键词。','empty')
    }
    search.oninput=()=>{query=search.value;draw()}
    draw()
    main.scrollTop=scroll
  }
  function detail(plugin,rule) {
    page('钩子详情','插件 · 只读')
    const dl=node(main,'dl')
    for (const [label,value] of [['来源',`${plugin.name}（${plugin.id}）`],['插件状态',plugin.enabled?'已启用':'已停用'],['事件',rule.event],['匹配条件',rule.matcher || '全部匹配'],['超时时间',`${rule.timeout??30} 秒`]]) {
      node(dl,'dt',label);node(dl,'dd',value)
    }
    node(main,'b','Shell 命令')
    node(main,'pre',rule.command)
    button(node(main,'footer'),'返回列表',list).focus()
  }
  async function load() {
    if (busy) return
    busy=true
    page('钩子')
    say('正在读取本机钩子…')
    const [user,plugins,registry]=await Promise.allSettled([store.read(),coreRequest(ctx,signal,'catalog'),ctx.commands?.list()])
    if (signal.aborted) return
    ready=user.status==='fulfilled'
    rows=ready?user.value:[]
    groups=plugins.value?.groups??[]
    commands=registry.value || []
    warnings=[...(plugins.value?.warnings??[])]
    if (registry.status==='rejected') warnings.push('读取插件设置入口失败，请刷新。')
    try { labels=await readLabels(ctx,rows) }
    catch { ready=false; rows=[]; warnings.push('分组读取失败，请检查存储权限后刷新。') }
    if (signal.aborted) return
    if (user.status==='rejected') warnings.unshift(user.reason instanceof Issue?user.reason.message:'读取用户配置失败，请检查插件授权后刷新。')
    if (plugins.status==='rejected') warnings.push(plugins.reason instanceof Issue?plugins.reason.message:'插件清单暂不可用，请启用公共增强核心 1.9 后刷新。')
    busy=false
    list()
  }
  async function save(next,index=-1) {
    if (busy || signal.aborted) return
    busy=shell.inert=true
    say('正在保存…')
    try {
      const previous=rows
      const live=signature(active(next))!==signature(active(rows))
      const updated=editedLabels(labels,previous,next,index)
      await checkLabels(ctx,rows,labels)
      signal.throwIfAborted()
      rows=await store.save(rows,next)
      if (signal.aborted) return
      if (updated!==labels) {
        try { labels=await saveLabels(ctx,previous,labels,updated,rows) }
        catch { throw new Issue('钩子已保存，分组更新失败，请刷新核对。') }
      }
      query=''
      list()
      say(live?'已保存，下次匹配事件时生效。':'已更新停用记录。')
    } catch (e) { say(e instanceof Issue?e.message:'保存结果未确认，请刷新核对配置和插件权限。',true) }
    finally {busy=shell.inert=false}
  }
  function edit(index) {
    const existing=rows[index], rule=existing?.rule ?? {event:'PreToolUse'}
    page(existing?'编辑钩子':'新建钩子')
    node(main,'p',existing && !existing.enabled?'此规则已停用，保存后仍保持停用。':'事件匹配时，Kimi Code 会在本机项目目录执行命令。')
    const form=node(main,'form')
    function field(parent,label,id,tag='input') {
      node(parent,'label',label).htmlFor=id
      const el=node(parent,tag)
      el.name=el.id=id
      el.spellcheck=false
      el.autocomplete='off'
      return el
    }
    const event=field(form,'事件','event','select')
    for (const [name,[text]] of Object.entries(events)) node(event,'option',`${name} · ${text}`).value=name
    event.value=rule.event
    event.required=true
    const matcher=field(form,'匹配条件（可选）','matcher')
    matcher.value=rule.matcher??''
    const hint=node(form,'small')
    hint.id='match-help'
    matcher.setAttribute('aria-describedby',hint.id)
    event.onchange=()=>{
      const [,subject,example]=events[event.value]??[]
      matcher.placeholder=example?`例如 ${example}`:'留空即可'
      hint.textContent=subject?`用正则表达式匹配${subject}，留空匹配全部。`:'此事件的匹配目标为空字符串，建议留空。'
    }
    event.onchange()
    const command=field(form,'Shell 命令','command','textarea')
    command.required=true
    command.placeholder='例如 node "C:/hooks/check.mjs"'
    command.value=rule.command??''
    node(form,'small','命令通过标准输入接收事件数据。仅填写你信任的命令。')
    const advanced=node(form,'details')
    node(advanced,'summary','高级设置')
    advanced.open=rule.timeout!==undefined
    const timeout=field(advanced,'超时时间（秒）','timeout')
    Object.assign(timeout,{type:'number',min:'1',max:'600',step:'1',placeholder:'30',value:rule.timeout??''})
    timeout.oninvalid=()=>{advanced.open=true}
    node(advanced,'small','可填 1 至 600 的整数，留空默认 30 秒。')
    const actions=node(form,'footer')
    function buttons(confirm=false) {
      actions.replaceChildren()
      if (confirm) {
        node(actions,'span','删除这条钩子？','grow')
        button(actions,'取消',()=>buttons()).focus()
        button(actions,'确认删除',()=>save(rows.toSpliced(index,1),index),'error')
        return
      }
      if (existing) button(actions,'删除',()=>buttons(true),'error')
      node(actions,'span','','grow')
      button(actions,'取消',list)
      button(actions,'保存',null,'primary').type='submit'
    }
    buttons()
    form.oninput=()=>{ if (status.classList.contains('error')) say() }
    form.onsubmit=e=>{
      e.preventDefault()
      if (!actions.querySelector('[type=submit]')) return
      const value={...rule,event:event.value,command:command.value}
      if (matcher.value) value.matcher=matcher.value
      else delete value.matcher
      if (timeout.value) value.timeout=timeout.valueAsNumber
      else delete value.timeout
      try { validate(value) } catch (error) {
        say(error.message,true)
        if (!command.value.trim()) command.focus()
        else matcher.focus()
        return
      }
      const row={rule:value,enabled:existing?.enabled??true}
      save(existing?rows.with(index,row):[...rows,row],existing?index:rows.length)
    }
    event.focus()
  }
  load()
  return ()=>{controller.abort();watch?.dispose();host.remove()}
}

export function activate(ctx) {
  const title='钩子'
  const view=ctx.rightPanel.mount({title,width:420,render:target=>panel(ctx,target)})
  const entry=ctx.entry.add({id:'open',title,icon:'M12 8a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm0 0v14M4 14v3l-2-2m2 2q8 10 16 0m0-3v3l2-2M8 11h8',open:()=>view.open()})
  ctx.onDispose(()=>{entry.dispose();view.dispose()})
}
