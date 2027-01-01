import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {promises as io} from 'node:fs'
import path from 'node:path'
import {createRequire} from 'node:module'
import {coreFixture,key,digest,until} from './fixture.mjs'

const require = createRequire(import.meta.url)
const {resolveHostLayout,verifyHostFiles} = require('../../公共增强核心/suite-host.cjs')
const options = {timeout:10000}

test('唯一发行布局接受大小写、斜杠、中文空格和锁定换版与回退',options,async t=>{
  const f = coreFixture(t)
  const layout = resolveHostLayout(f.root,f.exe)
  assert.equal(layout.root,f.root)
  assert.equal(layout.exe,f.exe)
  assert.equal(layout.lock,f.lock)
  assert.equal(layout.parents[0],path.parse(f.exe).root)
  for (const name of [f.exe,f.exe.toUpperCase(),f.exe.replaceAll('\\','/')]) {
    assert.equal(await f.windows.isSuiteHost(name),true)
  }
  assert.ok(f.win.calls.every(call=>call.type==='attributes'))
  f.release('another exe',{version:'0.2.39',source:'cnb',verification:'manifest'})
  assert.equal(await f.windows.isSuiteHost(f.exe),true)
  f.release('fixture executable',{verification:'recorded'})
  assert.equal(await f.windows.isSuiteHost(f.exe),true)
})

test('拒绝其他发行、旁支、缓存、路径别名和 Windows 非规范路径',options,async t=>{
  const f = coreFixture(t), name = path.basename(f.exe), dir = path.dirname(f.exe)
  const rejected = [
    ...['Kimi code+修改版/发行','Kimi code+修改版/发行-local.3','enhanced-kimi-0.2.38-windows-amd64',
      '第三方上游/kimicode-plus/runtime-other','第三方上游/kimicode-plus/cache/0.2.38','第三方上游/kimicode-plus-backup/runtime']
      .map(folder=>path.join(f.root,folder,name)),
    (f.exe[0].toUpperCase()==='Z'?'X':'Z')+f.exe.slice(1), name, 'C:'+name,
    '\\\\server\\share\\'+name, '\\\\?\\'+f.exe, '\\\\.\\'+f.exe, f.exe+':stream', f.exe+' ', f.exe+'.', f.exe+'\\',
    `${dir}\\.\\${name}`, `${dir}\\other\\..\\${name}`, `${dir}\\\\${name}`, `${dir} \\${name}`,
    `${dir}.\\${name}`, `${dir}\\ENHANC~1.EXE`, `${dir}\\\u0001${name}`, `${dir}\\${name.replace('kimi','Kimi')}`,
  ]
  for (const candidate of rejected) assert.equal(await f.windows.isSuiteHost(candidate),false,candidate)
  assert.deepEqual(f.win.calls,[])
})

test('缺锁、坏锁、过大的锁、非法 schema 字段和不匹配的 EXE 均拒绝',options,async t=>{
  const f = coreFixture(t)
  fs.rmSync(f.lock)
  assert.equal(await f.windows.isSuiteHost(f.exe),false)
  for (const malformed of ['{incorrect','[]',' '.repeat(65537),Buffer.from([0xff])]) {
    fs.writeFileSync(f.lock,malformed)
    assert.equal(await f.windows.isSuiteHost(f.exe),false)
  }
  for (const fields of [{schema:2},{repository:'other/project'},{target:'linux-amd64'},{source:'unknown'},
    {verification:'unknown'},{version:'v1.2.3'},{version:'1.2.3-beta'},{archiveBytes:0},{archiveBytes:1.5},
    {archiveSha256:'A'.repeat(64)},{exeSha256:'invalid'},{exeSha256:digest('fixture zip')}]) {
    f.release('fixture executable',fields)
    assert.equal(await f.windows.isSuiteHost(f.exe),false,JSON.stringify(fields))
  }
  f.release()
  fs.writeFileSync(f.exe,'same name, different bytes')
  assert.equal(await f.windows.isSuiteHost(f.exe),false)
})

test('拒绝属性不明、属性查询失败、其他重解析属性和真实临时目录联接点',options,async t=>{
  const f = coreFixture(t)
  for (const output of ['false','','unknown']) {
    f.win.attributeResult = output
    assert.equal(await f.windows.isSuiteHost(f.exe),false)
  }
  f.win.attributeResult = 'true'
  f.win.beforeAttributes = ()=>{throw Error('attribute unavailable')}
  assert.equal(await f.windows.isSuiteHost(f.exe),false)
  f.win.beforeAttributes = null
  const runtime = path.dirname(f.exe), moved = runtime+'-moved'
  fs.renameSync(runtime,moved)
  fs.symlinkSync(moved,runtime,'junction')
  try { assert.equal(await f.windows.isSuiteHost(f.exe),false) }
  finally { fs.rmSync(runtime,{force:true}); fs.renameSync(moved,runtime) }
})

