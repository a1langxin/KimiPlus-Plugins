const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const projects = require('./projects.cjs')
const limit = 2 * 1024 * 1024
const mask = '••••••（保留原值）'
const object = v=>!!v && typeof v==='object' && !Array.isArray(v)
const string = v=>typeof v==='string' && !!v.trim() && !v.includes('\0')
const stat = name=>fs.lstatSync(name,{throwIfNoEntry:false})
class Problem extends Error {}
function check(ok,message) { if (!ok) throw new Problem(message) }

function validate(name,c,old) {
  check(string(name) && name===name.trim() && !/[\x00-\x1f/\\]/.test(name) && !['.','..','__proto__','constructor','prototype'].includes(name),'请填写有效的服务名称。')
  check(object(c),'服务配置应为 JSON 对象。')
  const local = 'command' in c
  check(local!==('url' in c) && !('type' in c),'请提供一个命令或一个 URL。')
  if (local) check(string(c.command) && (!('transport' in c) || c.transport==='stdio'),'请检查 stdio 命令。')
  else check(string(c.url) && /^https?:\/\//i.test(c.url) && URL.canParse(c.url) && (!('transport' in c) || ['sse','http'].includes(c.transport)),'请检查服务地址和类型。')
  const incompatible = local?['headers','bearerTokenEnvVar','auth']:['args','env','cwd','executor','environmentId']
  check(!incompatible.some(k=>k in c),'请移除不属于当前连接类型的字段。')
  for (const k of ['enabled','deferred']) check(!(k in c) || typeof c[k]==='boolean',k+' 应为布尔值。')
  for (const k of ['cwd','bearerTokenEnvVar']) check(!(k in c) || string(c[k]),k+' 应为非空字符串。')
  for (const k of ['args','enabledTools','disabledTools']) check(!(k in c) || (Array.isArray(c[k]) && c[k].every(v=>typeof v==='string' && !v.includes('\0'))),k+' 应为字符串数组。')
  for (const k of ['startupTimeoutMs','toolTimeoutMs']) check(!(k in c) || (Number.isInteger(c[k]) && c[k]>0 && c[k]<=2147483647),'超时须为 1 到 2147483647 的整数。')
  for (const k of ['headers','env']) {
    if (!(k in c)) continue
    check(object(c[k]),k+' 应为键值对。')
    for (const [key,v] of Object.entries(c[k])) {
      check(string(key) && typeof v==='string' && !v.includes('\0'),k+' 应为字符串键值对。')
      if (v===mask) {
        check(object(old?.[k]) && Object.hasOwn(old[k],key),'新建或改名的请求头、环境变量需要填写实际值。')
        c[k][key]=old[k][key]
      }
    }
  }
}
function read(file) {
  const dir=stat(path.dirname(file))
  check(!dir || dir.isDirectory(),'配置目录应为普通文件夹。')
  const info=stat(file)
  check(!info || (info.isFile() && info.nlink===1 && info.size<=limit),'仅支持 2 MB 以内的普通 mcp.json 文件。')
  const bytes=info?fs.readFileSync(file):null
  let data
  try { data=bytes?JSON.parse(new TextDecoder('utf8',{fatal:true}).decode(bytes)):{mcpServers:{}} }
  catch { throw new Problem('mcp.json 不是有效的 UTF-8 JSON，请修正后刷新。') }
  if (object(data) && !Object.keys(data).length) data.mcpServers={}
  check(object(data) && object(data.mcpServers) && Object.values(data.mcpServers).every(object),'mcp.json 应包含 mcpServers 和各服务配置对象。')
  const revision=crypto.createHash('sha256').update(file).update('\0').update(bytes || '').digest('hex')
  return {data,revision}
}
function snapshot({data,revision}) {
  const rows=Object.entries(data.mcpServers).map(([name,c])=>{
    const config={...c}
    for (const k of ['headers','env']) if (object(c[k])) config[k]=Object.fromEntries(Object.keys(c[k]).map(key=>[key,mask]))
    return {name,config}
  })
  return {rows,revision}
}
function persist(file,data,revision) {
  const text=JSON.stringify(data,null,2)+'\n'
  check(Buffer.byteLength(text)<=limit,'配置超过 2 MB。')
  const dir=path.dirname(file)
  if (!stat(dir)) fs.mkdirSync(dir,{mode:0o700})
  const tmp=file+'.'+crypto.randomUUID()
  try {
    fs.writeFileSync(tmp,text,{flag:'wx',mode:0o600,flush:true})
    check(read(file).revision===revision,'配置已变化，请刷新后重试。')
    fs.renameSync(tmp,file)
  } finally { fs.rmSync(tmp,{force:true}) }
  const next=read(file)
  check(JSON.stringify(next.data)===JSON.stringify(data),'保存后核对失败，请刷新。')
  return next
}
module.exports = function mcp(home) {
  function locate({scope,cwd,sessionId}) {
    if (scope==='user') return path.resolve(home,'mcp.json')
    check(scope==='project' && string(cwd) && path.isAbsolute(cwd) && !/^[/\\]{2}/.test(cwd),'请打开受信任的本机项目。')
    let project
    try { project=projects.matchProject(sessionId,cwd,home) } catch {}
    check(project && stat(project.dirs[0])?.isDirectory(),'无法核对当前项目，请打开本机项目会话后刷新。')
    const dir=path.resolve(project.dirs[0],'.kimi-code')
    check(path.relative(dir,home)!=='','项目配置与用户配置位置相同，请切换至本机用户。')
    return path.join(dir,'mcp.json')
  }
  function run(input) {
    const {action,revision,name,entries,enabled}=input
    const file=locate(input), current=read(file)
    if (action==='list') return snapshot(current)
    check(revision===current.revision,'配置已变化，请刷新后重试。')
    const servers=current.data.mcpServers
    if (name!==undefined) check(typeof name==='string' && Object.hasOwn(servers,name),'服务已变化，请刷新。')
    if (action==='remove' && name!==undefined) delete servers[name]
    else if (action==='toggle' && name!==undefined) {
      check(typeof enabled==='boolean' && enabled===(servers[name].enabled===false),'状态已变化，请刷新。')
      servers[name].enabled=enabled
    } else if (action==='save') {
      check(object(entries) && Object.keys(entries).length && (name===undefined || (Object.keys(entries).length===1 && Object.hasOwn(entries,name))),'请检查服务器名称及配置。')
      for (const [id,c] of Object.entries(entries)) {
        check(id===name || !Object.hasOwn(servers,id),'已存在同名服务，请打开原服务编辑。')
        validate(id,c,id===name?servers[id]:undefined)
        servers[id]=c
      }
    } else throw new Problem('不支持此操作。')
    return snapshot(persist(file,current.data,revision))
  }
  return {handle(input) {
    try { return {value:run(input)} }
    catch (e) { return {error:e instanceof Problem?e.message:'无法读写 mcp.json，请检查文件和目录权限。'} }
  }}
}
