const output=document.querySelector('#result')
const errors=[]
addEventListener('error',e=>errors.push(e.message))
addEventListener('unhandledrejection',e=>errors.push(String(e.reason)))
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function check(ok,reason) { if (!ok) throw Error(reason) }
async function until(fn,reason) {
  for (let i=0;i<150;i++) {
    if (fn()) return
    await sleep(20)
  }
  throw Error(reason+' '+errors.join('; '))
}
async function rpc(params) {
  const response=await fetch('/mcp',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(params)})
  check(response.ok,'隔离配置接口 '+response.status)
  return response.json()
}

function mount(activate,project,width) {
  const target=document.createElement('div')
  target.style.width=width+'px'
  document.body.append(target)
  const state={session:project.sessionId,calls:0,closed:[],servers:[{name:'plugin-demo:search',status:'ready'}]}
  let open,unmount
  const ctx={
    activeSessionId:()=>state.session,
    onDispose(fn) { state.dispose=fn },
    entry:{add(opts) { open=opts.open;return {dispose:()=>state.closed.push('entry')} }},
    rightPanel:{mount(opts) {
      check(opts.width===660 && opts.title==='MCP 管理','面板元数据')
      return {open(){unmount=opts.render(target)},dispose(){unmount();state.closed.push('panel')}}
    }},
    ui:{theme:()=>({scheme:'light'}),onThemeChange(fn) { state.theme=fn;return {dispose:()=>state.closed.push('theme')} }},
    core:{async request(action,params,options) {
      state.calls++
      switch (action) {
        case 'credentials.list':return {items:[{name:'mcp-local',usable:true}]}
        case 'sessions.view':return params.id===project.sessionId?{cwd:project.cwd}:{}
        case 'tools.list':return {tools:state.tools || [{name:'mcp__alpha__read',description:'读取说明'},'mcp__alpha__list']}
        case 'mcp.servers':return state.runtime?state.runtime(params):{servers:state.servers}
        case 'runtime.info':return {capabilities:['mcp:probe']}
        case 'mcp.test':return state.probe(params,options.signal)
        default:throw Error('意外的宿主调用 '+action)
      }
    }},
    net:{async fetch(url,init,{signal}) {
      state.calls++
      state.life=signal
      check(url==='http://127.0.0.1:48177/v1/mcp' && init.credential==='mcp-local','配置桥接参数')
      const input=JSON.parse(init.body)
      if (state.offline) return {status:401,body:'{}'}
      const result=input.action==='toggle' && state.failToggle?{error:'模拟写入失败'}:await rpc(input)
      return {status:200,body:JSON.stringify(result)}
    }}
  }
  activate(ctx);open()
  const host=target.querySelector('[data-ekdp-owned]'), root=host.shadowRoot
  const get=selector=>root.querySelector(selector)
  const row=name=>Array.from(root.querySelectorAll('article')).find(article=>article.querySelector('.identity span').textContent===name)
  function click(text,parent=root) {
    const el=Array.from(parent.querySelectorAll('button')).find(el=>el.textContent===text || el.title===text)
    check(el?.getClientRects().length && !el.disabled,'按钮不可用：'+text)
    el.click()
  }
  function fill(selector,value) {
    const el=get(selector)
    check(el?.getClientRects().length && !el.disabled && !el.readOnly,'输入不可用：'+selector)
    el.value=value
    el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}))
  }
  return {target,host,root,get,row,click,fill,state}
}