test('拒绝 EXE 和锁的文件链接',options,async t=>{
  const f = coreFixture(t)
  for (const file of [f.exe,f.lock]) {
    const moved = file+'.original'
    fs.renameSync(file,moved)
    try {
      try { fs.symlinkSync(moved,file,'file') }
      catch (error) {
        if (['EPERM','EACCES'].includes(error.code)) return t.skip('本机未授予创建文件符号链接的权限')
        throw error
      }
      assert.equal(await f.windows.isSuiteHost(f.exe),false)
    } finally { fs.rmSync(file,{force:true}); fs.renameSync(moved,file) }
  }
})

test('句柄读失败或读完时文件发生变化均拒绝，并关闭句柄',options,async t=>{
  const f = coreFixture(t)
  const layout = resolveHostLayout(f.root,f.exe)
  for (const mode of ['failure','replace']) {
    let closed = 0
    const fsMock = {...io,async open(file,flags) {
      const handle = await io.open(file,flags)
      return {
        stat: (...args)=>handle.stat(...args),
        close: async ()=>{await handle.close();closed++},
        async read(...args) {
          if (file===f.exe && mode==='failure') throw Error('read failure')
          const read = await handle.read(...args)
          if (file===f.exe && mode==='replace') fs.writeFileSync(f.lock,fs.readFileSync(f.lock))
          return read
        },
      }
    }}
    if (mode==='replace') {
      const lockTime = new Date(2020,0,1)
      fs.utimesSync(f.lock,lockTime,lockTime)
    }
    assert.equal(await verifyHostFiles(layout,()=>true,{io:fsMock}),false)
    assert.equal(closed,2)
  }
})

test('拒绝跨会话或失联进程取证，验身完成前再次确认连接四元组',options,async t=>{
  const f = coreFixture(t)
  await f.launch('enable')
  f.trustHost()
  const socket = {localAddress:'127.0.0.1',remoteAddress:'127.0.0.1',localPort:f.port,remotePort:1234,destroyed:false}
  f.win.identityError = 'Process path unavailable (SessionId)'
  assert.equal(await f.windows.fromPluginHost(socket),false)
  f.win.identityError = null
  assert.equal(await f.windows.fromPluginHost({...socket,remoteAddress:'::1'}),false)
  assert.equal(await f.windows.fromPluginHost(socket),true)
  f.win.beforeAttributes = ()=>{socket.remotePort++}
  assert.equal(await f.windows.fromPluginHost(socket),false)
  f.win.beforeAttributes = ()=>{socket.destroyed=true}
  assert.equal(await f.windows.fromPluginHost(socket),false)
})

test('同凭据并发合并，不同凭据和未配对 Git 工作区拒绝；复用摘要不重验',options,async t=>{
  const f = coreFixture(t), token = key(), other = key()
  await f.launch('enable')
  f.trustHost()
  const options = {key:token}, request = {action:'initialize'}
  assert.equal((await f.wire('/v1/git',{...request,workspaceId:'test'},options)).status,401)
  const gate = Promise.withResolvers()
  f.win.beforeIdentity = ()=>gate.promise
  const first = f.wire('/v1/git',request,options)
  try {
    await until(()=>f.win.calls.some(call=>call.type==='identity'),'首连接未进入验身')
    const second = f.wire('/v1/git',request,options)
    assert.equal((await f.wire('/v1/git',request,{key:other})).json().code,'CONNECT')
    await assert.rejects(f.launch('refresh'),/当前操作尚未结束/)
    gate.resolve()
    assert.deepEqual((await Promise.all([first,second])).map(res=>res.json()),[{value:'1.13.2'},{value:'1.13.2'}])
  } finally { gate.resolve() }
  f.win.executable = ''
  assert.equal((await f.wire('/v1/git',{action:'ping'},options)).status,200)
  assert.equal(f.win.calls.filter(call=>call.type==='identity').length,1)
})

test('五个活跃通道各自初始化、回报离线与拒绝，验身期间窗口也可超时',options,async t=>{
  const f = coreFixture(t)
  let now = Date.now()
  t.mock.method(Date,'now',()=>now)
  await f.launch('enable')
  const initialize = {action:'initialize'}
  for (const channel of ['git','hooks','token-budget','metaso','session-title']) {
    const route = '/v1/'+channel, token = key(), opts = {key:token}
    f.win.executable = f.exe+' '
    const refused = await f.wire(route,initialize,opts)
    assert.equal(refused.status,403)
    assert.match(refused.json().error,/同步上游\.cmd --locked.*启动上游\.cmd.*更新公共核心\.vbs/)
    assert.equal(f.store.get(channel+'.json'),undefined)
    f.trustHost()
    if (channel==='git') {
      f.win.beforeAttributes = ()=>{now+=600001}
      assert.equal((await f.wire(route,initialize,opts)).json().code,'CONNECT')
      assert.equal(f.store.get(channel+'.json'),undefined)
      f.win.beforeAttributes = null
      await f.launch('refresh')
    }
    assert.deepEqual((await f.wire(route,initialize,opts)).json(),{value:'1.13.2'})
    assert.deepEqual(f.store.get(channel+'.json'),{digest:digest(token)})
    assert.equal((await f.wire(route,initialize,{key:key()})).json().code,'CONNECT')
  }
  await f.launch('disable')
  for (const channel of ['git','hooks','token-budget','metaso','session-title']) {
    await assert.rejects(f.wire('/v1/'+channel,initialize,{key:key()}),/隔离服务已离线/)
  }
})
