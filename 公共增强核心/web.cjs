const {randomUUID} = require('node:crypto')
const {isIP} = require('node:net')
const webConfig = require('./web-config.cjs')

function publicURL(text) {
  if (typeof text!=='string' || text.length>8192 || !/^https?:\/\//i.test(text)) return false
  try {
    const u = new URL(text), host=u.hostname.replace(/\.$/,'')
    return !u.username && !u.password && host.includes('.') && !isIP(host) && !host.startsWith('[') && !/\.(localhost|internal|local|lan|home|invalid|test)$/i.test(host)
  } catch { return false }
}
function searchResults(items,limit) {
  if (!Array.isArray(items)) throw Error()
  return items.slice(0,limit).map(item=>{
    if (!publicURL(item.url) || typeof item.snippet!=='string' || typeof item.title!=='string') throw Error()
    const site_name = new URL(item.url).hostname
    return {title:item.title||site_name,url:item.url,snippet:item.snippet,site_name,date:typeof item.date==='string'?item.date:''}
  })
}
module.exports = function webService(store,home,port) {
  let config
  try { config = webConfig(store,home,port) }
  catch (e) {
    const error=e instanceof webConfig.ConfigError?e.message:'无法加载联网设置，请核对公共核心数据目录。'
    return {
      startLease(){},stopLease(){},suspend(){},
      handle:()=>({error}),serve:(type,key,body,signal,send)=>send(503,{error})
    }
  }
  const pending = new Map(), waiting = new Set(), last = {}
  let lease, connected = false
  function dispatch() {
    for (const job of pending.values()) {
      if (job.delivered) continue
      const waiter = waiting.values().next().value
      if (!waiter) break
      job.delivered = true
      waiter(job.task)
    }
  }
  function startLease() {
    clearTimeout(lease)
    lease = setTimeout(()=>{try { suspend() } catch {}},45000)
    lease.unref()
  }
  function suspend() {
    clearTimeout(lease)
    connected = false
    for (const done of waiting) done(null)
    for (const job of pending.values()) job.finish({error:'秘塔插件已断开。'})
    config.sync(false)
  }
  function receive(signal) {
    if (waiting.size>=4) return {error:'联网服务连接过多。'}
    if (!connected) config.sync(true)
    connected = true
    startLease()
    return new Promise(resolve=>{
      const abort = ()=>done(null)
      const timer = setTimeout(abort,12000)
      function done(task) {
        waiting.delete(done)
        clearTimeout(timer)
        signal.removeEventListener('abort',abort)
        resolve({value:task})
      }
      waiting.add(done)
      signal.addEventListener('abort',abort,{once:true})
      if (signal.aborted) abort()
      else dispatch()
    })
  }
  function submit(type,input,signal) {
    const id = randomUUID(), task = {id,type,input,settings:config.settings}
    return new Promise(resolve=>{
      const abort = ()=>finish({error:'秘塔请求已取消。'})
      const timer = setTimeout(()=>finish({error:'秘塔请求超时，请检查插件连接。'}),22000)
      function finish(reply) {
        if (!pending.delete(id)) return
        clearTimeout(timer)
        signal.removeEventListener('abort',abort)
        resolve(reply)
      }
      pending.set(id,{task,finish,delivered:false})
      signal.addEventListener('abort',abort,{once:true})
      if (signal.aborted) abort()
      else dispatch()
    })
  }
  async function serve(type,key,body,signal,send) {
    if (!config.authorize(type,key)) return send(401,{error:'请刷新秘塔面板并核对联网设置。'})
    const search = type==='search', input = search?body?.text_query:body?.url
    const settings = config.settings[type]
    const fail = message=>{
      last[type] = {time:Date.now(),error:message,fallback:!!settings.fallback}
      // FetchURL 对所有非 200 响应都会自动改用本地抓取。
      if (!search && !settings.fallback) return send(200,`【秘塔抓取失败，已关闭本地回退】${message} 本次未取得网页正文。`)
      send(502,{error:message})
    }
    if (search ? typeof input!=='string'||!input.trim()||input.length>8192 : !publicURL(input)) {
      return send(search?400:200,search?{error:'搜索词无效。'}:'【秘塔抓取失败】仅支持公开 HTTP(S) 网页域名。')
    }
    if (!connected) return fail('请检查 KimiCode+ 联网服务插件是否已启用。')
    if (pending.size>=16) return fail('并发请求过多，请稍后重试。')
    const reply = await submit(type,input,signal)
    if (signal.aborted) return
    if (reply.error) return fail(String(reply.error).slice(0,180))
    try {
      const result = search?searchResults(reply.value,settings.size):reply.value
      if (!search && (typeof result!=='string' || !result.trim())) throw Error()
      last[type] = {time:Date.now(),count:result.length}
      send(200,search?{search_results:result}:result)
    } catch { fail('秘塔返回的数据格式有误。') }
  }
  return {
    serve,suspend,startLease,stopLease:()=>clearTimeout(lease),
    get busy(){return pending.size>0},
    async handle(input,jobs,signal) {
      try {
        switch(input.action) {
          case 'receive': return await receive(signal)
          case 'part':
          case 'reply': {
            const job = pending.get(input.id)
            if (!job?.delivered) return {value:false}
            if (input.action==='reply') job.finish(input)
            else {
              const {chunk,offset,done} = input
              job.buffer ??= ''
              if (typeof chunk!=='string' || !chunk.length || chunk.length>128*1024 || offset!==job.buffer.length || offset+chunk.length>12*1024*1024 || typeof done!=='boolean') {
                job.finish({error:'秘塔长文超限或传输不完整，请减少结果数量。'})
                return {value:false}
              }
              job.buffer += chunk
              if (done) {
                try {
                  const result = JSON.parse(job.buffer)
                  if (!result || !Object.hasOwn(result,'value')) throw Error()
                  job.finish(result)
                } catch { job.finish({error:'无法解析秘塔长文，请重试。'}) }
              }
            }
            return {value:true}
          }
          case 'read': return {value:{...config.view(),last,connected}}
          case 'save': return {value:config.save(input)}
          default: return {error:'未知的联网设置操作。'}
        }
      } catch (error) {
        return {error:error instanceof webConfig.ConfigError?error.message:'无法更新联网配置，请检查 config.toml、备份文件和目录权限。'}
      }
    }
  }
}