async function exercise(activate,project) {
  const {target,host,root,get,row,click,fill,state}=mount(activate,project,660)
  await until(()=>row('search') && row('alpha'),'服务列表')
  check(get('.total small').textContent==='3' && row('same').textContent.includes('同名配置优先'),'项目覆盖')
  check(!row('search').querySelector('.switch') && !row('search').textContent.includes('编辑'),'插件只读')
  const select='select[name=scope]', search='input[type=search]'
  fill(search,'  ALPHA ')
  check(get('.total small').textContent==='1' && row('alpha') && !row('same'),'按名称搜索')
  fill(search,'NO_MATCH')
  check(get('.empty').textContent.includes('没有匹配'),'无匹配提示')
  fill(select,'project')
  check(get(search).value==='' && !row('alpha') && row('same').textContent.includes('stdio'),'项目作用域')
  fill(select,'user')
  const alpha=()=>row('alpha')
  const toggle=()=>alpha()?.querySelector('.switch')
  state.failToggle=true
  toggle().click()
  await until(()=>alpha().querySelector('output').textContent==='模拟写入失败','写入失败反馈')
  check(toggle().checked && !alpha().querySelector('.details').hidden && !get('.page').inert,'失败恢复')
  state.failToggle=false
  fill(search,'alpha')
  target.style.height='180px'
  for (const expected of [false,true]) {
    const prior=toggle()
    get('main').scrollTop=15
    prior.click()
    await until(()=>toggle()!==prior && toggle()?.checked===expected,'保存开关 '+expected)
    check(get(search).value==='alpha' && get('main').scrollTop===15,'开关保留搜索和滚动位置')
  }
  target.style.height=''
  click('新建')
  fill('#name','bad/name');click('JSON')
  check(root.activeElement===get('#name') && get('#error').textContent.includes('有效的服务器名称'),'切换时校验名称')
  fill('#name','draft');fill('#type','stdio');fill('#args','"unclosed');click('保存')
  check(root.activeElement===get('#args') && get('#error').textContent.includes('引号未闭合'),'参数错误聚焦')
  fill('#args','');fill('#env','{"x":3}');click('保存')
  check(root.activeElement===get('#env') && get('#error').textContent.includes('字符串键值对'),'环境变量错误聚焦')
  fill('#env','');click('保存')
  check(root.activeElement===get('#command') && get('#error').textContent.includes('本地启动命令'),'命令错误聚焦')
  click('JSON')
  fill('#json',JSON.stringify({draft:{command:'demo',cwd:'work',executor:'test',environmentId:'id',custom:1}}))
  click('表单');fill('#type','http');fill('#headers','{');click('保存')
  check(root.activeElement===get('#headers') && get('#error').textContent.includes('请求头'),'请求头错误聚焦')
  fill('#headers','');click('JSON')
  check(JSON.stringify(JSON.parse(get('#json').value).draft)===JSON.stringify({type:'http',custom:1,url:''}),'本地切远端字段取舍')
  fill('#json',JSON.stringify({draft:{url:'https://example.invalid',auth:{},bearerTokenEnvVar:'X',custom:1}}))
  click('表单');fill('#type','stdio');click('JSON')
  check(JSON.stringify(JSON.parse(get('#json').value).draft)===JSON.stringify({type:'stdio',custom:1,command:''}),'远端切本地字段取舍')
  click('取消');click('新建')
  fill('#name','beta');fill('#type','sse');fill('#timeout','0');click('保存')
  check(root.activeElement===get('#timeout') && get('#error').textContent.includes('超时'),'超时校验与聚焦')
  fill('#timeout','2000');fill('#url','bad');click('JSON')
  check(JSON.parse(get('#json').value).beta.url==='bad','草稿切换')
  click('保存')
  check(root.activeElement===get('#json') && get('#error').textContent.includes('HTTP'),'保存地址校验')
  fill('#json','{');click('表单')
  check(get('#error').textContent.includes('JSON 格式') && get('#json').getAttribute('aria-invalid')==='true','无效 JSON')
  const url='https://example.invalid/mcp'
  fill('#json',JSON.stringify({mcpServers:{beta:{type:'sse',url,startupTimeoutMs:2000,custom:{nested:42}}}}))
  click('表单')
  check(get('#type').value==='sse' && get('#url').value===url && get('#timeout').value==='2000','JSON 回填')
  const probes=[]
  state.servers.push({name:'beta',config:{url}})
  state.probe=({name})=>{ probes.push(name);return {tools:['fetch']} }
  click('保存')
  await until(()=>row('beta')?.textContent.includes('测试成功'),'保存后自动探测')
  check(probes.join(',')==='beta' && get('.notice').textContent.includes('配置已保存'),'探测范围和保存提示')
  click('新建');fill('#name','beta');fill('#url',url);click('保存')
  check(get('#error').textContent.includes('同名') && root.activeElement===get('#name'),'同名检查')
  fill('#name','extra');click('JSON');fill('#json',JSON.stringify({one:{url},two:{url}}));click('表单')
  check(get('#error').textContent.includes('一次编辑一个'),'多条配置切换限制')
  click('取消')
  fill(select,'project')
  click('新建');click('JSON')
  const batch={one:{url},two:{url},three:{url},four:{command:'local'}}
  fill('#json',JSON.stringify({mcpServers:batch}))
  state.servers.push(...Object.entries(batch).map(([name,config])=>({name,config})))
  const running=[], completed=[]
  state.probe=({name,cwd})=>new Promise(resolve=>{
    check(cwd===project.cwd,'项目探测路径')
    running.push(name)
    completed.push(()=>resolve({tools:[]}))
  })
  click('保存')
  await until(()=>running.length>=2,'批量保存后自动探测')
  await sleep(50)
  check(running.join(',')==='one,two','自动测试并发上限')
  completed[1]()
  await until(()=>running.length===3,'释放一个探测名额')
  completed[0]();completed[2]()
  await until(()=>['one','two','three'].every(name=>row(name)?.textContent.includes('测试成功')),'批量连接状态')
  check(running.join(',')==='one,two,three','本地命令不自动探测')
  fill(select,'user')
  state.servers=state.servers.slice(0,2)
  alpha().querySelector('.item').click();click('编辑',alpha())
  check(get('#name').readOnly && get('#headers').value.includes('保留原值'),'编辑时保留名称和遮罩')
  click('JSON')
  const original=get('#json').value
  fill('#json',JSON.stringify({renamed:{url}}));click('表单')
  check(get('#error').textContent.includes('保留原服务器名称') && root.activeElement===get('#json'),'编辑时禁止改名')
  fill('#json',original);click('表单')
  const prompts=[]
  window.confirm=message=>{prompts.push(message);return false}
  fill('#url',url+'/change');click('保存')
  fill('#url',url);fill('#headers','');click('保存')
  check(prompts.length===2 && prompts[0].includes('新目标') && prompts[1].includes('移除'),'敏感字段确认')
  click('取消')
  const {value}=await rpc({action:'list',scope:'user'})
  check((await rpc({action:'save',scope:'user',revision:value.revision,entries:{external:{command:'external'}}})).value,'外部更新')
  toggle().click()
  await until(()=>alpha().textContent.includes('配置已变化'),'版本冲突')
  check(toggle().checked,'冲突后开关恢复')
  state.tools=[{name:'mcp__alpha__read',description:'会话说明'},{name:'mcp__alpha__list',active:false},'mcp__alpha__find_one']
  state.servers.push({name:'alpha',tools:[{name:'list',description:'宿主列表'},{name:'find.one',description:'宿主查找'}]})
  click('刷新服务')
  await until(()=>row('external'),'刷新后外部修改可见')
  alpha().querySelector('.item').click()
  const catalog=source=>alpha().querySelector(`details[data-source="${source}"]`)
  const session=()=>catalog('当前会话工具')
  session().querySelector('summary').click()
  check(session().textContent.includes('list（已停用）宿主列表') && session().textContent.includes('宿主查找'),'宿主补充工具说明')
  state.probe=()=>({tools:['read',{name:'list',description:'测试列表\n第二行'}],toolCount:3})
  click('测试连接',alpha())
  await until(()=>catalog('测试返回工具'),'探测工具折叠面板')
  check(session().open && session().textContent.includes('测试列表') && !session().textContent.includes('宿主列表'),'展开状态与探测说明优先级')
  check(catalog('测试返回工具').textContent.includes('会话说明') && alpha().textContent.includes('无法完整区分'),'会话说明补全与数量提示')
  click('移除',alpha())
  check(prompts.at(-1).includes('移除「alpha」') && alpha(),'移除取消')
  const pending=[]
  state.probe=(_,signal)=>new Promise(resolve=>pending.push({signal,resolve}))
  click('测试连接',alpha())
  await until(()=>pending.length===1,'发出连接测试')
  check(alpha().querySelector('.avatar.pending'),'测试等待状态')
  state.session='session_next'
  await until(()=>get(select)?.options[1].disabled && alpha() && pending[0].signal.aborted,'会话变更、取消旧请求')
  pending[0].resolve({tools:['stale_result']})
  await sleep(25)
  check(!alpha().textContent.includes('stale_result') && !alpha().textContent.includes('测试成功'),'旧结果隔离')
  alpha().querySelector('.item').click();click('测试连接',alpha())
  await until(()=>pending.length===2,'新会话发出请求')
  state.dispose()
  check(!host.isConnected && state.life.aborted && pending[1].signal.aborted && state.closed.join(',')==='entry,theme,panel','卸载清理')
  pending[1].resolve({tools:[]})
  const calls=state.calls
  state.session=project.sessionId
  await sleep(2100)
  check(calls===state.calls && !target.childElementCount,'卸载后无轮询或回写')
  target.remove()
}

