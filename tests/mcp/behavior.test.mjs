import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync} from 'node:fs'
import {fixture, renderer} from './fixture.mjs'

const source=renderer+`
const location={pathname:'/'}
export {groupsFor,statusOf,sessionTools,probeResult,probeServer,normalize,parseArgs,formatArgs,manualFile,summary,bridge}
`
const {groupsFor,statusOf,sessionTools,probeResult,probeServer,normalize,parseArgs,formatArgs,manualFile,summary,bridge}=
  await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'))
const url='https://example.invalid/mcp'

test('项目同名覆盖用户，插件别名匹配宿主，其他来源单独分组',()=>{
  const files={user:{rows:[{name:'same',config:{url}}]},project:{rows:[{name:'same',config:{command:'demo'}}]}}
  const live=[{name:'same',connected:true},{server_name:'ext:search'},{id:'left'},{name:'old',origin:'user'}]
  const plugins=[{id:'plugin-ext:search',name:'search',plugin:'ext',group:'扩展',enabled:true}]
  const groups=groupsFor(files,'user',live,plugins)
  assert.deepEqual(groups.map(g=>[g.title,g.rows.map(r=>r.id)]),[
    ['已安装',['same']],['扩展',['ext:search']],['其他宿主服务',['left']]
  ])
  assert.deepEqual(statusOf(groups[0].rows[0]),['off','当前项目的同名配置优先'])
  assert.equal(groups[1].rows[0].live,live[1])
  assert.deepEqual(statusOf(groupsFor(files,'project',live,plugins)[0].rows[0]),['ok','已连接'])
})

test('工具名与显式服务 ID 共存，保留停用标记、描述、顺序和空清单语义',async()=>{
  const items=['mcp__a_b__one',{name:'two',mcpServerId:'a..b',description:' two ',enabled:false},
    {name:'mcp__x__three',server_name:'a_b',active:false},null,'other']
  const ctx={core:{request:async()=>({items})}}
  const result=await sessionTools(ctx,'session_demo')
  assert.deepEqual([...result],[['a_b',[
    {name:'one',description:'',active:true},{name:'two',description:'two',active:false},
    {name:'three',description:'',active:false}
  ]]])
  items.length=0
  assert.equal(await sessionTools(ctx,'session_demo'),undefined)
})

test('探测文本里的说明列表保留为说明；无法区分时只显示数量',()=>{
  const output='prefix\r\nAvailable tools: 2\r\n- demo_one: details\r\n- list: nested\r\n- demo_two: next'
  const expected=[{name:'demo_one',description:'details\n- list: nested'},{name:'demo_two',description:'next'}]
  assert.deepEqual(probeResult({success:true,output},expected).tools,expected)
  assert.deepEqual(probeResult({status:'ready',output}).tools,expected)
  assert.deepEqual(probeResult({ok:true,output:'Available tools: 2\n- a: x\n- b: y\n- c: z'}),
    {state:'ok',label:'测试成功 · 2 个工具',tools:[],count:2})
  assert.deepEqual(probeResult({healthy:true,output:'- plain: value'}).tools,[{name:'plain',description:'value'}])
  const nested='- one: first\n- two: nested\n  more\n- three: last'
  const probe=known=>probeResult({healthy:true,toolCount:2,output:nested},known).tools.map(t=>t.name)
  assert.deepEqual(probe([{name:'one'},{name:'two'}]),['one','two'])
  assert.deepEqual(probe([{name:'two'},{name:'three'}]),['one','three'])
  for (const delimiter of ['-','_','.']) {
    const names=['a'+delimiter+'one','b'+delimiter+'two']
    const output=`- ${names[0]}: first\n- nested: text\n- ${names[1]}: last`
    assert.deepEqual(probeResult({ok:true,tool_count:2,output}).tools.map(t=>t.name),names)
  }
})

test('结构化探测：明确零个、未知数量、无结果和失败优先级',()=>{
  assert.deepEqual(probeResult({tools:['one',{name:'two',description:' hello '},null,{name:' '}]}).tools,
    [{name:'one',description:''},{name:'two',description:'hello'}])
  assert.deepEqual(probeResult({ok:true,tool_count:0,output:'- fake: ignore'}),probeResult({tools:[]}))
  assert.equal(probeResult({tools:[]}).count,0)
  assert.equal(probeResult({ok:true}).count,undefined)
  assert.equal(probeResult({}),undefined)
  for (const [error,text] of [['401','认证失败'],['429','请求过于频繁'],['timeout','连接超时'],['502','HTTP 502']]) {
    const result=probeResult({connected:true,success:false,error,tools:[]})
    assert.equal(result.state,'bad')
    assert.ok(result.label.includes(text))
  }
})

test('探测沿用宿主权限、项目、超时上界和取消信号',async()=>{
  const calls=[], capabilities=[], controller=new AbortController(), {signal}=controller
  const ctx={core:{request:async name=>{calls.push(name);return {capabilities}}}}
  const api={deviceApi:()=>({http:{post:async(...args)=>{calls.push(args);return {data:{tools:[]}}}}})}
  const probe=()=>probeServer(ctx,api,{id:'test',config:{startupTimeoutMs:200000}},{cwd:'project'},signal)
  await assert.rejects(probe(),/请授予 MCP 管理连接测试权限/)
  capabilities.push('mcp:probe')
  assert.equal((await probe()).count,0)
  controller.abort()
  await assert.rejects(probe(),{name:'AbortError'})
  assert.deepEqual(calls,['runtime.info','runtime.info',['/mcp/servers:test',{name:'test',cwd:'project'},
    {signal,timeoutMs:120000}],'runtime.info'])
})

