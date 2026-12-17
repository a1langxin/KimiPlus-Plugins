function json(text,title) {
  try { return JSON.parse(text.replace(/^\uFEFF/,'')) }
  catch { throw new Issue(`请检查${title}的 JSON 格式。`) }
}
const kindOf=c=>c.transport ?? ('command' in c?'stdio':'http')
const incompatibleFields=kind=>kind==='stdio'
  ?['url','headers','auth','bearerTokenEnvVar']:['command','args','env','cwd','executor','environmentId']
const timeoutError='超时须为 1 到 2147483647 的整数。'

function jsonEntries(text,original) {
  const data=json(text,'完整配置')
  ensure(object(data),'请填写一个包含服务名的对象。')
  const entries=Object.hasOwn(data,'mcpServers')?data.mcpServers:data
  ensure(object(entries) && Object.keys(entries).length,'请至少填写一个服务器。')
  ensure(original===undefined || (Object.keys(entries).length===1 && Object.hasOwn(entries,original)),'编辑时请保留原服务器名称。')
  return entries
}
function normalize(config) {
  ensure(object(config),'服务配置应为 JSON 对象。')
  const {type,...c}=config
  ensure(type===undefined || !('transport' in c) || type===c.transport,'type 和 transport 不一致。')
  const kind=type ?? kindOf(c)
  ensure(['http','sse','stdio'].includes(kind),'类型请选择 HTTP、SSE 或 stdio。')
  const local=kind==='stdio'
  ensure(local?typeof c.command==='string':typeof c.url==='string',local?'stdio 配置需要 command 字段。':'HTTP 和 SSE 配置需要 url 字段。')
  ensure(!incompatibleFields(kind).some(k=>k in c),'请移除与连接类型冲突的字段。')
  for (const k of ['args','enabledTools','disabledTools']) if (k in c) ensure(Array.isArray(c[k]) && c[k].every(v=>typeof v==='string'),k+' 应为字符串数组。')
  for (const k of ['env','headers']) if (k in c) ensure(object(c[k]) && Object.values(c[k]).every(v=>typeof v==='string'),k+' 应为字符串键值对。')
  for (const k of ['startupTimeoutMs','toolTimeoutMs']) if (k in c) ensure(Number.isInteger(c[k]) && c[k]>0 && c[k]<=2147483647,timeoutError)
  if ('enabled' in c) ensure(typeof c.enabled==='boolean','enabled 应为 true 或 false。')
  if (kind==='sse') c.transport='sse'
  else delete c.transport
  return c
}
function validateName(id,original,existing) {
  ensure(id && id===id.trim() && !/[\x00-\x1f/\\]/.test(id) && !['.','..','__proto__','constructor','prototype'].includes(id),'请填写有效的服务器名称。')
  ensure(id===original || !existing?.some(r=>r.name===id),'已存在同名服务，请打开原服务编辑。')
}
function validateEndpoint(c) {
  if ('command' in c) ensure(c.command.trim(),'请填写本地启动命令。')
  else ensure(/^https?:\/\//i.test(c.url) && URL.canParse(c.url),'请填写有效的 HTTP 或 HTTPS 地址。')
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