async function lateList(activate,project) {
  const {target,state,get,row,click}=mount(activate,project,660)
  const old=Promise.withResolvers()
  let requested=false
  state.runtime=params=>{
    if (!params.cwd) return {servers:[{name:'new-host'}]}
    requested=true
    return old.promise
  }
  await until(()=>requested,'旧会话开始读取')
  state.session='session_newer'
  await until(()=>row('new-host'),'新会话先完成')
  old.resolve({servers:[{name:'old-host'}]})
  await sleep(100)
  check(!row('old-host') && row('new-host') && get('select[name=scope]').options[1].disabled,'旧会话列表不能替换新会话')
  state.runtime=()=>{throw Error('模拟宿主不可用')}
  click('刷新服务')
  await until(()=>get('.notice.danger')?.textContent.includes('无法读取宿主服务'),'宿主读取失败提示')
  check(row('alpha') && !row('new-host'),'宿主失败仍显示用户配置')
  state.dispose();target.remove()
}

async function offlineRetry(activate,project) {
  const waiting=mount(activate,project,660), editing=mount(activate,project,660)
  waiting.state.offline=editing.state.offline=true
  for (const panel of [waiting,editing]) {
    await until(()=>panel.get('.notice.danger'),'离线警告')
    const warning=panel.get('.notice.danger').textContent
    check(warning.split('停用公共核心').length===2,'项目和用户离线错误去重')
    panel.state.offline=false
  }
  editing.click('更多操作');editing.click('新建配置副本');editing.click('新建')
  editing.fill('#name','keep-draft')
  await sleep(11000)
  check(!waiting.row('alpha'),'未到 12 秒不能重试')
  await until(()=>waiting.row('alpha'),'离线恢复后自动重试')
  check(editing.get('#name')?.value==='keep-draft','自动重试不能覆盖编辑草稿')
  for (const panel of [waiting,editing]) { panel.state.dispose();panel.target.remove() }
}

