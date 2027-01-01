const events = {
  PreToolUse:['工具调用前','工具名','^(Write|Edit|Bash)$'],
  PostToolUse:['工具执行成功后','工具名','^Write$'],
  PostToolUseFailure:['工具执行失败或被阻止后','工具名','^Bash$'],
  PermissionRequest:['等待用户授权前','工具名','^Edit$'],
  PermissionResult:['用户完成授权选择后','工具名','^Bash$'],
  UserPromptSubmit:['用户发送消息时','消息正文','^检查'],
  UserPromptQueued:['消息进入等待队列时','消息正文','^继续'],
  TurnStarted:['新一轮对话开始时','触发来源','^(user|task)$'],
  Stop:['本轮对话完成后'],
  StopFailure:['本轮对话出错后','错误类型','timeout'],
  Interrupt:['用户中断本轮对话时'],
  SessionStart:['新建或恢复会话时','启动方式','^(startup|resume)$'],
  SessionEnd:['退出或归档会话时','结束方式','^(exit|archive)$'],
  SessionHeartbeat:['会话运行期间每 60 秒'],
  SubagentStart:['子智能体开始工作前','子智能体名称','^explore$'],
  SubagentStop:['子智能体成功完成后','子智能体名称','^coder$'],
  TaskStarted:['后台任务开始时','任务类型','^(agent|process|question)$'],
  PreCompact:['压缩上下文前','压缩方式','^(manual|auto)$'],
  PostCompact:['压缩上下文后','压缩方式','^auto$'],
  Notification:['后台任务状态变化时','通知类型','^task\\.completed$']
}

class Issue extends Error {}
function ensure(ok,message) { if (!ok) throw new Issue(message) }
function validate(rule) {
  ensure(rule && Object.hasOwn(events,rule.event),'请选择当前版本支持的事件。')
  ensure(typeof rule.command==='string' && rule.command.trim(),'请输入命令。')
  if (rule.matcher!==undefined) {
    ensure(typeof rule.matcher==='string','匹配条件应为文本。')
    try { new RegExp(rule.matcher) } catch { throw new Issue('匹配条件的正则表达式无效，请检查括号和转义。') }
  }
  const n=rule.timeout
  ensure(n===undefined || (Number.isInteger(n) && n>=1 && n<=600),'超时时间应为 1 到 600 之间的整数。')
}

const signature = rows=>JSON.stringify(rows,(_,value)=>value && typeof value==='object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value)
async function fingerprint(rules) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature(rules)))
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}
const active = rows=>rows.filter(row=>row.enabled).map(row=>row.rule)
const paused = rows=>rows.flatMap(({enabled,rule},index)=>enabled?[]:[{index,rule}])
const changed='钩子已被其他窗口修改，请刷新后重试。'

export function hookStore(ctx,checkDisk) {
  const key='paused-hooks-v1'
  async function read() {
    const [config,state]=await Promise.all([ctx.core.request('config.get',{}),ctx.storage.get(key)])
    ensure(config && !config.warnings?.length,'Kimi Code 配置有警告，请先检查 config.toml，再刷新。')
    const rules=config.hooks===undefined?[]:config.hooks
    ensure(Array.isArray(rules),'钩子配置格式异常，已暂停写入。')
    const rows=rules.map(rule=>({rule,enabled:true}))
    ensure(state==null || Array.isArray(state.paused),'停用记录异常，已暂停写入。')
    let saved=state?.paused ?? []
    if (state?.pending) {
      const hash=await fingerprint(rules)
      if (hash===state.pending.after) saved=state.pending.paused
      else ensure(hash===state.pending.before,'上次切换尚未确认，且配置已有其他修改。已保留停用记录，请先核对配置。')
    }
    ensure(Array.isArray(saved),'无法读取停用记录。')
    for (const {index,rule} of saved) {
      ensure(Number.isSafeInteger(index) && index>=0 && rule,'停用记录异常。')
      rows.splice(index,0,{rule,enabled:false})
    }
    return rows
  }
  async function save(previous,next) {
    for (const row of next) validate(row.rule)
    const before=active(previous), after=active(next)
    const oldPaused=paused(previous), newPaused=paused(next)
    const writeConfig=signature(before)!==signature(after)
    const writeStorage=signature(oldPaused)!==signature(newPaused)
    ensure(signature(await read())===signature(previous),changed)
    if (writeConfig) ensure(signature(await checkDisk())===signature(before),'磁盘钩子与会话配置不一致，请核对配置文件并刷新。')
    if (writeConfig && writeStorage) {
      const pending={before:await fingerprint(before),after:await fingerprint(after),paused:newPaused}
      await ctx.storage.set(key,{paused:oldPaused,pending})
    }
    if (writeConfig) {
      // Keep the recovery record until the backend and the file agree.
      try {
        await ctx.core.request('config.save',{patch:{hooks:after}})
      } catch (error) {
        if (writeStorage && signature(await checkDisk())===signature(before) && signature(await read())===signature(previous)) {
          await ctx.storage.set(key,{paused:oldPaused})
        }
        throw error
      }
      let verified=false
      try { verified=signature(await checkDisk())===signature(after) } catch {}
      ensure(verified,'已提交，但无法确认磁盘配置。请刷新并核对 config.toml。')
      if (writeStorage) ensure(signature(await read())===signature(next),changed)
    }
    if (writeStorage) await ctx.storage.set(key,{paused:newPaused})
    const actual=await read()
    ensure(signature(actual)===signature(next),'保存后读取的规则与预期不一致，请刷新核对。')
    return actual
  }
  return {read,save}
}

