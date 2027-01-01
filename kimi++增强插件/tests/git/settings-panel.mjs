const result=document.querySelector('#result'), slot=document.querySelector('#slot'), managed=document.querySelector('aside')
const check=(ok,why)=>{if (!ok) throw Error(why)}
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(read,why) {
  for (let n=0;n<120;n++) {
    const value=read()
    if (value) return value
    await pause(20)
  }
  throw Error(why)
}
async function fromBlob(source) {
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(source),char=>char.charCodeAt(0))],{type:'text/javascript'}))
  try { return await import(url) } finally { URL.revokeObjectURL(url) }
}

const state={sid:'session_first',prefs:{enabled:false,hover:true,count:true,interval:30},reads:0,pings:0,registrations:0,calls:0}
let assetGate, renderGate, lateCleanup=0
window.trackGitForm=async (render,ctx,mount,signal)=>{
  const gate=signal && renderGate
  const cleanup=await render(ctx,mount,signal)
  if (gate) { await gate.promise; return ()=>{lateCleanup++;cleanup?.()} }
  return cleanup
}
const instrumented=settingsAsset.replace('export async function renderSettings','async function originalSettings')+
  '\nexport const renderSettings = (...args) => window.trackGitForm(originalSettings,...args)'
const toolbarRoot='C:\\work\\fixture'
const ctx={
  activeSessionId:()=>state.sid,
  onDispose(fn){state.dispose=fn},
  ui:{mount(type,render){check(type==='composer-toolbar','工具栏注册位置');return {dispose:render(slot)}}},
  entry:{add(entry){
    if (state.denyEntry) throw Error('未授权入口')
    check(entry.id==='settings' && entry.title==='Git 设置' && entry.icon,'入口声明')
    state.registrations++;state.entry=entry
    return {dispose(){if(state.entry===entry) state.entry=null}}
  }},
  rightPanel:{mount({title,width,render}){
    check(title==='Git 设置' && width===420,'右栏配置')
    const target=document.createElement('div');target.hidden=true;target.style.height='340px';target.style.width='288px'
    document.body.append(target);state.target=target
    const off=render(target)
    state.close=()=>{target.hidden=true}
    state.reopen=()=>{target.hidden=false}
    return {open:state.reopen,dispose(){off();target.remove()}}
  }},
  assets:{async readText(path){
    check(path==='assets/settings.mjs','专用设置资产')
    state.reads++
    if (assetGate) return assetGate.promise
    return instrumented
  }},
  storage:{
    async get(name){
      if(name!=='preferences') return
      if(state.readGate) return state.readGate.promise
      return structuredClone(state.prefs)
    },
    async set(name,prefs){if(name==='preferences' && !state.refuse) state.prefs=structuredClone(prefs)},
  },
  core:{async request(name){
    if(name==='credentials.list') return {items:[{name:'git-local',usable:true}]}
    if(name==='sessions.view') return {session:{cwd:toolbarRoot}}
    throw Error(name)
  }},
  net:{async fetch(url,init,{signal}){
    check(url==='http://127.0.0.1:48177/v1/git' && init.credential==='git-local','仅走具名凭据的替身')
    state.calls++
    const {action}=JSON.parse(init.body)
    if(action==='ping') {
      state.pings++
      if(state.pingGate) {state.pingGate.signal=signal;return state.pingGate.promise}
      if(state.offline) return {status:401,body:'{}'}
    }
    const values={repositories:{roots:[toolbarRoot],projectId:'p1'},summary:{branch:'main',count:1},overview:{root:toolbarRoot,branch:'main',files:[],revision:'fixture'}}
    return {status:200,body:JSON.stringify({value:values[action] || '1.13.2'})}
  }},
}

const settings=()=>state.target.querySelector('section')?.shadowRoot
const field=(name,form=settings())=>form?.querySelector('[name='+name+']')
const ready=()=>until(()=>field('enabled') && !field('enabled').disabled && settings(),'表单未加载')
const frame=()=>pause(30)