async function checkDesktop(activate,project,pinia) {
  const previous=pinia._s
  const work={storedActiveWorkspaceId:'w',workspaces:[{id:'w'}],trustByWorkspaceId:{w:true}}
  const session={id:project.sessionId,workspaceId:'w',cwd:project.cwd}
  pinia._s=new Map([['projects',work],['chats',{activeSessionId:session.id,sessions:[session]}]])
  globalThis.testHost={pinia,api:{
    listPlugins:async()=>[{id:'demo',displayName:'自动识别的扩展',mcpServerCount:1,enabled:true}],
    getPluginInfo:async()=>({mcpServers:[{name:'search'}]})
  }}
  const link=document.createElement('link')
  link.rel='modulepreload';link.href='/assets/renamed-desktop.js'
  document.head.append(link)
  const {target,root,get,row,state,click}=mount(activate,project,660)
  const named=()=>[...root.querySelectorAll('h3')].some(el=>el.textContent.includes('自动识别的扩展'))
  const local=()=>!get('select[name=scope]').options[1].disabled
  await until(()=>row('search') && named() && local(),'改名后识别扩展和受信任项目')
  link.remove()
  click('刷新服务')
  await until(()=>row('search') && !named(),'入口缺失时保留宿主服务')
  session.remoteHostId='remote'
  await until(()=>row('search') && !local(),'远程会话不能编辑本机项目')
  check(!globalThis.testHost.unexpected,'不能试调用无关导出')
  state.dispose();target.remove()
  pinia._s=previous
}

async function main() {
  const project=await (await fetch('/project')).json()
  const work={activeWorkspaceId:'w',isLocalWorkspace:true,trustByWorkspaceId:{w:true}}
  const $pinia={_s:new Map([['kimi.workspaces',work]])}
  document.querySelector('#app').__vue_app__={config:{globalProperties:{$pinia}}}
  const url=URL.createObjectURL(await (await fetch('/renderer.js')).blob())
  const {activate}=await import(url).finally(()=>URL.revokeObjectURL(url))
  await exercise(activate,project)
  await checkDesktop(activate,project,$pinia)
  await Promise.all([lateList(activate,project),offlineRetry(activate,project)])
  const list=mount(activate,project,400), editor=mount(activate,project,660)
  await until(()=>list.row('alpha') && editor.row('alpha'),'重新打开面板')
  list.state.theme({scheme:'dark'})
  list.row('alpha').querySelector('.item').click()
  list.get('details summary').click()
  editor.click('新建')
  editor.fill('#name','sample');editor.fill('#type','stdio');editor.fill('#command','node')
  editor.fill('#args','"C:\\Program Files\\demo.js" --flag')
  editor.click('JSON');editor.click('表单');editor.get('#name').blur()
  check(editor.get('#args').value==='"C:\\\\Program Files\\\\demo.js" --flag','表单参数往返')
  check(list.host.style.colorScheme==='dark' && editor.host.style.colorScheme==='light','主题切换')
  for (const panel of [list,editor]) {
    const main=panel.get('main')
    check(main.clientWidth>0 && main.scrollWidth===main.clientWidth,'面板横向溢出')
  }
  await sleep(2000)
  check(errors.length===0,errors.join('; '))
  output.textContent='PASS'
}
main().catch(error=>{output.textContent=error.stack || error.message})