async function coreRequest(ctx,signal,action) {
  const name='hooks-local'
  const entry=async()=> (await ctx.core.request('credentials.list',{})).items.find(x=>x.name===name)
  const current=await entry()
  if (!current?.usable) {
    ensure(!current?.stored,'请解锁 KimiCode+ 凭据库后刷新插件列表。')
    signal.throwIfAborted()
    const value=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
    await ctx.core.request('credentials.save',{name,value})
    ensure((await entry())?.usable,'请检查钩子插件的凭据权限。')
  }
  async function send(action) {
    signal.throwIfAborted()
    const response=await ctx.net.fetch('http://127.0.0.1:48177/v1/hooks',{
      method:'POST',credential:name,headers:{'Content-Type':'application/json'},body:JSON.stringify({action})
    },{signal})
    const data=JSON.parse(response.body)
    ensure(response.status===200 && !data.error,data.error || '请更新公共增强核心至 1.9 后刷新。')
    return data.value
  }
  await send('initialize')
  return send(action)
}
const budgetId='kimipp.token-budget-reminder'
const groupKey='manual-hook-groups-v1'

function budgetOwner(rule) {
  const match=/^"%LOCALAPPDATA%\\KimiPlusCore\\budget-hook\.exe" kimi-token-budget-reminder ([1-9]\d*) (\d+) ([01]) ([01])$/.exec(rule.command)
  if (!match || !Number.isSafeInteger(+match[1]) || !Number.isSafeInteger(+match[2])) return
  const allowed=['UserPromptSubmit']
  if (match[3]==='1') allowed.push('PostToolUse','PreCompact','PostCompact')
  if (match[4]==='1') allowed.push('SessionStart')
  if (!allowed.includes(rule.event)) return
  const amount=+match[1]
  const label=amount%10000 ? amount.toLocaleString('zh-CN') : `${amount/10000} 万`
  return {id:budgetId,name:'Token 预算提醒',summary:`每轮 ${label} Token`}
}

function pluginOwner(rule,commands) {
  const budget=budgetOwner(rule)
  if (budget) return budget
  const cmd=rule.command.trim().replaceAll('\\','/')
  if (/[&|<>\r\n;]/.test(cmd)) return
  const declared=/\s--kimipp-plugin=(\S+)$/.exec(cmd)?.[1]
  if (cmd.split('--kimipp-plugin=').length!==(declared?2:1)) return
  const script=/^(?:(?:node|python3?|py|pwsh|powershell|cscript)(?:\.exe)?\s+(?:-file\s+)?)?(?:"([^"]+)"|([^\s"]+))(?:\s|$)/i.exec(cmd)
  const file=script?.[1] || script?.[2] || ''
  const segments=file.split('/')
  if (segments.some((part,index)=>part==='.' || part==='..' || (index>0 && (!part || /[:]|[ .]$/.test(part))))) return
  const roaming=/^(?:%APPDATA%|[a-z]:\/(?:[^/]+\/)+AppData\/Roaming)\/EnhancedKimiDesktop\/plugins\/([^/]+)\/.+/i
  const local=/^(?:%LOCALAPPDATA%|[a-z]:\/(?:[^/]+\/)+AppData\/Local)\/KimiPlusSuite\/kimicode-plus\/data\/plugins\/([^/]+)\/.+/i
  const pathId=(roaming.exec(file) || local.exec(file))?.[1].toLowerCase()
  if (declared && pathId && declared!==pathId) return
  const id=pathId || declared
  if (!id || id===budgetId || !/^[a-z0-9][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9-]{0,31}$/.test(id)) return
  const plugin=commands.find(c=>c.pluginId===id)
  return {id,name:plugin?.pluginName || id,summary:plugin?.pluginName?id:'KimiCode+ 插件'}
}