test('参数往返保留 Windows 路径、空串、引号、空格和控制字符',()=>{
  for (const args of [['C:\\Program Files\\demo.js','','a b','--flag'],['[demo]','a"b',"'a'"],['a\nb','\t']]) {
    assert.deepEqual(parseArgs(formatArgs(args)),args)
  }
  assert.throws(()=>parseArgs('"unfinished'),/引号未闭合/)
})

test('配置转换保留扩展字段，区分 HTTP、SSE、stdio 和冲突配置',()=>{
  const other={enabled:false,custom:{nested:1},startupTimeoutMs:2147483647}
  assert.deepEqual(normalize({type:'sse',url,...other}),{transport:'sse',url,...other})
  assert.deepEqual(normalize({type:'http',transport:'http',url,...other}),{url,...other})
  assert.deepEqual(normalize({type:'stdio',command:'node',...other}),{command:'node',...other})
  for (const [config,error] of [[{url,type:'http',transport:'sse'},/不一致/],[{url,env:{}},/冲突/],
    [{url,headers:{x:1}},/字符串键值对/],[{url,toolTimeoutMs:0},/超时/],[{command:'a',args:[false]},/字符串数组/]]) {
    assert.throws(()=>normalize(config),error)
  }
  assert.equal(summary({url:url+'/private?q=hidden'}),'http · https://example.invalid/…')
  assert.equal(summary({command:'node',args:['demo.js','private']}),'stdio · node …')
  assert.equal(summary({command:'npx',args:['-y','@demo/tools','--secret','value','--mcp']}),'stdio · npx -y @demo/tools …')
  assert.equal(summary({command:'node',args:['./tools/demo.js','--mcp']}),'stdio · node ./tools/demo.js --mcp')
})

test('真实配置读写：遮罩还原原值、保留其他配置、启停和删除',t=>{
  const {user,handle,read}=fixture(t)
  const initial={meta:42,mcpServers:{a:{url,headers:{x:'fixture-value'},custom:7},b:{command:'demo'}}}
  writeFileSync(user,JSON.stringify(initial))
  const send=params=>handle({scope:'user',...params})
  const {rows,revision}=send({action:'list'}).value
  assert.equal(rows[0].config.headers.x,'••••••（保留原值）')
  const saved=send({action:'save',name:'a',revision,entries:{a:{...rows[0].config,enabled:false}}}).value
  assert.deepEqual(read().mcpServers.a,{...initial.mcpServers.a,enabled:false})
  const toggled=send({action:'toggle',name:'a',enabled:true,revision:saved.revision}).value
  assert.equal(read().mcpServers.a.enabled,true)
  assert.deepEqual(send({action:'remove',name:'a',revision:toggled.revision}).value.rows,[rows[1]])
  assert.deepEqual(read(),{meta:42,mcpServers:{b:{command:'demo'}}})
})

test('项目配置与用户配置隔离，错误会话和旧版本写入都被拒绝',t=>{
  const {user,project,cwd,sessionId,handle,read}=fixture(t)
  writeFileSync(user,'{}')
  const scope={scope:'project',cwd,sessionId}
  const {revision}=handle({...scope,action:'list'}).value
  const save={...scope,action:'save',revision,entries:{one:{url}}}
  assert.match(handle({...save,sessionId:'session_other'}).error,/无法核对当前项目/)
  assert.equal(handle(save).value.rows.length,1)
  const bytes=readFileSync(project)
  assert.match(handle({...save,entries:{two:{url}}}).error,/配置已变化/)
  assert.deepEqual(readFileSync(project),bytes)
  assert.deepEqual(read(),{})
})

test('手选文件写入前核对权限和版本，取消时不写入，成功时回读',async()=>{
  const initial={meta:true,mcpServers:{a:{url}}}, source=JSON.stringify(initial)
  let text=source, permission='denied', writes=0
  const handle={requestPermission:async()=>permission,getFile:async()=>({text:async()=>text}),
    createWritable:async()=>({write:async value=>{writes++;text=value},close:async()=>{}})}
  const file=manualFile(initial,handle,source)
  const save=(active=true)=>file.save({action:'toggle',name:'a',enabled:false},()=>active)
  await assert.rejects(save(),/请允许写入/)
  permission='granted';text+=' '
  await assert.rejects(save(),/文件已改变/)
  text=source
  assert.equal(await save(false),undefined)
  assert.equal(writes,0)
  assert.equal((await save()).rows[0].config.enabled,false)
  assert.deepEqual(JSON.parse(text),{meta:true,mcpServers:{a:{url,enabled:false}}})
  assert.equal(writes,1)
})

test('桥接并发读共用初始化，初始化失败可重试，卸载后停止请求',async()=>{
  const controller=new AbortController(), calls=[]
  let version='1.4.0'
  const rpc=bridge({core:{request:async()=>({items:[{name:'mcp-local',usable:true}]})},net:{fetch:async(_,init)=>{
    const {action,scope}=JSON.parse(init.body)
    calls.push(action)
    return {status:200,body:JSON.stringify({value:action==='initialize'?version:scope})}
  }}},controller.signal)
  await assert.rejects(rpc('list'),/1.5 或更高版本/)
  version='1.9.1'
  assert.deepEqual(await Promise.all(['user','project'].map(scope=>rpc('list',{scope}))),['user','project'])
  controller.abort()
  await assert.rejects(rpc('list'),{name:'AbortError'})
  assert.deepEqual(calls,['initialize','initialize','list','list'])
})
