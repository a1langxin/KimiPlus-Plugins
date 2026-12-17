const object = v=>!!v && typeof v==='object' && !Array.isArray(v)
const pretty = value=>JSON.stringify(value,null,2)
const mask = '••••••（保留原值）'
const offline = '请依次双击公共增强核心的「停用公共核心.vbs」和「启用公共核心.vbs」，再刷新。'
class Issue extends Error {}
function ensure(ok,message) { if (!ok) throw new Issue(message) }
function message(error) { return error instanceof Issue?error.message:'操作失败，请检查权限并刷新。' }
function bridge(ctx,signal) {
  const name='mcp-local'
  let pending
  async function send(action,params={}) {
    signal.throwIfAborted()
    let response,data
    try {
      response=await ctx.net.fetch('http://127.0.0.1:48177/v1/mcp',{method:'POST',credential:name,headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...params})},{signal})
      data=JSON.parse(response.body)
    } catch { throw new Issue(offline) }
    ensure(response.status!==401,offline)
    ensure(response.status===200 && !data.error,data.error || offline)
    return data.value
  }
  async function initialize() {
    const entry=async()=> (await ctx.core.request('credentials.list',{})).items.find(x=>x.name===name)
    const current=await entry()
    if (!current?.usable) {
      ensure(!current?.stored,'请先解锁 KimiCode+ 凭据库。')
      const value=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
      signal.throwIfAborted()
      await ctx.core.request('credentials.save',{name,value})
      ensure((await entry())?.usable,'请检查 MCP 管理的凭据权限。')
    }
    ensure(/^1\.(?:[5-9]|\d{2,})\./.test(await send('initialize')),'MCP 管理需要公共增强核心 1.5 或更高版本。'+offline)
  }
  return async(action,params)=>{
    pending??=initialize().finally(()=>{pending=null})
    await pending
    if (action) return send(action,params)
  }
}
function context(ctx) {
  const sessionId=ctx.activeSessionId() || ''
  const {pinia,wid,trusted}=desktop(sessionId)
  return {pinia,sessionId,trusted,key:JSON.stringify([sessionId,wid,trusted])}
}
async function projectFor(ctx,{trusted,sessionId},signal) {
  if (!sessionId || !trusted) return
  const view=await ctx.core.request('sessions.view',{id:sessionId},{signal})
  const s=view?.session ?? view
  if (s?.cwd && !isRemote(s)) return {sessionId,cwd:s.cwd}
}
async function pluginCatalog(api) {
  if (!api?.listPlugins) return []
  const plugins=await api.listPlugins()
  const lists=await Promise.all(plugins.filter(p=>p.mcpServerCount!==0).map(async p=>{
    try {
      const {mcpServers}=await api.getPluginInfo(p.id,'zh-CN')
      return mcpServers.map(s=>({id:s.runtimeName || `plugin-${p.id}:${s.name}`,name:s.name,alias:s.displayName,
        group:p.displayName || p.id,plugin:p.id,icon:s.iconUrl,enabled:p.enabled!==false && s.enabled!==false}))
    } catch { console.warn('[MCP 管理] 无法读取插件详情',p.id);return [] }
  }))
  return lists.flat()
}
async function runtimeServers(ctx,project,signal) {
  const response=await ctx.core.request('mcp.servers',project?{cwd:project.cwd}:{},{signal})
  const list=response?.servers ?? response?.items ?? response
  ensure(Array.isArray(list),'无法读取宿主服务。')
  return list
}
async function readServices(ctx,rpc,current,signal) {
  const user=rpc('list',{scope:'user'})
  const client=desktopClient(current.pinia).then(({api})=>api).catch(()=>{
    console.warn('[MCP 管理] 桌面接口不可用，使用宿主服务列表。')
  })
  const catalog=client.then(pluginCatalog).catch(()=>{
    console.warn('[MCP 管理] 插件列表读取失败，使用宿主服务列表。')
    return []
  })
  const project=projectFor(ctx,current,signal).catch(()=>null)
  const host=project.then(p=>runtimeServers(ctx,p,signal))
  const folder=project.then(p=>p && rpc('list',{scope:'project',...p}))
  const session=sessionTools(ctx,current.sessionId,signal).catch(()=>undefined)
  const lists=Promise.allSettled([user,folder,host])
  const [[personal,local,live],plugins,tools,dir,api]=await Promise.all([lists,catalog,session,project,client])
  const files={}
  if (personal.status==='fulfilled') files.user=personal.value
  if (local.value) files.project=local.value
  const errors=[personal,local].filter(r=>r.status==='rejected').map(r=>message(r.reason))
  const warnings=[...new Set(errors)]
  if (live.status==='rejected') warnings.push('无法读取宿主服务，请检查会话权限后刷新。')
  return {files,warnings,servers:live.value || [],project:dir,plugins,api,tools}
}
function groupsFor(files,scope,servers,plugins) {
  const groups=new Map()
  const identities=servers.map(s=>[s?.name || s?.id || s?.serverName || s?.server_name,s])
  const live=new Map(identities.filter(([id])=>typeof id==='string' && id))
  const localNames=new Set(Object.values(files).flatMap(file=>file.rows.map(row=>row.name)))
  const locals=(files[scope]?.rows || []).map(({name,config})=>{
    const overridden=scope==='user' && files.project?.rows.some(r=>r.name===name)
    return {id:name,name,config,enabled:config.enabled!==false,local:true,overridden,live:overridden?null:live.get(name)}
  })
  const add=(key,row)=>{
    if (!groups.has(key)) groups.set(key,{title:row.group,rows:[]})
    groups.get(key).rows.push(row)
  }
  for (const p of plugins) {
    const id=[p.id,`plugin-${p.plugin}:${p.name}`,`${p.plugin}:${p.name}`].find(id=>live.has(id)) || p.id
    add(p.plugin,{...p,id,live:live.get(id)})
    live.delete(id)
  }
  for (const [id,s] of live) {
    if (localNames.has(id)) continue
    const match=/^plugin[-:]([^:]+):(.+)$/.exec(id)
    const plugin=s.plugin?.id || match?.[1]
    const group=s.plugin?.displayName || s.plugin?.display_name || s.plugin?.name || plugin || '其他宿主服务'
    const row={id,name:match?.[2] || id,group,plugin,live:s,enabled:(s.config?.enabled ?? s.enabled)!==false}
    if (plugin || !files[scope] || !/^(project|user)$/i.test(s.origin || s.scope)) add(plugin || null,row)
  }
  return [{title:'已安装',rows:locals},...groups.values()]
}
async function sessionTools(ctx,sessionId,signal) {
  if (!sessionId || location.pathname.startsWith('/devices/')) return
  return sessionToolIndex(await ctx.core.request('tools.list',{sessionId},{signal}))
}
function failureReason(value) {
  const text=String(value || '')
  if (/401|403|unauthori[sz]ed|forbidden|needs.auth|authentication/i.test(text)) return '认证失败，请检查授权或请求头'
  if (/429|rate.limit/i.test(text)) return '请求过于频繁，请稍后重试'
  if (/timeout|timed out|超时/i.test(text)) return '连接超时，请检查网络或超时设置'
  if (/ENOTFOUND|EAI_AGAIN/i.test(text)) return '域名解析失败，请检查服务地址'
  if (/ECONNREFUSED|connection refused/i.test(text)) return '连接被拒绝，请检查地址与端口'
  if (/ENOENT|spawn|not executable/i.test(text)) return '无法启动本机程序，请检查命令和路径'
  if (/certificate|TLS|SSL/i.test(text)) return '安全连接失败，请检查服务证书'
  if (/404|not found|unknown server/i.test(text)) return '未找到服务，请检查名称和地址'
  if (/shared by multiple/i.test(text)) return '有多个同名服务，请检查配置'
  if (/protocol|handshake|initialize/i.test(text)) return 'MCP 握手失败，请核对连接类型'
  const code=text.match(/\b[45]\d\d\b/)?.[0]
  return code?'服务返回 HTTP '+code:'连接失败，请检查服务配置和网络'
}
async function probeServer(ctx,api,row,project,signal,known) {
  const input={name:row.id,...(project?{cwd:project.cwd}:{})}
  const info=await ctx.core.request('runtime.info',{},{signal})
  ensure(info?.capabilities?.includes('mcp:probe'),'请授予 MCP 管理连接测试权限。')
  signal.throwIfAborted()
  const http=api?.deviceApi?.()?.http
  const timeoutMs=Math.min(120000,(row.config?.startupTimeoutMs || 30000)+5000)
  const result=typeof http?.post==='function'
    ?await http.post('/mcp/servers:test',input,{signal,timeoutMs})
    :await ctx.core.request('mcp.test',input,{signal})
  return probeResult(result?.data ?? result,known)
}
function statusOf(row) {
  const s=row.live
  if (!row.enabled) return ['off','已停用']
  if (row.overridden) return ['off','当前项目的同名配置优先']
  if (row.probe) return [row.probe.state,row.probe.label]
  const state=s?.status || s?.state || s?.connection_state || s?.connectionState
  if (!row.local && (s?.enabled===false || s?.config?.enabled===false || state==='disabled')) return ['off','宿主已停用']
  if (s?.error || /^(error|failed|timeout|disconnected|unhealthy)$/i.test(state)) return ['bad','连接失败']
  if (/^(starting|connecting|pending)$/i.test(state)) return ['pending','连接中']
  if (s?.connected===true || /^(ok|connected|ready|running|online|healthy)$/i.test(state)) return ['ok','已连接']
  return ['ok','已启用']
}
function summary(c) {
  if (c.command) {
    const args=Array.isArray(c.args)?c.args:[]
    const script=/^(?:[a-z]:[\\/]|\.\.?[\\/]|\/)[^?&#]*\.(?:[cm]?js|py|exe|cmd|bat)$/i
    const option=/^(?:-y|--yes|--mcp|\/c|npx|node|@?[\w.-]+\/[\w.-]+(?:@[\w.-]+)?)$/i
    const hidden=args.findIndex(arg=>!script.test(arg) && !option.test(arg))
    const safe=hidden<0?args:[...args.slice(0,hidden),'…']
    return ['stdio ·',c.command,...safe].join(' ')
  }
  try {
    const u=new URL(c.url)
    const path=/^\/(?:(?:api|v\d+|services|tools|rpc)\/)*(mcp|sse|events|stream)?\/?$/i.test(u.pathname)?u.pathname:'/…'
    return (c.transport || c.type || 'http')+' · '+u.origin+path
  } catch { return '请检查配置' }
}
function manualFile(data,handle,source) {
  const list=()=>({rows:Object.entries(data.mcpServers).map(([name,config])=>({name,config})),handle,save})
  async function save({action,name,entries,enabled},alive) {
    const next={...data,mcpServers:{...data.mcpServers,...entries}}
    if (action==='remove') delete next.mcpServers[name]
    if (action==='toggle') next.mcpServers[name]={...next.mcpServers[name],enabled}
    const text=pretty(next)+'\n'
    ensure(new Blob([text]).size<=2097152,'配置超过 2 MB。')
    if (handle) {
      ensure(await handle.requestPermission({mode:'readwrite'})==='granted','请允许写入所选文件。')
      ensure(await (await handle.getFile()).text()===source,'文件已改变，请重新打开。')
      if (!alive()) return
      const stream=await handle.createWritable()
      try { await stream.write(text);await stream.close() } catch(e) { await stream.abort().catch(()=>{});throw e }
      ensure(await (await handle.getFile()).text()===text,'保存后核对失败。')
    } else {
      if (!confirm('导出完整 mcp.json？文件可能包含请求头和环境变量。')) return
      const a=document.createElement('a')
      a.href=URL.createObjectURL(new Blob([text],{type:'application/json'}));a.download='mcp.json';a.click()
      setTimeout(()=>URL.revokeObjectURL(a.href),3000)
    }
    data=next;source=text
    return list()
  }
  return list()
}

