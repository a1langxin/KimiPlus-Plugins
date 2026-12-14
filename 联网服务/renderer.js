const coreURL = 'http://127.0.0.1:48177'
const keys = {search:'metaso-search',reader:'metaso-reader'}
const names = {search:'联网搜索',reader:'网页抓取'}
const tools = {search:'WebSearch',reader:'FetchURL'}
const offline = '请依次双击「公共增强核心」里的「停用公共核心.vbs」和「启用公共核心.vbs」，然后刷新。'
const text = value=>typeof value==='string'?value.trim():''
class ServiceError extends Error {}
function publicURL(value) {
  try {
    const u = new URL(value), host = u.hostname.replace(/\.$/,'')
    return /^https?:$/.test(u.protocol) && !u.username && !u.password && host.includes('.') && !/^[\d.]+$|^\[|\.(localhost|internal|local|lan|home|invalid|test)$/i.test(host)?u:null
  } catch { return null }
}
function formatSearch(body,options) {
  let data
  try { data=JSON.parse(body) } catch { throw new ServiceError('无法解析秘塔搜索结果。') }
  if (data?.error || !Array.isArray(data?.webpages)) throw new ServiceError('秘塔没有返回网页搜索结果。')
  for (const name of ['includeSummary','conciseSnippet','includeRawContent']) {
    const flag = data.searchParameters?.[name]
    if (typeof flag==='boolean' && flag!==options[name]) throw new ServiceError('秘塔未接受设置：'+name+'。请检查接口权限。')
  }
  const results = []
  let summaries=0, originals=0
  for (const item of data.webpages) {
    const url = publicURL(item?.link)
    if (!url) continue
    const snippet = text(item.snippet)
    const summary = options.includeSummary?text(item.summary):''
    const raw = options.includeRawContent?text(item.rawContent)||text(item.content):''
    if (summary) summaries++
    if (raw) originals++
    const parts = [summary,(!summary || options.conciseSnippet)?snippet:'',raw]
    results.push({url:url.href,title:text(item.title)||url.hostname,date:text(item.date),snippet:[...new Set(parts.filter(Boolean))].join('\n\n')})
    if (results.length>=options.size) break
  }
  if (!results.length && data.webpages.length) throw new ServiceError('秘塔结果缺少可用的网页链接。')
  const info = [`返回 ${results.length} 条结果`]
  if (options.includeSummary) info.push(`摘要 ${summaries} 条`)
  if (options.includeRawContent) info.push(`原文 ${originals} 条`)
  return {value:results,info:info.join('，')}
}
async function request(ctx,task,signal,temporary=false) {
  const {type,input,settings} = task, search = type==='search'
  if (search? !text(input) : type!=='reader' || !publicURL(input)) throw new ServiceError('请检查搜索词或公开网页地址。')
  const {size,includeSummary,conciseSnippet,includeRawContent} = settings.search
  const body = search?{q:input,scope:'webpage',size:String(size),includeSummary,conciseSnippet,includeRawContent}:{url:input}
  const credential = temporary?'metaso-test':search||settings.reader.reuse?keys.search:keys.reader
  const options = {method:'POST',credential,headers:{'Content-Type':'application/json',Accept:search?'application/json':'text/plain'},body:JSON.stringify(body)}
  const timeout = AbortSignal.timeout(18000)
  let response
  try {
    response = await ctx.net.fetch(search?'https://metaso.cn/api/v1/search':'https://metaso.cn/api/v1/reader',options,{signal:AbortSignal.any([signal,timeout])})
  } catch { throw new ServiceError(timeout.aborted?'秘塔请求超时。':'请检查网络、秘塔密钥与插件授权。') }
  const {status,body:result} = response
  if (response.redirectTo) throw new ServiceError('秘塔返回重定向，请检查接口。')
  if (status!==200) throw new ServiceError([401,403].includes(status)?'秘塔认证失败，请检查密钥和账号权限。':[402,429].includes(status)?'秘塔额度或频率受限。':`秘塔请求失败（HTTP ${status}）。`)
  if (new TextEncoder().encode(result).length>=8*1024*1024) throw new ServiceError('超过宿主 8 MB 上限，请减少结果数量或关闭原文。')
  if (search) return formatSearch(result,settings.search)
  if (!text(result) || /json|html/i.test(response.headers?.['content-type']||'') || /^\s*(?:<!doctype html|<html\b|\{\s*"(?:error|code|message)"\s*:)/i.test(result)) throw new ServiceError('秘塔未返回 Markdown 正文。')
  return {value:result,info:`收到 ${result.length} 个字符的 Markdown 正文`}
}
async function credentials(ctx) {
  const {items} = await ctx.core.request('credentials.list',{})
  if (!Array.isArray(items)) throw new ServiceError('请检查插件的凭据权限。')
  return Object.fromEntries(items.map(item=>[item.name,item]))
}
function bridge(ctx,signal) {
  let connecting, listening=false, retry, delay=1500
  async function send(action,params={}) {
    signal.throwIfAborted()
    let response
    try {
      response = await ctx.net.fetch(coreURL+'/v1/metaso',{method:'POST',credential:'metaso-local',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...params})},{signal})
    } catch { throw new ServiceError(offline) }
    signal.throwIfAborted()
    let result
    try { result=JSON.parse(response.body) } catch { throw new ServiceError(offline) }
    if (response.status===401) throw new ServiceError(offline)
    if (response.status!==200 || result.error) throw new ServiceError(result.error||offline)
    return result.value
  }
  async function initialize() {
    const name = 'metaso-local', entry=(await credentials(ctx))[name]
    if (!entry?.usable) {
      if (entry?.stored) throw new ServiceError('请先解锁 KimiCode+ 凭据库。')
      const value = Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
      signal.throwIfAborted()
      await ctx.core.request('credentials.save',{name,value})
      if (!(await credentials(ctx))[name]?.usable) throw new ServiceError('本机连接凭据不可用。')
    }
    const version = await send('initialize')
    if (!/^1\.(?:[2-9]|\d{2,})\./.test(version)) throw new ServiceError(offline)
  }
  async function connect() {
    connecting ??= initialize().catch(e=>{connecting=null;throw e})
    await connecting
  }
  async function answer(task) {
    let payload
    try { payload={value:(await request(ctx,task,signal)).value} }
    catch (e) { payload={error:e instanceof ServiceError?e.message:'秘塔请求失败。'} }
    if (signal.aborted) return
    const {id}=task, raw=JSON.stringify(payload), chunkSize=128*1024
    if (raw.length<=chunkSize) return send('reply',{id,...payload})
    try {
      for (let offset=0;offset<raw.length;) {
        let end=Math.min(offset+chunkSize,raw.length)
        if (/[\uD800-\uDBFF]/.test(raw[end-1])) end--
        if (!await send('part',{id,offset,chunk:raw.slice(offset,end),done:end===raw.length})) return
        offset=end
      }
    } catch {
      if (!signal.aborted) await send('reply',{id,error:'秘塔长文传输中断，请重试。'})
    }
  }
  function schedule() {
    if (signal.aborted || retry) return
    connecting=null
    retry=setTimeout(()=>{retry=null;void start()},delay)
    delay=Math.min(30000,delay*2)
  }
  async function start() {
    if (listening || signal.aborted) return
    listening=true
    clearTimeout(retry); retry=null
    try {
      await connect()
      while (!signal.aborted) {
        const task=await send('receive')
        delay=1500
        if (task) void answer(task).catch(schedule)
      }
    } catch { schedule() }
    finally { listening=false }
  }
  signal.addEventListener('abort',()=>clearTimeout(retry),{once:true})
  void start()
  return async (action,params)=>{
    try {
      await connect()
      void start()
      return await send(action,params)
    } catch(e) { if (e.message===offline) schedule(); throw e }
  }
}