export function groupRules(rows,labels=new Map(),commands=[]) {
  const items=[], managed=new Map()
  for (const row of rows) {
    const name=labels.get(signature(row.rule))
    const plugin=pluginOwner(row.rule,commands) || (name && {id:'manual:'+name,name,manual:true,summary:'自定义分组'})
    if (!plugin) { items.push({members:[row]});continue }
    if (!managed.has(plugin.id)) {
      const group={...plugin,members:[],superseded:new Set()}
      managed.set(plugin.id,group)
      items.push(group)
    }
    managed.get(plugin.id).members.push(row)
  }
  for (const group of managed.values()) {
    if (group.manual) continue
    const live=active(group.members)
    const current=live[0] || group.members[0].rule
    const budget=group.id===budgetId
    if (budget) group.summary=budgetOwner(current).summary
    const registered=new Set(live.map(signature))
    for (const row of group.members) {
      if (row.enabled || !live.length) continue
      if (registered.has(signature(row.rule)) || (budget && (row.rule.command!==current.command || live.some(r=>r.event===row.rule.event)))) {
        group.superseded.add(row)
      }
    }
    group.members=group.members.filter(row=>!group.superseded.has(row))
    if (budget) {
      const unique=new Set(group.members.map(row=>row.rule.event))
      group.conflict=unique.size!==group.members.length || group.members.some(row=>row.rule.command!==current.command)
    }
  }
  return items
}

export function toggleGroup(rows,group) {
  ensure(!group.conflict,'预算规则存在多个版本，请在「管理设置」中保存设置后刷新。')
  const enabled=group.members.some(row=>!row.enabled)
  const target=new Set(group.members)
  return rows.filter(row=>!group.superseded.has(row)).map(row=>target.has(row)?{...row,enabled}:row)
}

function editedLabels(labels,rows,next,index) {
  if (!labels.size || index<0) return labels
  const oldKey=rows[index] && signature(rows[index].rule)
  const replacement=next.length>=rows.length && next[index].rule
  const key=replacement && signature(replacement)
  if (key===oldKey) return labels
  const name=labels.get(oldKey)
  if (key && (name || labels.has(key))) {
    ensure(!rows.some(row=>signature(row.rule)===key),'相同规则已存在，请避免把不同分组的规则改成完全相同。')
  }
  if (!name) return labels
  const updated=new Map(labels)
  if (!next.some(row=>signature(row.rule)===oldKey)) updated.delete(oldKey)
  if (replacement && !pluginOwner(replacement,[])) updated.set(key,name)
  return updated
}

async function readLabels(ctx,rows) {
  const saved=await ctx.storage.get(groupKey) ?? {}
  ensure(saved && typeof saved==='object' && !Array.isArray(saved) && Object.values(saved).every(n=>typeof n==='string'),'自定义分组记录异常，请检查插件存储。')
  const labels=new Map()
  if (Object.keys(saved).length) await Promise.all(rows.map(async ({rule})=>{
    const name=saved[await fingerprint(rule)]
    if (name) labels.set(signature(rule),name)
  }))
  return labels
}

async function checkLabels(ctx,rows,previous) {
  const current=await readLabels(ctx,rows)
  ensure(current.size===previous.size && [...current].every(([key,value])=>previous.get(key)===value),changed)
}

async function saveLabels(ctx,rows,previous,next,after=rows) {
  const data={}
  for (const {rule} of after) {
    const name=next.get(signature(rule))
    if (name) data[await fingerprint(rule)]=name
  }
  await checkLabels(ctx,rows,previous)
  await ctx.storage.set(groupKey,data)
  await checkLabels(ctx,after,next)
  return next
}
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
