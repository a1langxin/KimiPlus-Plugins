const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const crypto = require('node:crypto')
const windows = require('./windows.cjs')
const webService = require('./web.cjs')
const {batchLimit:gitBatchLimit,isWorkspaceRequest} = require('./git-scope.cjs')
const os = require('node:os')
const host = '127.0.0.1'
const port = 48177
const version = '1.13.1'
const hash = text => crypto.createHash('sha256').update(text).digest('hex')
const reconnect = '请双击「公共增强核心」文件夹中的「启用公共核心.vbs」，再回到插件重试。'

function read(file) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')) }
  catch (e) { if (e.code!=='ENOENT') throw e }
}
function profile(folder) {
  fs.mkdirSync(folder,{recursive:true,mode:0o700})
  return {
    folder,
    get:name=>read(path.join(folder,name)),
    set(name,value) {
      const file = path.join(folder,name), temp = file+'.'+crypto.randomUUID()
      fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx'})
      try { fs.renameSync(temp,file) } finally { fs.rmSync(temp,{force:true}) }
    }
  }
}
function jobsForModule() {
  const results = new Map()
  let running = false
  return {
    get busy() { return running },
    result:id=>results.get(id) || {error:'操作结果已过期，请刷新。'},
    start(fn) {
      if (running) return {error:'请等待上次操作完成。'}
      const job = crypto.randomUUID()
      running = true
      results.set(job,{job})
      Promise.resolve().then(fn).catch(()=>({error:'操作失败或超时，请核对当前状态。'})).then(result=>{
        running = false
        results.set(job,result)
        setTimeout(()=>results.delete(job),180000).unref()
      })
      return {job}
    }
  }
}
function channel(id,create,store) {
  const file = id+'.json'
  let digest, instance = create(), jobs = jobsForModule()
  try { digest = store.get(file)?.digest } catch {}
  let until = 0, initializing
  const denied = {error:reconnect,code:'CONNECT'}
  async function initialize(identity,socket) {
    if (!await windows.fromPluginHost(socket).catch(()=>false)) {
      return {error:'无法核实本机 KimiCode+。请从综合增强套件启动 KimiCode+，再双击「启用公共核心.vbs」。',code:'HOST'}
    }
    if (Date.now()>until || jobs.busy || (id==='skills' && instance.busy)) return denied
    store.set(file,{digest:identity})
    digest = identity; until = 0
    instance = create(); jobs = jobsForModule()
    return {value:version}
  }
  return {
    get busy() { return jobs.busy || !!initializing || (id==='skills' && instance.busy) },
    enable() { if (!initializing) until=Date.now()+600000 },
    async handle(key,input,socket,signal) {
      const identity = hash(key)
      const workspace = id==='git' && isWorkspaceRequest(input)
      if (identity!==digest) {
        if (workspace || input.action!=='initialize' || Date.now()>until || jobs.busy) return denied
        if (initializing) return initializing.identity===identity?initializing.promise:denied
        const promise = initialize(identity,socket).finally(()=>{initializing=null})
        initializing = {identity,promise}
        return promise
      }
      if (!workspace) {
        if (input.action==='initialize' || input.action==='connect' || input.action==='ping') {
          if (input.action!=='ping') until = 0
          return {value:version}
        }
        if (input.action==='result') return jobs.result(input.job)
      }
      if (initializing) return {error:'本机连接正在初始化，请稍后重试。'}
      return instance.handle(input,jobs,signal)
    }
  }
}
function createService(store,home=process.env.KIMI_CODE_HOME || path.join(os.homedir(),'.kimi-code'),userHome=os.homedir()) {
  const web = webService(store,home,()=>server.address()?.port)
  const dynamic = require('./dynamic.cjs').createDynamic(store)
  const routes = new Map([
    ['/v1/models',channel('models',()=>dynamic,store)],
    ['/v1/git',channel('git',()=>require('./git.cjs')(home),store)],
    ['/v1/skills',channel('skills',()=>require('./skills.cjs')(home,userHome),store)],
    ['/v1/mcp',channel('mcp',()=>require('./mcp.cjs')(home),store)],
    ['/v1/hooks',channel('hooks',()=>require('./hooks.cjs')(home),store)],
    ['/v1/token-budget',channel('token-budget',()=>require('./budget.cjs')(home,store.folder),store)],
    ['/v1/metaso',channel('metaso',()=>web,store)],
    ['/v1/session-title', channel('session-title', () => require('./session-title.cjs')(home), store)]
  ])
  const control = crypto.randomUUID()
  let closing = false
  const server = http.createServer(async (req,res)=>{
    const send = (status,body)=>{
      if (res.destroyed) return
      const text = typeof body==='string'
      res.writeHead(status,{'Content-Type':(text?'text/markdown':'application/json')+'; charset=utf-8','Cache-Control':'no-store'})
      res.end(text?body:JSON.stringify(body))
    }
    if (closing || req.method!=='POST' || req.headers.host!==`${host}:${server.address()?.port}` || req.headers.origin!==undefined || req.headers['content-type']!=='application/json') return send(403,{error:'仅允许本机插件访问。'})
    const abort = new AbortController()
    res.once('close',()=>abort.abort())
    try {
      const key = req.headers.authorization?.match(/^Bearer ([0-9a-f]{64})$/)?.[1]
      const limit = req.url==='/v1/skills'?2*1024*1024:['/v1/metaso','/v1/mcp'].includes(req.url)?1024*1024:65536
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        if ((size+=chunk.length)>limit) return send(413,{error:'请求内容过长。'})
        chunks.push(chunk)
      }
      const input = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (req.url==='/v1/git' && input?.discover===true && input.action==='ignored' && size>=gitBatchLimit) return send(413,{error:'请求内容过长。'})
      if (!closing && (req.url==='/v1/web/search' || req.url==='/v1/web/fetch')) {
        return await web.serve(req.url.endsWith('/search')?'search':'reader',key,input,abort.signal,send)
      }
      if (typeof input?.action!=='string' || closing) return send(400,{error:'请求格式有误。'})
      if (req.url==='/control' && input.control===control) {
        if (input.action==='disable') {
          if (web.busy || [...routes.values()].some(route=>route.busy)) return send(409,{busy:true})
          try { web.suspend() } catch { return send(409,{restoreFailed:true}) }
          dynamic.close()
          closing = true
        } else if (input.action==='enable') server.enable()
        else if (input.action!=='login') return send(400,{})
        send(200,{core:'KimiPlusCore',version})
        if (closing) server.close()
        return
      }
      const route = routes.get(req.url)
      if (!route || !key) return send(401,{error:'无法连接公共增强核心。'})
      const result = await route.handle(key,input,req.socket,abort.signal)
      send(result.code==='CONNECT'?401:result.code==='HOST'?403:200,result)
    } catch { send(400,{error:'公共增强核心无法处理此请求，请检查插件和核心版本。'}) }
  })
  server.enable = ()=>{ for (const route of routes.values()) route.enable() }
  server.once('listening',()=>{
    store.set('server.json',{control})
    web.startLease()
  })
  server.openOnLogin = () => dynamic.login()
  server.once('close',()=>{
    dynamic.close()
    web.stopLease()
    if (store.get('server.json')?.control===control) store.set('server.json',null)
  })
  server.requestTimeout = server.headersTimeout = 10000
  return server
}
async function controlExisting(store,number,action) {
  const control = store.get('server.json')?.control
  if (!control && action==='disable') return
  const failure = Error(`无法确认公共增强核心，请检查本机端口 ${number} 是否被其他程序占用。`)
  if (!control) throw failure
  let result
  try {
    const res = await fetch(`http://${host}:${number}/control`,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,control}),signal:AbortSignal.timeout(3000)})
    result = await res.json()
  } catch (e) {
    if (action==='disable' && e.cause?.code==='ECONNREFUSED') return
    throw failure
  }
  if (result?.busy) throw Error('当前操作尚未结束，请稍后再停用。')
  if (result?.restoreFailed) throw Error('无法还原联网配置，请在秘塔面板切回默认并检查配置备份。')
  if (result?.core!=='KimiPlusCore') throw failure
  if (action!=='disable' && result.version!==version) throw Error('旧版公共增强核心正在运行。请先双击「更新公共核心.vbs」，需要设置登录启动时再运行「启用公共核心.vbs」。')
}
async function launch(action,{base=process.env.LOCALAPPDATA,number=port,startup=''}={}) {
  if (!['enable','login','disable','refresh'].includes(action)) throw Error('请使用公共增强核心的启用或停用入口。')
  const store = profile(path.join(base,'KimiPlusCore'))
  // A manual update uses the previous core's graceful stop without touching its login shortcut.
  if (action==='refresh') await controlExisting(store,number,'disable')
  if (action==='disable') {
    await controlExisting(store,number,action)
    await windows.shortcut(false,startup)
    return
  }
  if (action==='enable' && !store.get('git.json')) {
    const old = read(path.join(base,'KimiPlusGit','access.json'))
    if (/^[0-9a-f]{64}$/.test(old?.digest)) store.set('git.json',{digest:old.digest})
  }
  const server = createService(store)
  let started = false
  try {
    await new Promise((resolve,reject)=>{
      server.once('error',reject)
      server.listen(number,host,resolve)
    })
    started = true
  } catch (e) {
    if (e.code!=='EADDRINUSE') throw Error('公共增强核心启动失败，请检查本机端口 '+number+'。')
    await controlExisting(store,number,action==='refresh'?'enable':action)
  }
  if (action==='refresh' && started) server.enable()
  if (action==='enable') {
    try { await windows.shortcut(true,startup) }
    catch (e) { if (started) server.close(); throw e }
    if (started) server.enable()
  }
  // Only an existing Windows login entry can request this. Manual enable never opens a desktop.
  if (started && action==='login') await server.openOnLogin().catch(()=>{})
  return started?server:null
}
module.exports = {launch,createService,profile}
if (require.main===module) {
  const action = process.argv[2]
  launch(action).then(()=>{
    if (action==='login') return
    if (action==='refresh') return windows.inform(`公共增强核心 ${version} 已重新加载，未修改 Windows 启动项。请在 10 分钟内打开需要首次连接的增强插件面板（如模型管理或钩子）。`)
    return action==='disable'?windows.inform('公共增强核心已停止，已取消登录自启。'):windows.enabledNotice()
  },e=>{if (action!=='login') return windows.inform(e.message)}).catch(()=>{})
}