async function main() {
  const [{activate},{renderSettings}]=await Promise.all(sources.map(fromBlob))
  state.denyEntry=true;activate(ctx)
  check(!state.target.isConnected && !state.entry,'入口授权失败释放已注册右栏')
  state.dispose();state.denyEntry=false;activate(ctx)
  const first=state.target
  await frame()
  check(state.reads===0 && !settings() && state.pings===0,'激活隐藏不加载表单或检查连接')

  assetGate=Promise.withResolvers();state.entry.open()
  await until(()=>state.reads===1,'首次资产载入')
  state.close();await frame()
  check(!settings() && !first.firstElementChild.childElementCount,'关闭后及时释放内层')
  assetGate.reject(Error('fixture asset unavailable'));assetGate=null
  await frame()
  check(!first.querySelector('button'),'过期加载错误不显示')
  assetGate=Promise.withResolvers();state.entry.open()
  await until(()=>state.reads===2,'重新打开重试读取')
  assetGate.reject(Error('retryable'));assetGate=null
  const retry=await until(()=>first.querySelector('button'),'本轮显示重试按钮')
  retry.click()
  let form=await ready()
  check(state.reads===3 && !field('enabled').checked && field('interval').disabled,'停用工具栏后可从右栏打开')
  state.entry.open();state.entry.open();await frame()
  check(settings()===form && first.querySelectorAll('section').length===1,'重复打开只留一个表单')

  field('enabled').click()
  await until(()=>state.prefs.enabled && !field('interval').disabled,'从右栏重新启用')
  const releaseManaged=await renderSettings(ctx,managed)
  const other=managed.querySelector('section').shadowRoot
  field('interval',other).value='15';field('interval',other).dispatchEvent(new Event('change'))
  await until(()=>state.prefs.interval===15 && field('interval').value==='15','旧入口保存，右栏同步')
  field('hover').click();await until(()=>!state.prefs.hover && !field('hover',other).checked,'右栏保存，旧入口同步')
  state.refuse=true;field('count').click()
  await until(()=>form.querySelector('output').value.includes('保存失败'),'写入失败提示')
  check(field('count').checked && state.prefs.count,'失败后计数选项回退')
  state.refuse=false;field('count').click();await until(()=>!state.prefs.count && !field('count',other).checked,'计数写入')

  state.offline=true;form.querySelector('button').click()
  await until(()=>form.querySelector('#connection').value.includes('更新公共核心.vbs'),'离线引导')
  state.offline=false;form.querySelector('button').click()
  await until(()=>form.querySelector('#connection').value.includes('1.13.2 已连接'),'连接回包')
  const request=state.pingGate=Promise.withResolvers();form.querySelector('button').click()
  await until(()=>request.signal,'有在途的连接检查')
  state.sid='session_next';window.dispatchEvent(new Event('popstate'))
  check(state.registrations===1 && settings()===form,'切会话不重复注册或卸载设置')
  state.close();state.reopen()
  await until(()=>request.signal.aborted && settings() && settings()!==form,'同一轮内快速关闭重开取消请求')
  request.resolve({status:200,body:'{"value":"1.13.2"}'});state.pingGate=null
  form=await ready()
  check(!form.querySelector('#connection').value && field('interval').value==='15' && !field('hover').checked && !field('count').checked,'切回重读已保存偏好，不接收旧连接结果')

  state.close();await frame()
  const deferred=renderGate=Promise.withResolvers();state.reopen();await ready()
  state.close();await frame()
  check(!settings(),'尚未返回 cleanup 时关闭也移除旧界面')
  renderGate=null;state.reopen();form=await ready()
  deferred.resolve();await until(()=>lateCleanup===1,'晚到 cleanup 执行一次')
  check(settings()===form,'晚到清理不影响新一轮')
  state.close();await frame()
  const read=state.readGate=Promise.withResolvers();state.reopen()
  await until(()=>field('enabled')?.disabled,'表单正在读取偏好')
  state.dispose();state.dispose();releaseManaged()
  const stopped=state.calls
  read.resolve({enabled:true});await pause(850)
  check(state.calls===stopped && !first.isConnected && !state.entry && !slot.childElementCount && !managed.childElementCount && lateCleanup===1,'停用后无表单、入口、迟到轮询和监听副作用')
  result.textContent='PASS'
}

main().catch(error=>{result.textContent=error.stack || error.message}).finally(()=>fetch('/done'))
