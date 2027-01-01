import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import {coreFixture,digest,key,original,until} from './fixture.mjs'
import './suite-host.cases.mjs'

const options = {timeout:10000}
const call = (f,action,token,route='/v1/metaso') => f.wire(route,{action},{key:token})
const shortcutCalls = f => f.win.calls.filter(call => call.type === 'shortcut').map(call => call.enable)
const identityCalls = f => f.win.calls.filter(call => call.type === 'identity')

async function readVersion(f,action,token,route) {
  const res = await call(f,action,token,route)
  assert.equal(res.status,200,res.body)
  const {value} = res.json()
  assert.match(value,/^1\.\d+\.\d+$/)
  return value
}

test('登录拒绝未授权首连；手动启用核实连接进程，只保存通道摘要，停用后登录仍可重连',options,async t => {
  const f = coreFixture(t), token = key()
  const server = await f.launch('login')
  assert.equal(server.listening,true)
  assert.equal((await call(f,'initialize',token)).json().code,'CONNECT')
  assert.deepEqual(f.win.calls,[])
  assert.equal(await f.launch('enable'),null)
  assert.equal(f.win.shortcut,true)
  assert.equal((await call(f,'connect',token)).status,401)
  f.win.executable = path.join(f.home,'unrelated','enhanced-kimi-windows-amd64.exe')
  const rejected = await call(f,'initialize',token)
  assert.equal(rejected.status,403)
  assert.equal(rejected.json().code,'HOST')
  assert.match(rejected.json().error,/无法核实本机/)
  assert.equal(f.store.get('metaso.json'),undefined)
  f.trustHost()
  const version = await readVersion(f,'initialize',token)
  assert.deepEqual(f.store.get('metaso.json'),{digest:digest(token)})
  assert.equal(identityCalls(f).length,2)
  assert.equal((await call(f,'ping',token,'/v1/hooks')).status,401)
  await f.launch('disable')
  assert.equal(server.listening,false)
  await until(() => f.store.get('server.json') === null,'停用未清除运行记录')
  assert.equal(f.win.shortcut,false)
  assert.deepEqual(shortcutCalls(f),[true,false])
  const afterLogin = await f.launch('login')
  assert.equal(afterLogin.listening,true)
  assert.equal(await readVersion(f,'connect',token),version)
  assert.equal((await call(f,'initialize',key())).status,401)
  assert.equal(identityCalls(f).length,2)
  assert.deepEqual(shortcutCalls(f),[true,false])
})

test('首次授权窗口逾时拒绝，手动重新启用后恢复并拒绝未授权换钥',options,async t => {
  const f = coreFixture(t), token = key(), other = key()
  let now = Date.now()
  t.mock.method(Date,'now',() => now)
  await f.launch('enable')
  f.trustHost()
  now += 600001
  const rejected = await call(f,'initialize',token)
  assert.equal(rejected.status,401)
  assert.equal(rejected.json().code,'CONNECT')
  assert.equal(identityCalls(f).length,0)
  assert.equal(f.store.get('metaso.json'),undefined)
  assert.equal(await f.launch('enable'),null)
  await readVersion(f,'initialize',token)
  assert.equal((await call(f,'initialize',other)).json().code,'CONNECT')
  assert.equal(identityCalls(f).length,1)
  assert.deepEqual(f.store.get('metaso.json'),{digest:digest(token)})
})

test('刷新在同一临时端口停旧启新、恢复原联网配置、保留自启与已授权通道',options,async t => {
  const f = coreFixture(t), token = key()
  f.trustHost()
  const before = await f.launch('enable')
  const port = f.port, control = f.store.get('server.json').control
  const version = await readVersion(f,'initialize',token)
  const {value:view} = (await call(f,'read',token)).json()
  const saved = await f.wire('/v1/metaso',{action:'save',type:'search',revision:view.revision,
    values:{...view.settings.search,enabled:true}},{key:token})
  assert.equal(saved.json().value.active.search,true)
  assert.equal(f.configured().services.moonshot_search.base_url,f.url('/v1/web/search'))
  const after = await f.launch('refresh')
  assert.ok(after?.listening)
  assert.equal(before.listening,false)
  assert.equal(f.port,port)
  assert.notEqual(f.store.get('server.json').control,control)
  assert.deepEqual(f.configured().services.moonshot_search,{__proto__:null,base_url:'https://search.example.org/',api_key:'fixture-search'})
  assert.ok(f.disk().includes('[services.moonshot_search] # 保留搜索注释'))
  assert.equal(f.win.shortcut,true)
  assert.deepEqual(shortcutCalls(f),[true])
  assert.equal(await readVersion(f,'connect',token),version)
  assert.equal(await readVersion(f,'initialize',key(),'/v1/hooks'),version)
  assert.equal(f.backups().length,1)
})

test('遇到旧版本核心提示更新，身份不符时启用和更新均停止',options,async t => {
  const f = coreFixture(t), calls = []
  let reply = {core:'KimiPlusCore',version:'0.0.1'}
  const occupied = await f.occupy(async (req,res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    calls.push(JSON.parse(Buffer.concat(chunks)))
    res.end(JSON.stringify(reply))
  })
  const control = 'fixture-control'
  f.store.set('server.json',{control})
  await assert.rejects(f.launch('enable',occupied),/旧版公共增强核心.*更新公共核心/)
  assert.deepEqual(calls,[{action:'enable',control}])
  reply = {core:'another-service',version:'0.0.1'}
  await assert.rejects(f.launch('enable',occupied),/无法确认公共增强核心.*端口/)
  await assert.rejects(f.launch('refresh',occupied),/无法确认公共增强核心.*端口/)
  assert.deepEqual(calls.slice(1),[{action:'enable',control},{action:'disable',control}])
  assert.deepEqual(f.win.calls,[])
  assert.equal(f.disk(),original)
})

test('创建自启快捷方式失败时报告原因，退出刚启动的服务',options,async t => {
  const f = coreFixture(t)
  f.win.shortcutResult = 'occupied'
  await assert.rejects(f.launch('enable'),/同名的其他快捷方式/)
  await until(() => f.store.get('server.json') === null,'失败后未退出新服务')
  assert.equal(f.win.shortcut,false)
  assert.deepEqual(shortcutCalls(f),[true])
  assert.equal(f.store.get('metaso.json'),undefined)
})