function node(parent,tag,label,cls) {
  const el=parent.ownerDocument.createElement(tag)
  if (label!=null) el.textContent=label
  if (cls) el.className=cls
  parent.append(el)
  return el
}
function button(parent,label,action) {
  const el=node(parent,'button',label)
  el.type='button'; el.onclick=action
  return el
}
function field(parent,title,name,type,items) {
  const label=node(parent,'label',title,'field')
  const input=node(label,type==='select'?'select':'input')
  input.name=name
  if (items) for (const [value,caption] of items) node(input,'option',caption).value=value
  else input.type=type
  return input
}
function check(parent,name,title) {
  const label=node(parent,'label',null,'check')
  const input=node(label,'input')
  input.type='checkbox'; input.name=name
  node(label,'span',title)
  return input
}
function webPanel(ctx,target,rpc) {
  const host=node(target,'section')
  host.dataset.ekdpOwned='';host.lang='zh-CN'
  host.style.cssText='display:block;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;flex:1'
  const root=host.attachShadow({mode:'open'})
  const theme=t=>{host.style.colorScheme=t?.scheme==='dark'?'dark':'light'}
  theme(ctx.ui.theme())
  const watch=ctx.ui.onThemeChange?.(theme)
  node(root,'style',`
    :host{font:13px/1.55 var(--font-ui,system-ui,sans-serif);color:inherit;--ink:light-dark(#145cbc,#92c1ff);--muted:light-dark(#606775,#b1b8c5);--line:color-mix(in srgb,currentColor 16%,transparent);--tint:color-mix(in srgb,currentColor 5%,transparent);--bad:light-dark(#ae3027,#ffaaa1);accent-color:var(--ink)}
    *{box-sizing:border-box;min-width:0;overflow-wrap:anywhere}.shell [hidden]{display:none}
    .shell{display:flex;height:100%;flex-direction:column;user-select:text}
    header,footer,.check,summary{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    header{padding:12px 15px;border-bottom:1px solid var(--line)}header b{font-size:15px;flex:1}
    main{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 15px 18px;scrollbar-width:thin}
    details{border-bottom:1px solid var(--line);padding:13px 0}summary{cursor:pointer;font-weight:600}summary::before{content:'›';font-size:17px}details[open]>summary::before{transform:rotate(90deg)}
    small,p,output{display:block;margin:6px 0;color:var(--muted);font-size:12px}summary small{margin:0 0 0 auto;font-weight:400}output:empty{display:none}output{padding:9px 15px}.error{color:var(--bad)}
    fieldset{border:0;padding:0;margin:0}.field{display:grid;gap:4px;margin:12px 0;font-weight:500}.check{cursor:pointer;min-height:36px;flex-wrap:nowrap}
    input,select,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;padding:6px 9px;background:var(--tint);max-width:100%}
    input:not([type=checkbox]),select{width:100%}input[type=checkbox]{margin:0;inline-size:1.2em;block-size:1.2em;flex:none;cursor:pointer}option{color:CanvasText;background:Canvas}
    button{cursor:pointer;background:transparent;padding:5px 10px;min-height:31px}button:disabled,fieldset:disabled{cursor:default;opacity:.65}
    button:not(:disabled):hover{color:var(--ink);background:var(--tint)}button.primary,button.primary:not(:disabled):hover{background:var(--ink);color:light-dark(white,#142842);border-color:transparent}
    :focus-visible{outline:2px solid var(--ink);outline-offset:2px}:user-invalid{border-color:var(--bad)}footer{margin:14px 0 3px;justify-content:flex-end}footer button:first-child{margin-right:auto}
    @media(pointer:coarse){.check,button{min-height:48px}}
  `)
  const shell=node(root,'div',null,'shell'), head=node(shell,'header')
  node(head,'b','秘塔联网服务')
  const refresh=button(head,'刷新设置',()=>reload())
  const main=node(shell,'main'), status=node(shell,'output')
  status.setAttribute('role','status')
  const panelEvents=new AbortController(), {signal}=panelEvents
  let config,stored={},busy=false
  const dirty=new Set(), forms={}
  function say(message='',error=false) {
    if (signal.aborted) return
    status.textContent=message;status.className=error?'error':''
  }
  function lock(flag) {
    busy=flag;refresh.disabled=flag
    for (const form of Object.values(forms)) form.group.disabled=flag||!config
  }
  function showError(e) { say(e instanceof ServiceError?e.message:'请检查 KimiCode+ 授权、凭据和公共核心连接。',true) }
  function makeForm(type) {
    const search=type==='search',tool=tools[type]
    const section=node(main,'details');section.open=search
    const title=node(section,'summary',names[type]+' · '+tool)
    const state=node(title,'small','正在读取')
    const form=node(section,'form');form.method='post';form.setAttribute('aria-label',names[type]+'设置')
    const group=node(form,'fieldset');group.disabled=true
    node(group,'legend',tool+' 服务设置').hidden=true
    const enabled=field(group,'服务商','enabled','select',[['false','Kimi Code 默认'],['true','秘塔 AI 搜索']])
    const options=node(group,'div')
    node(options,'small',search?'WebSearch 会把搜索词发送给 metaso.cn。':'FetchURL 会把网页地址发送给 metaso.cn，返回 Markdown 正文。')
    const reuse=search?null:check(options,'reuse','复用联网搜索的 API Key')
    const help=node(options,'small');help.id=type+'-help'
    const key=field(options,'秘塔 API Key','key','password')
    key.autocomplete='new-password';key.spellcheck=false;key.maxLength=512
    key.setAttribute('aria-describedby',help.id)
    const inputs={}
    if (search) {
      inputs.size=field(options,'返回数量','size','select',[5,10,20].map(n=>[n,n+' 条']))
      inputs.includeSummary=check(options,'includeSummary','摘要')
      inputs.conciseSnippet=check(options,'conciseSnippet','精简片段')
      inputs.includeRawContent=check(options,'includeRawContent','包含网页原文')
      node(options,'small','原文会增加用量。精简片段仅作用于片段，摘要和原文可分别开启。')
    } else {
      inputs.reuse=reuse
      inputs.fallback=check(options,'fallback','秘塔抓取失败时改用本地抓取')
      node(options,'small','关闭后，秘塔返回错误时向 AI 提示抓取失败。若核心离线，客户端仍可自行回退。')
    }
    const clear=check(group,'clearKey',search?'删除已保存的搜索密钥':'删除已保存的独立抓取密钥')
    const info=node(group,'small')
    const actions=node(group,'footer')
    button(actions,'恢复默认',()=>{fill(config.defaults[type]);changed()})
    const test=button(actions,search?'测试搜索':'测试抓取',()=>submit(true))
    node(actions,'button','保存','primary').type='submit'
    const recent=node(form,'small')
    const on=()=>enabled.value==='true'
    const shared=()=>!search && reuse.checked
    function sync() {
      const saved=stored[keys[type]]?.stored, own=on()&&!shared()
      options.hidden=test.hidden=!on()
      key.disabled=key.parentElement.hidden=!own
      key.required=own&&!saved
      key.placeholder=saved?'已保存，留空保留现有密钥':'请输入秘塔 API Key'
      help.textContent=shared()?(stored[keys.search]?.usable?'使用已保存的搜索密钥。':'请先保存搜索密钥，或取消复用。'):'密钥由 KimiCode+ 凭据库加密保存。'
      clear.parentElement.hidden=own||!saved
      if (clear.parentElement.hidden) clear.checked=false
      info.textContent=on()?'测试会调用一次秘塔接口，可能消耗额度。保存后应用到本机 Kimi Code。':'保存后该工具使用切换前的服务。'
    }
    function fill(values) {
      enabled.value=String(values.enabled)
      for (const [k,input] of Object.entries(inputs)) {
        if (k==='size') input.value=String(values[k]); else input.checked=values[k]
      }
      key.value='';clear.checked=false;sync()
    }
    function changed() {dirty.add(type);sync();state.textContent='未保存';say()}
    function update(verified=false) {
      if (!dirty.has(type)) state.textContent=config.conflict[type]?'配置冲突':!verified?'待核对':config.active[type]?'秘塔已接入':'默认服务'
      const log=config.last?.[type]
      recent.hidden=!log
      if (log) recent.textContent=`最近内置调用 ${new Date(log.time).toLocaleTimeString()} · `+(log.error?log.error+(log.fallback?' 已请求本地回退。':''):`秘塔返回 ${log.count} ${search?'条':'个字符'}`)
      sync()
    }
    function values() {
      const result={enabled:on()}
      for (const [k,input] of Object.entries(inputs)) result[k]=k==='size'?Number(input.value):input.checked
      return result
    }
    async function submit(testing) {
      if (busy||!config||!form.reportValidity()) return
      const value=key.disabled?'':key.value.trim(), next=values(), name=keys[type]
      const selected=shared()?keys.search:name, remove=clear.checked
      let keySaved=false
      if (value && !/^[\x21-\x7e]{1,512}$/.test(value)) return say('请填写单个 API Key，去掉空格和请求头。',true)
      if (on()&&!value&&!stored[selected]?.usable) return say(shared()?'请先保存搜索密钥或取消复用。':'请填写密钥或解锁凭据库。',true)
      if (clear.checked&&search&&config.settings.reader.enabled&&config.settings.reader.reuse) return say('抓取正在复用搜索密钥，请先切换抓取设置。',true)
      if (!testing && !confirm(`保存${names[type]}设置？\n${tool} 将使用${on()?'秘塔 AI 搜索':'原有服务'}。公共核心将按需备份并更新本机 config.toml。${clear.checked?'\n同时删除已保存的密钥。':''}`)) return
      lock(true);say(testing?'正在测试秘塔接口…':'正在保存并核对设置…')
      try {
        if (testing) {
          const started=Date.now()
          if (value) await ctx.core.request('credentials.save',{name:'metaso-test',value})
          try {
            const task={type,input:search?'Node.js 官方文档':'https://example.org/',settings:{...config.settings,[type]:next}}
            const result=await request(ctx,task,signal,!!value)
            say(`${result.info}，耗时 ${((Date.now()-started)/1000).toFixed(1)} 秒。`)
          } finally { if (value) await ctx.core.request('credentials.delete',{name:'metaso-test'}) }
          return
        }
        const fresh=await rpc('read')
        if (fresh.revision!==config.revision) throw new ServiceError('设置已被其他面板更新，请刷新后重试。')
        signal.throwIfAborted()
        if (value) {
          await ctx.core.request('credentials.save',{name,value})
          stored=await credentials(ctx)
          if (!stored[name]?.usable) throw new ServiceError('密钥保存失败，请检查凭据库。')
          keySaved=true
          key.value=''
          sync()
        }
        signal.throwIfAborted()
        const saved=await rpc('save',{type,values:next,revision:config.revision})
        if (remove) await ctx.core.request('credentials.delete',{name})
        await readBack(type,saved.revision)
        if (remove&&stored[name]?.stored) throw new ServiceError('密钥仍在凭据库中，请重试删除。')
        say(`已保存。${tool} 已切换到${next.enabled?'秘塔':'原有服务'}。`+(search&&next.enabled?'当前会话若缺少 WebSearch，请新建会话。':''))
      } catch(e) {
        if (keySaved) say('密钥已保存。'+(e instanceof ServiceError?e.message:'请刷新后核对联网设置。'),true)
        else showError(e)
      } finally {lock(false)}
    }
    form.oninput=changed
    form.onsubmit=e=>{e.preventDefault();void submit(false)}
    sync()
    return {group,fill,update,unavailable:()=>{state.textContent='未连接'}}
  }
  for (const type of Object.keys(names)) forms[type]=makeForm(type)
  async function readBack(changed,revision) {
    const [current,items]=await Promise.all([rpc('read'),credentials(ctx)])
    signal.throwIfAborted()
    if (revision && current.revision!==revision) throw new ServiceError('保存后设置已变化，请刷新。')
    const old=!current.revision?await ctx.storage.get('settings'):null
    signal.throwIfAborted()
    config=current;stored=items
    for (const [type,form] of Object.entries(forms)) {
      if (!changed || changed===type) {
        dirty.delete(type)
        const settings={...config.settings[type]}
        if (old?.[type]) for (const k of Object.keys(settings)) {
          if (k!=='enabled' && typeof old[type][k]===typeof settings[k]) settings[k]=old[type][k]
        }
        form.fill(settings)
      }
      form.update()
    }
    for (let i=0;i<8;i++) {
      if (i && !config.connected) config=await rpc('read')
      const data=await ctx.core.request('config.get',{})
      signal.throwIfAborted()
      const services=data?.services||{}
      let complete=true
      for (const [type,form] of Object.entries(forms)) {
        const search=type==='search', entry=search?services.moonshotSearch||services.moonshot_search:services.moonshotFetch||services.moonshot_fetch
        const address=entry?.baseUrl??entry?.base_url
        const verified=!config.conflict[type] && (!config.active[type] || config.connected) && config.active[type]===config.settings[type].enabled && config.active[type]===(address===coreURL+'/v1/web/'+(search?'search':'fetch'))
        form.update(verified)
        if (!verified && (!changed || type===changed)) complete=false
      }
      if (complete) return
      await new Promise(resolve=>setTimeout(resolve,300));signal.throwIfAborted()
    }
    throw new ServiceError('工具配置尚未生效。请检查外部配置、环境变量或重启 Kimi Code 后刷新。')
  }
  async function reload() {
    if (busy || dirty.size&&!confirm('刷新会丢弃未保存的联网设置，继续？')) return
    const initial=!config
    lock(true);say('正在核对服务配置…')
    try {
      try {await readBack()} catch(e) {
        if (!initial || signal.aborted || e instanceof ServiceError) throw e
        await new Promise(resolve=>setTimeout(resolve,450))
        signal.throwIfAborted()
        await readBack()
      }
      say(config.revision?'已核对本机联网设置。':'请选择服务商并保存，分别启用内置工具。')
    } catch(e) {
      if (!config) for (const form of Object.values(forms)) form.unavailable()
      showError(e)
    } finally {lock(false)}
  }
  void reload()
  return ()=>{panelEvents.abort();watch?.dispose();host.remove()}
}
export function activate(ctx) {
  if (!ctx.rightPanel || !ctx.entry) throw Error('请授权右侧面板和菜单入口。')
  const events=new AbortController(), rpc=bridge(ctx,events.signal)
  const title='秘塔联网服务'
  const panel=ctx.rightPanel.mount({title,width:440,render:target=>webPanel(ctx,target,rpc)})
  const entry=ctx.entry.add({id:'open',title,icon:'M4 4h16v12H8l-4 4zM8 9h8m-8 4h5',open:()=>panel.open()})
  ctx.onDispose(()=>{events.abort();entry.dispose();panel.dispose()})
}
