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
  const pinia=document.querySelector('#app')?.__vue_app__?.config?.globalProperties?.$pinia
  const work=pinia?._s.get('kimi.workspaces'), wid=work?.activeWorkspaceId
  const sessionId=ctx.activeSessionId() || ''
  const trusted=!!(sessionId && wid && work.isLocalWorkspace && work.trustByWorkspaceId?.[wid]===true && !location.pathname.startsWith('/devices/'))
  return {pinia,sessionId,trusted,key:JSON.stringify([sessionId,wid,trusted])}
}
async function projectFor(ctx,scope,signal) {
  if (!scope.trusted) return
  const {sessionId}=scope
  const view=await ctx.core.request('sessions.view',{id:sessionId},{signal})
  const s=view?.session ?? view
  if (s?.cwd && !s.hostId && !s.host_id && !s.remoteHostId) return {sessionId,cwd:s.cwd}
}
async function desktopClient(pinia) {
  const link=document.querySelector('link[rel="modulepreload"][href*="/CreateDecisionCard."]')
  if (!pinia || !link || new URL(link.href).origin!==location.origin) return
  const module=await import(link.href)
  if (module.ce===pinia && typeof module.cg==='function') return module.cg()
}
async function pluginCatalog(api) {
  if (!api?.listPlugins) return []
  const plugins=await api.listPlugins()
  const lists=await Promise.all(plugins.filter(p=>p.mcpServerCount!==0).map(async p=>{
    try {
      const {mcpServers}=await api.getPluginInfo(p.id,'zh-CN')
      return mcpServers.map(s=>({id:s.runtimeName || `plugin-${p.id}:${s.name}`,name:s.name,alias:s.displayName,
        group:p.displayName || p.id,plugin:p.id,icon:s.iconUrl,enabled:p.enabled!==false && s.enabled!==false}))
    } catch { return [] }
  }))
  return lists.flat()
}
function groupsFor(files,scope,servers,plugins) {
  const groups=new Map(), live=new Map(), localNames=new Set()
  for (const s of servers) {
    const id=s?.name || s?.id || s?.serverName || s?.server_name
    if (typeof id==='string' && id) live.set(id,s)
  }
  for (const file of Object.values(files)) for (const row of file.rows) localNames.add(row.name)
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
const toolId=name=>name.replace(/[^a-zA-Z0-9_-]/g,'_').replace(/_+/g,'_')
async function sessionTools(ctx,sessionId,signal) {
  if (!sessionId || location.pathname.startsWith('/devices/')) return
  const result=await ctx.core.request('tools.list',{sessionId},{signal})
  const tools=result?.tools ?? result?.items ?? result
  if (!Array.isArray(tools) || !tools.length) return
  const byServer=new Map()
  for (const tool of tools) {
    const name=typeof tool==='string'?tool:tool?.name
    if (typeof name!=='string') continue
    const match=/^mcp__(.+?)__(.+)$/.exec(name)
    const server=tool.mcp_server_id || tool.mcpServerId || tool.server_name || tool.serverName || match?.[1]
    if (typeof server!=='string') continue
    const id=toolId(server)
    if (!byServer.has(id)) byServer.set(id,[])
    byServer.get(id).push({name:match?.[2] || name,description:toolDescription(tool),active:tool.active!==false && tool.enabled!==false})
  }
  return byServer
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
function toolDescription(tool) {
  return typeof tool?.description==='string'?tool.description.trim():''
}
function toolDefinitions(items) {
  if (!Array.isArray(items)) return []
  const tools=[]
  for (const item of items) {
    const name=typeof item==='string'?item:item?.name
    if (typeof name==='string' && name.trim()) tools.push({name,description:toolDescription(item)})
  }
  return tools
}
function parseToolOutput(output,count,known) {
  if (count===0) return []
  const text=output.replace(/\r\n?/g,'\n')
  const header=/^Available tools:[ \t]*\d+[ \t]*$/im.exec(text)
  const body=header?text.slice(header.index+header[0].length).trimStart():text
  const candidates=Array.from(body.matchAll(/^- ([\w.-]{1,128})(?::[ \t]*|[ \t]*$)/gm))
  let starts=candidates
  if (Number.isInteger(count) && candidates.length!==count) {
    // Kimi flattens both tools and Markdown lists in their descriptions into '- name: …'.
    const ids=new Set(known.map(t=>toolId(t.name)))
    const first=candidates[0]?.[1] || ''
    const styles=[/-/,/_/,/\./].filter(pattern=>pattern.test(first))
    const choices=[
      candidates.filter(m=>ids.has(toolId(m[1]))),
      ...styles.map(pattern=>candidates.filter(m=>pattern.test(m[1]))),
      candidates.filter((m,i)=>{
        if (!i) return true
        const previous=body.slice(body.lastIndexOf('\n',m.index-2)+1,m.index-1).trim()
        return !previous.startsWith('- ') && !/[:：]$/.test(previous)
      })
    ]
    starts=choices.find(set=>set.length===count && set[0]===candidates[0])
    if (!starts) return []
  }
  return starts.map((m,i)=>({name:m[1],description:body.slice(m.index+m[0].length,starts[i+1]?.index).trim()}))
}
function probeResult(r,known=[]) {
  const flags=[r?.success,r?.ok,r?.healthy,r?.connected]
  if (flags.includes(false) || r?.error || /^(error|timeout|failed|disconnected)$/i.test(r?.status)) {
    return {state:'bad',label:failureReason(r.output || r.error || r.statusCode || r.status)}
  }
  if (!flags.includes(true) && !Array.isArray(r?.tools) && !/^(ok|ready|success|connected|healthy)$/i.test(r?.status)) return
  const output=typeof r.output==='string'?r.output:''
  const reported=Number(r.toolCount ?? r.tool_count ?? output.match(/^Available tools:[ \t]*(\d+)/im)?.[1])
  const tools=Array.isArray(r.tools)?toolDefinitions(r.tools):parseToolOutput(output,reported,known)
  const count=Number.isInteger(reported)?reported:tools.length || (Array.isArray(r.tools)?0:undefined)
  return {state:'ok',label:'测试成功'+(count===undefined?'':` · ${count} 个工具`),tools,count}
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
    const safe=[]
    for (const arg of args) {
      const script=/^(?:[a-z]:[\\/]|\.\.?[\\/]|\/)[^?&#]*\.(?:[cm]?js|py|exe|cmd|bat)$/i
      if (!script.test(arg) && !/^(?:-y|--yes|--mcp|\/c|npx|node|@?[\w.-]+\/[\w.-]+(?:@[\w.-]+)?)$/i.test(arg)) { safe.push('…');break }
      safe.push(arg)
    }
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

function node(parent,tag,text,cls) {
  const el=parent.ownerDocument.createElement(tag)
  if (text!=null) el.textContent=text
  if (cls) el.className=cls
  parent.append(el)
  return el
}
function button(parent,text,action,cls) {
  const b=node(parent,'button',text,cls)
  b.type='button';b.onclick=action
  return b
}
const paths={
  computer:'M3 4h18v13H3z M12 17v3m-4 0h8',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  more:'M5 12h.3M12 12h.3M19 12h.3',
  refresh:'M20 9a8.5 8.5 0 0 0-14-3L3 9m0-5v5h5m-4 6a8.5 8.5 0 0 0 14 3l3-3m0 5v-5h-5',
  plus:'M5 12h14M12 5v14',down:'M5 9l7 7 7-7',
  cable:'M4 2v3m4-3v3M3 5h6v3a3 3 0 0 1-6 0zM6 11v6a3 3 0 1 0 6 0V7a3 3 0 1 1 6 0v6m-3 6v-3a3 3 0 0 1 6 0v3zm1 0v3m4-3v3',
  plugin:'M3 4h7v7H3zM3 14h7v7H3zM13 14h7v7h-7zM17 2l5 5-5 5-5-5z'
}
function icon(parent,key) {
  const svg=parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=parent.ownerDocument.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',paths[key]);svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true')
  svg.append(path);parent.append(svg)
  return svg
}
function tool(parent,key,label,action) {
  const b=button(parent,'',action,'tool')
  icon(b,key);b.title=label;b.setAttribute('aria-label',label)
  return b
}
function scopeSelect(parent,files,scope,change) {
  const wrap=node(parent,'label','','scope')
  icon(wrap,'computer')
  const el=node(wrap,'select');el.name='scope';el.setAttribute('aria-label','作用域')
  const choices=scope==='file'?[['file',files.file.handle?'所选文件':'导出副本']]:[['user','本机 · 用户'],['project','本机 · 项目']]
  for (const [id,title] of choices) {
    const option=node(el,'option',title);option.value=id;option.disabled=!files[id]
  }
  el.value=scope;el.disabled=!change || scope==='file'
  if (change) el.onchange=()=>change(el.value)
  icon(wrap,'down')
  return el
}
const css=`
  :host{font:14px/1.5 var(--font-ui,system-ui,sans-serif);color:light-dark(#141414,#f0f0f0);--bg:light-dark(#f9f9f9,#1b1b1c);--surface:light-dark(#fff,#272729);--sub:light-dark(#595b60,#b6b7be);--row:light-dark(#efefef,#28282a);--hover:light-dark(#e6e6e6,#323234);--line:light-dark(#dedede,#424245);--main:light-dark(#090909,#f4f4f4);--warn:light-dark(#ac3025,#ffaaa1);container-type:inline-size}
  *{box-sizing:border-box;min-width:0;overflow-wrap:anywhere}[hidden],output:empty{display:none}
  main{height:100%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;background:var(--bg);user-select:text;scroll-padding:16px}
  .page{max-width:900px;padding:clamp(16px,4cqw,34px);margin:auto}h1,h2,h3,p{margin:0}h1{font-size:clamp(23px,4cqw,31px);line-height:1.3;letter-spacing:-.025em;margin-bottom:30px}h2{font-size:19px}h3{font-size:15px;font-weight:500;flex:1}small,p,output{color:var(--sub);font-size:13px}small{font-size:12px}p{margin-top:4px}
  svg{width:16px;height:16px;stroke:currentColor;stroke-width:1.65;fill:none;stroke-linecap:round;stroke-linejoin:round;flex:none}
  input,textarea,select,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:8px;background:var(--surface);max-width:100%;padding:6px 11px}input,select,textarea{width:100%}input::placeholder,textarea::placeholder{color:light-dark(#84868d,#a2a3ad)}
  button,select,summary{cursor:pointer}button{display:inline-flex;justify-content:center;align-items:center;gap:5px;background:transparent;min-height:31px;padding:4px 9px;white-space:nowrap}button:not(:disabled):hover{background:var(--hover)}button:disabled,select:disabled{cursor:default}button:disabled{opacity:.5}
  .primary,.primary:not(:disabled):hover{color:var(--surface);background:var(--main);border-color:transparent}.primary:not(:disabled):hover{opacity:.84}.plain{border-color:transparent}.tool{width:32px;padding:0}.tool:first-child svg{stroke-width:3}
  :focus-visible{outline:2px solid light-dark(#2161af,#92c1ff);outline-offset:2px}:is(:user-invalid,[aria-invalid=true]){border-color:var(--warn)}.danger{color:var(--warn)}
  .bar,header,footer,.line,.scope,.segment,search{display:flex;align-items:center;gap:8px}.bar,header,footer{flex-wrap:wrap}.filters{gap:14px;margin-bottom:23px}.scope{position:relative;flex:none}.scope svg{position:absolute;left:11px;pointer-events:none}.scope svg:last-child{width:13px;left:auto;right:9px;color:var(--sub)}.scope select{appearance:none;width:auto;padding:4px 29px 4px 32px;border-radius:20px;background:transparent}.scope option{background:var(--surface)}
  .total{border-left:1px solid var(--line);padding-left:16px;line-height:1.2}search{margin-left:auto;flex:0 1 258px;position:relative}search svg{position:absolute;left:12px;color:var(--sub)}search input{padding:8px 10px 8px 35px;border-radius:12px}
  .group{margin-top:26px}.group:first-child{margin-top:0}.group>.bar{margin-bottom:14px}.rows{border-radius:13px;background:var(--row)}article+article{border-top:1px solid color-mix(in srgb,currentColor 7%,transparent)}article:first-child{border-radius:13px 13px 0 0}article:last-child{border-end-start-radius:13px;border-end-end-radius:13px}article:has(.item:hover),article:focus-within{background:var(--hover)}
  .line{padding:0 16px 0 0;gap:12px}.item,.item:not(:disabled):hover{flex:1;justify-content:flex-start;gap:13px;text-align:left;padding:13px 0 13px 16px;border:0;border-radius:12px;background:transparent}.avatar{display:grid;place-items:center;width:36px;height:36px;border-radius:11px;position:relative;background:var(--bg);color:var(--sub);flex:none}.avatar svg{width:18px;height:18px;stroke-width:1.4}.avatar img{width:100%;height:100%;object-fit:contain;border-radius:inherit;position:absolute;background:var(--bg)}
  .avatar:after{content:'';position:absolute;right:-4px;bottom:-4px;width:9px;height:9px;border:3px solid var(--bg);border-radius:50%;background:#999}.ok:after{background:#05b958}.bad:after{background:#df4f41}.pending:after{display:none}
  .identity{flex:1;font-size:15px}.identity span,.identity small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.identity small{margin-top:2px;font-size:12.5px}.details{padding:0 16px 14px 65px}.details .bar{margin-top:8px}.details button{font-size:13px}.empty{padding:18px;text-align:center}.details summary{margin-top:8px}
  .switch{flex:none;appearance:none;width:33px;height:19px;padding:1.5px;border-radius:16px;border:none;margin:0;background:#a7a7a7;cursor:pointer}.switch:before{content:'';display:block;width:16px;height:16px;border-radius:50%;background:var(--surface);box-shadow:0 1px 2px #0002}.switch:checked{background:var(--main)}.switch:checked:before{transform:translateX(14px)}.switch:disabled{cursor:default;opacity:.65}
  .menu{position:relative}.options{position:absolute;right:0;top:calc(100% + 6px);z-index:1;background:var(--surface);padding:5px;box-shadow:0 4px 16px #0002;border:1px solid var(--line);border-radius:10px;width:158px}.options button{border:0;display:block;width:100%;text-align:left;font-size:13px}
  .notice,output{display:block;margin:12px 0}.notice:empty{display:none}header{justify-content:space-between;margin-bottom:18px;align-items:flex-end}.segment{background:var(--row);padding:3px;border-radius:22px;gap:0}.segment button{border:none;border-radius:18px;padding:3px 13px;min-height:28px}.segment [aria-pressed=true]{background:var(--surface);box-shadow:0 1px 3px #0001}
  form{padding:18px;border:1px solid var(--line);border-radius:13px}.scopebar{float:right;margin-bottom:14px;color:var(--sub)}.scopebar select{color:var(--main)}.field{display:grid;gap:4px;margin-bottom:13px}.field label,summary,.muted{color:var(--sub)}.short{max-width:202px}.fields{clear:both}textarea{font:13px/1.6 Consolas,monospace;resize:vertical;padding:10px;min-height:90px;display:block}.json textarea{min-height:180px}details[open]>summary{margin-bottom:8px}details .field{margin:0}details .field label{display:none}footer{justify-content:flex-end;margin-top:20px}footer .primary{padding:5px 12px}form small{display:block;margin:4px 0 14px}form select:disabled{color:var(--sub)}
  .avatar progress{appearance:none;position:absolute;right:-1px;bottom:-1px;width:10px;height:10px;border:1.6px solid #e9a017;border-radius:50%;box-shadow:0 0 0 3px var(--bg);background:var(--bg)}
  .avatar progress::-webkit-progress-bar{background:transparent}.avatar progress::-moz-progress-bar{background:transparent}
  @media(forced-colors:active){.avatar:after,.avatar progress{forced-color-adjust:none;border-color:Canvas}.avatar progress{border-color:CanvasText;background:Canvas}}
  .details p.danger{color:var(--warn)}
  .definitions{margin:0;font-size:13px}.definitions dt{font-weight:600;padding-top:9px}.definitions dt:first-child{padding-top:2px}.definitions dt:not(:first-child){border-top:1px solid var(--line)}
  .definitions dd{margin:3px 0 10px;color:var(--sub);line-height:1.6}.definitions summary{width:fit-content;margin-top:4px;font-size:12px}.definitions summary:hover{color:var(--main)}
  .definitions details>div{white-space:pre-wrap}.definitions dd:has(details[open])>span{display:none}
  #protocol{appearance:none;background:var(--row);opacity:1}.muted:has(:disabled){cursor:default;color:var(--sub)}summary{display:flex;align-items:center;gap:9px}summary:before{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1px 1px 0;transform:rotate(45deg);margin:0 0 3px 3px}details[open]>summary:before{transform:rotate(225deg);margin-block:3px 0}
  @container(max-width:510px){.filters{gap:10px;margin-bottom:16px}search{flex-basis:100%}h1{margin-bottom:16px}.group{margin-top:20px}.item{padding:12px 0 12px 11px;gap:10px}.line{padding-right:11px;gap:8px}.details{padding-left:14px}.scopebar{float:none;justify-content:space-between}.short{max-width:none}form{padding:13px}.group>.bar{margin-bottom:10px}header{gap:13px}.avatar{width:32px;height:32px}.identity{font-size:14px}}
  @container(max-width:320px){.bar{gap:5px}.page{padding:12px}.tool{width:28px}.item .avatar{display:none}.group>.bar h3{flex-basis:100%}.options{left:0;right:auto}}
`

function json(text,title) {
  try { return JSON.parse(text.replace(/^\uFEFF/,'')) }
  catch { throw new Issue(`请检查${title}的 JSON 格式。`) }
}
function normalize(config) {
  ensure(object(config),'服务配置应为 JSON 对象。')
  const {type,...c}=config
  if (type!==undefined) {
    ensure(!('transport' in c) || type===c.transport,'type 和 transport 不一致。')
    c.transport=type
  }
  const kind=c.transport ?? ('command' in c?'stdio':'http')
  ensure(['http','sse','stdio'].includes(kind),'类型请选择 HTTP、SSE 或 stdio。')
  const local=kind==='stdio'
  ensure(local?typeof c.command==='string':typeof c.url==='string',local?'stdio 配置需要 command 字段。':'HTTP 和 SSE 配置需要 url 字段。')
  const incompatible=local?['url','headers','auth','bearerTokenEnvVar']:['command','args','env','cwd','executor','environmentId']
  ensure(!incompatible.some(k=>k in c),'请移除与连接类型冲突的字段。')
  for (const k of ['args','enabledTools','disabledTools']) if (k in c) ensure(Array.isArray(c[k]) && c[k].every(v=>typeof v==='string'),k+' 应为字符串数组。')
  for (const k of ['env','headers']) if (k in c) ensure(object(c[k]) && Object.values(c[k]).every(v=>typeof v==='string'),k+' 应为字符串键值对。')
  for (const k of ['startupTimeoutMs','toolTimeoutMs']) if (k in c) ensure(Number.isInteger(c[k]) && c[k]>0 && c[k]<=2147483647,'超时须为 1 到 2147483647 的整数。')
  if ('enabled' in c) ensure(typeof c.enabled==='boolean','enabled 应为 true 或 false。')
  if (kind==='sse') c.transport='sse'
  else delete c.transport
  return c
}
function parseArgs(value) {
  const text=value.trim()
  if (text.startsWith('[')) return json(text,'参数数组')
  const args=[]
  let part='',quote='',started=false
  for (let i=0;i<text.length;i++) {
    const ch=text[i]
    if (!quote && /\s/.test(ch)) {
      if (started) args.push(part)
      started=false;part='';continue
    }
    started=true
    if (quote===ch) quote=''
    else if (!quote && (ch==='"' || ch==="'")) quote=ch
    else if (quote==='"' && ch==='\\' && ['"','\\'].includes(text[i+1])) part+=text[++i]
    else part+=ch
  }
  ensure(!quote,'参数中的引号未闭合。')
  if (started) args.push(part)
  return args
}
function formatArgs(args) {
  if (args.some(arg=>/[\x00-\x1f]/.test(arg))) return JSON.stringify(args)
  return args.map(arg=>!arg || /[\s"']/.test(arg) || arg.startsWith('[')?JSON.stringify(arg):arg).join(' ')
}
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
    name.value=id;type.value=transport || (cmd!==undefined?'stdio':'http');timeout.value=startupTimeoutMs ?? ''
    url.value=address ?? '';command.value=cmd ?? '';args.value=formatArgs(argv || [])
    env.value=vars?pretty(vars):'';headers.value=hdr?pretty(hdr):''
    showType()
  }
  function collect(final) {
    let at=rawMode?body:name
    try {
      let entries
      if (rawMode) {
        const data=json(body.value,'完整配置')
        ensure(object(data),'请填写一个包含服务名的对象。')
        entries=Object.hasOwn(data,'mcpServers')?data.mcpServers:data
        ensure(object(entries) && Object.keys(entries).length,'请至少填写一个服务器。')
        ensure(!row || (Object.keys(entries).length===1 && Object.hasOwn(entries,row.name)),'编辑时请保留原服务器名称。')
      } else {
        const c={...extra,type:type.value}
        at=timeout;ensure(timeout.validity.valid,'超时须为 1 到 2147483647 的整数。')
        if (timeout.value) c.startupTimeoutMs=timeout.valueAsNumber
        if (local.hidden) {
          c.url=url.value.trim()
          for (const k of ['cwd','executor','environmentId']) delete c[k]
          at=headers;if (headers.value.trim()) c.headers=json(headers.value,'请求头')
        } else {
          c.command=command.value.trim()
          for (const k of ['auth','bearerTokenEnvVar']) delete c[k]
          at=args;if (args.value.trim()) c.args=parseArgs(args.value)
          at=env;if (env.value.trim()) c.env=json(env.value,'环境变量')
        }
        entries={[name.value.trim()]:c}
      }
      const result=[]
      for (const [id,config] of Object.entries(entries)) {
        if (!rawMode) at=name
        ensure(id && id===id.trim() && !/[\x00-\x1f/\\]/.test(id) && !['.','..','__proto__','constructor','prototype'].includes(id),'请填写有效的服务器名称。')
        if (final) ensure(id===row?.name || !files[target.value].rows.some(r=>r.name===id),'已存在同名服务，请打开原服务编辑。')
        if (!rawMode) at=local.hidden?headers:env
        const c=normalize(config)
        if (final) {
          if (!rawMode) at='command' in c?command:url
          if ('command' in c) ensure(typeof c.command==='string' && c.command.trim(),'请填写本地启动命令。')
          else ensure(typeof c.url==='string' && /^https?:\/\//i.test(c.url) && URL.canParse(c.url),'请填写有效的 HTTP 或 HTTPS 地址。')
        }
        result.push([id,c])
      }
      return Object.fromEntries(result)
    } catch(e) { report(e,at) }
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
      body.value=pretty({[id]:{type:transport || ('command' in c?'stdio':'http'),...rest}})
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

function panel(ctx,target,rpc) {
  const host=node(target,'section');host.dataset.ekdpOwned='';host.lang='zh-CN'
  host.style.cssText='display:block;flex:1;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden'
  const theme=t=>{host.style.colorScheme=t?.scheme==='dark'?'dark':'light'}
  theme(ctx.ui.theme())
  const watch=ctx.ui.onThemeChange?.(theme)
  const root=host.attachShadow({mode:'open'})
  node(root,'style',css)
  const main=node(root,'main'),page=node(main,'div','','page')
  const events=new AbortController(), {signal}=events
  let version=0, key, scope='user', project, files={}, servers=[], plugins=[], warnings=[], search='', busy=false, retry, editing=false
  let api, tools, checks, syncTimer
  const results=new Map()
  const active=id=>!signal.aborted && id===version && context(ctx).key===key
  function reset() {
    clearTimeout(syncTimer);checks?.abort();checks=new AbortController()
    page.replaceChildren();main.scrollTop=0;page.inert=busy=false
  }
  async function runtime(dir,abort) {
    const response=await ctx.core.request('mcp.servers',dir?{cwd:dir.cwd}:{},{signal:abort})
    const list=response?.servers ?? response?.items ?? response
    ensure(Array.isArray(list),'无法读取宿主服务。')
    return list
  }
  async function load() {
    clearTimeout(retry)
    const id=++version,current=context(ctx)
    key=current.key;editing=false;files={};servers=[];plugins=[];project=null;warnings=[]
    reset();node(page,'p','正在读取 MCP 服务器…')
    results.clear()
    const pending=rpc('list',{scope:'user'})
    const client=desktopClient(current.pinia).catch(()=>null)
    const catalog=client.then(pluginCatalog).catch(()=>[])
    const dir=projectFor(ctx,current,signal).catch(()=>null)
    const hostList=dir.then(p=>runtime(p,signal))
    const local=dir.then(p=>p && rpc('list',{scope:'project',...p}))
    const session=sessionTools(ctx,current.sessionId,signal).catch(()=>undefined)
    const [user,folder,hostResult]=await Promise.allSettled([pending,local,hostList,catalog,session])
    if (!active(id)) return
    project=await dir;plugins=await catalog;api=await client;tools=await session
    if (user.status==='fulfilled') files.user=user.value
    else warnings.push(message(user.reason))
    if (folder.status==='fulfilled' && folder.value) files.project=folder.value
    else if (folder.status==='rejected' && message(folder.reason)!==warnings[0]) warnings.push(message(folder.reason))
    servers=hostResult.value || []
    if (hostResult.status==='rejected') warnings.push('无法读取宿主服务，请检查会话权限后刷新。')
    if (!files[scope]) scope=files.user?'user':files.project?'project':'user'
    home()
    if (!files.user && warnings.some(x=>x.includes(offline))) retry=setTimeout(()=>{if (active(id+1) && !busy && !editing && scope!=='file') load()},12000)
  }
  function resultKey(row) { return JSON.stringify([row.local?scope:'host',row.id]) }
  async function testRow(row,id,automatic=false) {
    if (!active(id) || row.probe?.state==='pending') return
    const abort=checks.signal, timeout=AbortSignal.timeout(Math.min(125000,(row.config?.startupTimeoutMs || 30000)+6000))
    const requestSignal=AbortSignal.any([abort,timeout])
    row.probe={state:'pending',label:'连接中'};row.update?.()
    let result
    try {
      if (automatic) {
        const matches=servers.filter(s=>(s.name || s.id)===row.id)
        const c=matches[0]?.config || matches[0]
        ensure(matches.length===1 && c?.enabled!==false && !c?.command && (c?.url || ['http','sse'].includes(c?.transport)), '宿主尚未确认远程服务，请稍后点击测试连接。')
      }
      const known=[...(tools?.get(toolId(row.id)) || []),...toolDefinitions(row.live?.tools)]
      result=await probeServer(ctx,api,row,project,requestSignal,known)
      if (!result) {
        const current=await sessionTools(ctx,context(ctx).sessionId,requestSignal)
        const available=current?.get(toolId(row.id))?.filter(t=>t.active)
        result={state:'ok',label:available?.length?'当前会话已加载工具，独立测试结果不可用':'已启用，当前宿主未提供检测结果'}
      }
    } catch(e) {
      result=timeout.aborted?{state:'bad',label:'连接超时，请检查网络或超时设置'}:
        e instanceof Issue?{state:'ok',label:e.message}:{state:'bad',label:failureReason(e?.status || e?.message)}
    }
    if (!active(id) || abort.aborted) return
    results.set(resultKey(row),result);row.probe=result;row.update?.()
  }
  function home(notice='',changed) {
    reset();editing=false
    const id=++version
    node(page,'h1','MCP 服务器')
    const filters=node(page,'div','','bar filters')
    const selector=scopeSelect(filters,files,scope,next=>{scope=next;search='';home()})
    if (!files.project && scope!=='file') selector.title='打开受信任的本机项目会话后可管理项目配置'
    if (project && scope==='project') selector.title=project.cwd
    const total=node(filters,'span','MCP ','total'), count=node(total,'small')
    const find=node(filters,'search');icon(find,'search')
    const input=node(find,'input');input.type='search';input.name='search';input.value=search
    input.placeholder='搜索 MCP 服务器…';input.setAttribute('aria-label','搜索 MCP 服务器')
    const info=node(page,'output',notice,'notice');info.setAttribute('role','status')
    const list=node(page,'div')
    const groups=groupsFor(files,scope,scope==='file'?[]:servers,scope==='file'?[]:plugins)
    const rows=groups.flatMap(group=>group.rows)
    const auto=[]
    for (const row of rows) {
      row.probe=results.get(resultKey(row))
      if (row.local && changed?.has(row.id) && row.enabled && !row.overridden && row.config.url && !row.config.command) {
        row.probe={state:'pending',label:'正在同步服务'}
        auto.push(row)
      }
    }
    if (scope!=='file' && warnings.length) node(page,'p',warnings.join(' '),'notice danger')
    function draw() {
      list.replaceChildren()
      const q=search.trim().toLowerCase()
      let n=0
      for (const [i,group] of groups.entries()) {
        const rows=group.rows.filter(r=>[r.name,r.alias,r.id,group.title,r.config && summary(r.config)].some(s=>s?.toLowerCase().includes(q)))
        if (i && !rows.length) continue
        n+=rows.length
        const block=node(list,'section','','group'), head=node(block,'div','','bar')
        const title=node(head,'h3',group.title+' ');node(title,'small',String(rows.length))
        if (!i) {
          menu(head,info,id)
          tool(head,'refresh','刷新服务',()=>scope==='file'?reloadFile(info,id):load())
          const add=button(head,'',()=>edit(),'primary');icon(add,'plus');add.append('新建')
          add.disabled=!files[scope]
          if (add.disabled) add.title='请连接公共增强核心，或在更多菜单中打开文件'
        }
        const box=node(block,'div','','rows')
        if (!rows.length) node(box,'p',q?'没有匹配的已安装服务':files[scope]?'还没有自装服务，点击「新建」添加。':'请连接公共增强核心，或从「…」打开配置文件。','empty')
        for (const row of rows) renderRow(box,row,id)
      }
      count.textContent=String(n)
    }
    input.oninput=()=>{search=input.value;draw()}
    draw()
    if (scope==='file') return
    const abort=checks.signal
    async function sync() {
      const current=context(ctx)
      const [list,session]=await Promise.all([
        changed?runtime(project,abort).catch(()=>null):null,
        sessionTools(ctx,current.sessionId,abort).catch(()=>undefined)
      ])
      if (!active(id)) return
      if (changed) servers=list || []
      tools=session
      for (const row of rows) {
        if (changed && !row.overridden) row.live=servers.find(s=>(s.name || s.id)===row.id)
        row.update?.()
      }
      async function run() {
        while (auto.length && active(id)) {
          const row=auto.shift();row.probe=null
          await testRow(row,id,true)
        }
      }
      await Promise.all([run(),run()])
    }
    if (changed || context(ctx).sessionId) syncTimer=setTimeout(sync,1750)
  }
  async function openFile(file,handle,info,id) {
    try {
      ensure(file.size<=2097152,'请选择 2 MB 以内的 JSON 文件。')
      const text=await file.text(),data=json(text,'配置文件')
      ensure(object(data?.mcpServers) && Object.values(data.mcpServers).every(object),'文件应包含 mcpServers 对象。')
      if (!active(id)) return
      files.file=manualFile(data,handle?.name.toLowerCase()==='mcp.json'?handle:null,text)
      scope='file';search='';home()
    } catch(e) { info.textContent=message(e) }
  }
  async function reloadFile(info,id) {
    const file=files.file.handle
    if (!file) { info.textContent='正在编辑副本，保存时将导出 mcp.json。';return }
    try { await openFile(await file.getFile(),file,info,id) }
    catch { info.textContent='请重新选择文件。' }
  }
  function menu(parent,info,id) {
    const wrap=node(parent,'div','','menu')
    const trigger=tool(wrap,'more','更多操作',()=>toggle(options.hidden))
    const options=node(wrap,'div','','options')
    function toggle(open) { options.hidden=!open;trigger.setAttribute('aria-expanded',String(open)) }
    toggle(false)
    wrap.onfocusout=e=>{if (!wrap.contains(e.relatedTarget)) toggle(false)}
    wrap.onkeydown=e=>{if (e.key==='Escape') {toggle(false);trigger.focus()} }
    const option=(title,fn)=>button(options,title,()=>{toggle(false);fn()})
    const input=node(wrap,'input');input.type='file';input.accept='.json';input.hidden=true
    input.onchange=()=>{if (input.files[0]) openFile(input.files[0],null,info,id);input.value=''}
    if (window.showOpenFilePicker) option('打开 mcp.json',async()=>{
      try {
        const [handle]=await window.showOpenFilePicker({types:[{description:'MCP 配置',accept:{'application/json':['.json']}}]})
        await openFile(await handle.getFile(),handle,info,id)
      } catch(e) { if (e.name!=='AbortError') info.textContent='请选择「只读导入」后导出副本。' }
    })
    option('只读导入',()=>input.click())
    option('新建配置副本',()=>{files.file=manualFile({mcpServers:{}});scope='file';search='';home()})
    if (scope==='file') option('返回本机配置',()=>{scope='user';search='';load()})
  }
  function renderRow(parent,row,id) {
    const article=node(parent,'article'), line=node(article,'div','','line')
    const item=button(line,'',()=>{details.hidden=!details.hidden;item.setAttribute('aria-expanded',String(!details.hidden))},'item')
    item.setAttribute('aria-expanded','false')
    const avatar=node(item,'span');icon(avatar,row.plugin?'plugin':'cable')
    if (/^data:image\/(png|jpeg|webp|svg\+xml);base64,/i.test(row.icon)) {
      const img=node(avatar,'img');img.alt='';img.onerror=()=>img.remove();img.src=row.icon
    }
    const text=node(item,'span','','identity');node(text,'span',row.name)
    const sub=node(text,'small')
    const details=node(article,'div','','details');details.hidden=true
    const status=node(details,'p');status.setAttribute('role','status')
    const actions=node(details,'div','','bar')
    const error=node(details,'output','','danger');error.setAttribute('role','status')
    const session=node(details,'p'), catalog=node(details,'div')
    const progress=node(avatar,'progress');progress.setAttribute('aria-label','连接中')
    let test
    function update() {
      const [state,label]=statusOf(row)
      const loaded=tools?.get(toolId(row.id)) || []
      const available=loaded.filter(t=>t.active)
      const known=scope!=='file' && !row.overridden
      const inSession=known && available.length>0
      avatar.className='avatar '+state
      progress.hidden=state!=='pending'
      if (test) test.disabled=state==='pending' || state==='off'
      status.textContent=label+' · '+row.id
      status.classList.toggle('danger',state==='bad')
      session.hidden=!known
      session.textContent=!tools?'当前会话工具清单不可用':inSession?`当前会话可用 · ${available.length} 个工具`:
        loaded.length?'当前会话的工具已停用':row.enabled?'当前会话未加载工具，新增配置请新建会话。':'当前会话未加载工具'
      item.title=row.name+' · '+label+(known?' · '+session.textContent:'')+' · 点击展开操作'
      sub.textContent=row.local?summary(row.config):row.plugin?(inSession && state==='ok'?'当前会话可用 · 配置随插件管理':label+' · 配置随插件管理'):label+' · 宿主提供'
      if (row.local && (row.overridden || row.probe || state==='bad')) sub.textContent=label+' · '+sub.textContent
      const open=new Set(Array.from(catalog.querySelectorAll('details[open]'),el=>el.dataset.source))
      catalog.replaceChildren()
      const hostTools=toolDefinitions(row.live?.tools), tested=row.probe?.tools || []
      const descriptions=new Map()
      for (const t of [...hostTools,...tested,...loaded]) if (t.description) descriptions.set(toolId(t.name),t.description)
      function showTools(source,items) {
        if (!items.length) return
        const list=node(catalog,'details');list.dataset.source=source;list.open=open.has(source)
        node(list,'summary',`${source} · ${items.length}`)
        const definitions=node(list,'dl','','definitions')
        for (const tool of items) {
          const name=node(definitions,'dt',tool.name)
          if (tool.active===false) node(name,'small','（已停用）')
          const description=tool.description || descriptions.get(toolId(tool.name)) || '服务未提供用途说明。'
          const body=node(definitions,'dd')
          const [first,...rest]=description.split(/\r?\n/)
          const preview=first.length>180?first.slice(0,180)+'…':first
          node(body,'span',preview)
          if (rest.length || preview!==first) {
            const more=node(body,'details')
            more.dataset.source=source+':'+tool.name;more.open=open.has(more.dataset.source)
            node(more,'summary','完整说明')
            node(more,'div',description)
          }
        }
      }
      if (known) showTools('当前会话工具',loaded)
      if (tested.length) showTools('测试返回工具',tested)
      else if (!loaded.length) showTools('宿主工具',hostTools)
      if (row.probe?.count>tested.length) node(catalog,'p','测试结果中的工具与说明无法完整区分，请以会话工具清单为准。')
    }
    row.update=update
    if (row.local) {
      const toggle=node(line,'input','','switch');toggle.type='checkbox';toggle.checked=row.enabled;toggle.name=row.name
      toggle.setAttribute('role','switch');toggle.setAttribute('aria-label','启用 '+row.name)
      toggle.onchange=async()=>{
        if (!await commit(scope,{action:'toggle',name:row.name,enabled:toggle.checked},error)) {
          toggle.checked=row.enabled
          if (error.textContent) {details.hidden=false;item.setAttribute('aria-expanded','true')}
        }
      }
      button(actions,'编辑',()=>edit(row))
    }
    if (row.enabled && !row.overridden && scope!=='file') {
      test=button(actions,'测试连接',()=>testRow(row,id))
      test.title=row.config?.url?'检测连接并获取工具清单':'测试可能启动对应的本地进程'
    }
    if (row.local) button(actions,'移除',()=>{
      if (confirm(`从当前配置移除「${row.name}」？`)) commit(scope,{action:'remove',name:row.name},error)
    },'danger')
    update()
  }
  function edit(row) {
    const id=++version,top=main.scrollTop
    editing=true;reset()
    editor(page,files,scope,row,commit,()=>{if (active(id)) {home();main.scrollTop=top}})
  }
  async function commit(destination,change,error) {
    const id=version,top=main.scrollTop
    if (busy || !active(id)) return false
    busy=page.inert=true;error.textContent=''
    try {
      const file=files[destination]
      const next=destination==='file'?await file.save(change,()=>active(id)):await rpc(change.action,{
        ...change,scope:destination,revision:file.revision,...(destination==='project'?project:{})
      })
      if (!next || !active(id)) return false
      files[destination]=next;scope=destination
      if (editing) search=''
      const wasEditing=editing
      let changed
      if (scope!=='file') {
        changed=new Set(change.entries?Object.keys(change.entries):[change.name])
        for (const name of changed) results.delete(JSON.stringify([scope,name]))
        servers=servers.filter(s=>!changed.has(s.name || s.id))
      }
      home(scope==='file'?(next.handle?'已写入并核对所选文件。':'已请求导出，请检查下载的 mcp.json。'):change.action==='toggle'?'':'配置已保存，新建会话后加载。',changed)
      if (!wasEditing) main.scrollTop=top
      return true
    } catch(e) {
      if (active(id)) error.textContent=message(e)
      return false
    } finally { if (active(id)) busy=page.inert=false }
  }
  const timer=setInterval(()=>{
    if (context(ctx).key!==key) {search='';scope='user';load()}
  },900)
  load()
  return ()=>{version++;events.abort();checks?.abort();clearInterval(timer);clearTimeout(retry);clearTimeout(syncTimer);watch?.dispose();host.remove()}
}
export function activate(ctx) {
  const life=new AbortController(),rpc=bridge(ctx,life.signal)
  rpc().catch(()=>{})
  const mounted=ctx.rightPanel.mount({title:'MCP 管理',width:660,render:target=>panel(ctx,target,rpc)})
  const entry=ctx.entry.add({id:'open',title:'MCP 管理',icon:'M8 3v5m8-5v5M5 8h14v3a7 7 0 0 1-14 0zM12 18v4',open:()=>mounted.open()})
  ctx.onDispose(()=>{life.abort();entry.dispose();mounted.dispose()})
}
