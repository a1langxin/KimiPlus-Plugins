const toolId=name=>name.replace(/[^a-zA-Z0-9_-]/g,'_').replace(/_+/g,'_')
const toolName=item=>typeof item==='string'?item:item?.name
const toolDescription=item=>typeof item?.description==='string'?item.description.trim():''

function sessionToolIndex(result) {
  const tools=result?.tools ?? result?.items ?? result
  if (!Array.isArray(tools) || !tools.length) return
  const byServer=new Map()
  for (const tool of tools) {
    const name=toolName(tool)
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
function toolDefinitions(items) {
  if (!Array.isArray(items)) return []
  return items.map(item=>({name:toolName(item),description:toolDescription(item)}))
    .filter(({name})=>typeof name==='string' && name.trim())
}
function toolStarts(body,count,known) {
  const candidates=Array.from(body.matchAll(/^- ([\w.-]{1,128})(?::[ \t]*|[ \t]*$)/gm))
  if (!Number.isInteger(count) || candidates.length===count) return candidates
  // Kimi flattens both tools and Markdown lists in their descriptions into '- name: …'.
  const ids=new Set(known.map(t=>toolId(t.name)))
  const byContext=(m,i)=>{
    if (!i) return true
    const previous=body.slice(body.lastIndexOf('\n',m.index-2)+1,m.index-1).trim()
    return !previous.startsWith('- ') && !/[:：]$/.test(previous)
  }
  const byName=m=>ids.has(toolId(m[1]))
  const bySeparator=['-','_','.'].map(separator=>m=>m[1].includes(separator))
  for (const matches of [byName,...bySeparator,byContext]) {
    if (!candidates.length || !matches(candidates[0],0)) continue
    const items=candidates.filter(matches)
    if (items.length===count) return items
  }
  return []
}
function parseToolOutput(output,count,known) {
  if (count===0) return []
  const text=output.replace(/\r\n?/g,'\n')
  const header=/^Available tools:[ \t]*\d+[ \t]*$/im.exec(text)
  const body=header?text.slice(header.index+header[0].length).trimStart():text
  const starts=toolStarts(body,count,known)
  return starts.map((m,i)=>({name:m[1],description:body.slice(m.index+m[0].length,starts[i+1]?.index).trim()}))
}
function probeResult(r,known=[]) {
  const flags=[r?.success,r?.ok,r?.healthy,r?.connected]
  if (flags.includes(false) || r?.error || /^(error|timeout|failed|disconnected)$/i.test(r?.status)) {
    return {state:'bad',label:failureReason(r.output || r.error || r.statusCode || r.status)}
  }
  const structured=Array.isArray(r?.tools)
  if (!flags.includes(true) && !structured && !/^(ok|ready|success|connected|healthy)$/i.test(r?.status)) return
  const output=typeof r.output==='string'?r.output:''
  const reported=Number(r.toolCount ?? r.tool_count ?? output.match(/^Available tools:[ \t]*(\d+)/im)?.[1])
  const tools=structured?toolDefinitions(r.tools):parseToolOutput(output,reported,known)
  const count=Number.isInteger(reported)?reported:tools.length || (structured?0:undefined)
  return {state:'ok',label:'测试成功'+(count===undefined?'':` · ${count} 个工具`),tools,count}
}
function toolCatalog(row,loaded,known) {
  const host=toolDefinitions(row.live?.tools), tested=row.probe?.tools || []
  const descriptions=new Map()
  for (const t of [...host,...tested,...loaded]) if (t.description) descriptions.set(toolId(t.name),t.description)
  const groups=[]
  if (known && loaded.length) groups.push(['当前会话工具',loaded])
  if (tested.length) groups.push(['测试返回工具',tested])
  else if (!loaded.length && host.length) groups.push(['宿主工具',host])
  const describe=tool=>tool.description || descriptions.get(toolId(tool.name)) || '服务未提供用途说明。'
  return {groups,describe,incomplete:row.probe?.count>tested.length}
}
