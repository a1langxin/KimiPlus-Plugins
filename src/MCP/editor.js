function field(parent,title,name,type='text',placeholder='',short=false) {
  const group=node(parent,'div','',short?'field short':'field')
  const label=node(group,'label',title)
  const el=node(group,['select','textarea'].includes(type)?type:'input')
  if (el.tagName==='INPUT') el.type=type
  el.id=el.name=label.htmlFor=name
  el.placeholder=placeholder;el.autocomplete='off';el.spellcheck=false;el.autocapitalize='none'
  el.setAttribute('aria-invalid','false')
  return el
}
function editor(page,files,scope,row,commit,cancel) {
  const head=node(page,'header'), title=node(head,'div')
  node(title,'h2',row?'编辑 MCP 服务器':'新建 MCP 服务器').id='title'
  node(title,'p',row?'修改配置后保存，返回服务器列表。':'填写新的 MCP 配置，保存后返回列表。')
  const modes=node(head,'div','','segment')
  const simple=button(modes,'表单',()=>switchTo(false)), advanced=button(modes,'JSON',()=>switchTo(true))
  const form=node(page,'form');form.method='post';form.setAttribute('aria-labelledby','title');form.noValidate=true
  const bar=node(form,'div','','bar scopebar');node(bar,'span','作用域')
  const target=scopeSelect(bar,files,scope,row?null:()=>updateLabel())
  const fields=node(form,'div'), raw=node(form,'div','','fields json')
  const name=field(fields,'名称 *','name','text','my-mcp-server',true)
  name.required=true;name.readOnly=!!row
  const type=field(fields,'类型','type','select','',true)
  for (const [id,text] of [['stdio','stdio（本地命令）'],['http','HTTP'],['sse','SSE（Server-Sent Events）']]) node(type,'option',text).value=id
  const timeout=field(fields,'连接超时（毫秒）','timeout','number','30000',true)
  timeout.min='1';timeout.max='2147483647';timeout.step='1'
  const protocol=field(fields,'协议版本','protocol','select','',true)
  node(protocol,'option','自动（由 Kimi 协商）');protocol.disabled=true
  const share=node(fields,'label','','bar muted'), box=node(share,'input','','switch')
  box.type='checkbox';box.name='share';box.disabled=true;share.append('同项目会话共用进程（不可用）')
  node(fields,'small','当前版本的 Kimi 暂未提供此设置。')
  const remote=node(fields,'div','','fields'),local=node(fields,'div','','fields')
  const url=field(remote,'URL *','url','url','https://mcp.example.com/mcp')
  url.required=true;url.pattern='[Hh][Tt][Tt][Pp][Ss]?://.+'
  const command=field(local,'命令 *','command','text','npx');command.required=true
  const args=field(local,'参数（空格分隔，含空格时加引号）','args','text','-y @modelcontextprotocol/server-memory')
  function dictionary(parent,label,key,example) {
    const section=node(parent,'details');section.open=true
    node(section,'summary',label+'（可选）')
    const el=field(section,label,key,'textarea',pretty(example));el.rows=3
    el.setAttribute('aria-label',label)
    return el
  }
  const headers=dictionary(remote,'请求头','headers',{Authorization:'Bearer your_token'})
  const env=dictionary(local,'环境变量','env',{MY_API_KEY:'your-key'})
  const body=field(raw,'完整配置 *','json','textarea');body.required=true;body.rows=9
  node(raw,'p','支持直接粘贴 {"服务名": {...}} 或 {"mcpServers": {"服务名": {...}}}。')
  if (row && JSON.stringify(row.config).includes(mask)) node(form,'p','已隐藏的值会原样保留。修改对应值即可替换，删除键会移除原值。')
  const error=node(form,'output','','danger');error.id='error';error.setAttribute('role','status')
  const foot=node(form,'footer'), save=node(foot,'button','保存','primary');save.type='submit'
  button(foot,'取消',cancel,'plain')
  let rawMode=false,extra={},invalid
  function updateLabel() { save.textContent=target.value==='file' && !files.file.handle?'导出配置':'保存' }
  function clear() {
    error.textContent=''
    if (invalid) { invalid.setAttribute('aria-invalid','false');invalid.removeAttribute('aria-describedby');invalid=null }
  }
  function report(e,el) {
    clear();error.textContent=message(e);invalid=el
    el.setAttribute('aria-invalid','true');el.setAttribute('aria-describedby','error')
    const section=el.closest('details');if (section) section.open=true
    el.focus()
  }
  form.oninput=clear
  function showType() { local.hidden=type.value!=='stdio';remote.hidden=!local.hidden }
  type.onchange=showType
  function fill(id,c) {
    const {transport,url:address,command:cmd,args:argv,env:vars,headers:hdr,startupTimeoutMs,...rest}=c
    extra=rest
    name.value=id;type.value=kindOf(c);timeout.value=startupTimeoutMs ?? ''
    url.value=address ?? '';command.value=cmd ?? '';args.value=formatArgs(argv || [])
    env.value=vars?pretty(vars):'';headers.value=hdr?pretty(hdr):''
    showType()
  }
  function collect(final) {
    const endpoint=local.hidden?url:command, pairs=local.hidden?headers:env
    let at=timeout
    function formEntries() {
      ensure(timeout.validity.valid,timeoutError)
      const c={...extra,type:type.value}
      if (timeout.value) c.startupTimeoutMs=timeout.valueAsNumber
      for (const key of incompatibleFields(type.value)) delete c[key]
      c[endpoint.name]=endpoint.value.trim()
      at=args
      if (!local.hidden && args.value.trim()) c.args=parseArgs(args.value)
      at=pairs
      if (pairs.value.trim()) c[pairs.name]=json(pairs.value,local.hidden?'请求头':'环境变量')
      return {[name.value.trim()]:c}
    }
    try {
      const entries=rawMode?jsonEntries(body.value,row?.name):formEntries()
      const existing=final?files[target.value].rows:null
      for (const [id,config] of Object.entries(entries)) {
        at=name
        validateName(id,row?.name,existing)
        at=pairs
        entries[id]=normalize(config)
        at=endpoint
        if (final) validateEndpoint(entries[id])
      }
      return entries
    } catch(e) { report(e,rawMode?body:at) }
  }
  function display(rawValue) {
    rawMode=fields.hidden=rawValue;raw.hidden=!rawValue
    simple.setAttribute('aria-pressed',String(!rawValue));advanced.setAttribute('aria-pressed',String(rawValue))
  }
  function switchTo(next) {
    if (next===rawMode) return
    clear()
    const entries=collect(false);if (!entries) return
    const [[id,c]]=Object.entries(entries)
    if (next) {
      const {transport,...rest}=c
      body.value=pretty({[id]:{type:kindOf(c),...rest}})
    } else {
      if (Object.keys(entries).length!==1) return report(new Issue('表单一次编辑一个服务，多条配置可直接用 JSON 保存。'),body)
      fill(id,c)
    }
    display(next);(next?body:name).focus()
  }
  form.onsubmit=e=>{
    e.preventDefault();clear()
    const entries=collect(true);if (!entries) return
    if (row) {
      const old=row.config, next=entries[row.name]
      const removed=['headers','env'].some(k=>Object.keys(old[k] || {}).some(key=>!Object.hasOwn(next[k] || {},key)))
      const redirected=(old.url!==next.url && (next.headers || next.bearerTokenEnvVar)) || (old.command!==next.command && next.env)
      if (redirected && !confirm('服务目标已更改，确认将请求头或环境变量提供给新目标？')) return
      if (removed && !confirm('这次修改会移除已有的请求头或环境变量，继续保存？')) return
    }
    commit(target.value,{action:'save',entries,name:row?.name},error)
  }
  let id='my-mcp-server',n=2
  while (files[scope].rows.some(r=>r.name===id)) id='my-mcp-server-'+n++
  updateLabel();display(false)
  try { fill(row?.name || id,normalize(row?.config || {url:''})) }
  catch { body.value=pretty({[row.name]:row.config});display(true) }
  if (rawMode) body.focus()
  else if (!row) name.select()
  else type.focus()
}

