import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {key,metasoFixture,original,save,until} from './fixture.mjs'

const options = {timeout:10000}
const route = '/v1/web/search'
const provider = f => f.configured().services.moonshot_search
const search = (f,token,text_query='临时搜索') => f.wire(route,{text_query},{key:token})

async function waitForPanel(f,signal) {
  const receive = f.rpc('receive',{},signal)
  await until(async () => (await f.read()).connected,'秘塔桥未进入接收状态')
  return {receive}
}

test('搜索与抓取独立切换，备份包含原文，手动恢复仅替换当前服务段',options,async t => {
  const f = await metasoFixture(t)
  const before = f.configured()
  assert.deepEqual((await f.read()).active,{search:false,reader:false})
  assert.equal((await save(f,'search',{size:5})).settings.search.size,5)
  assert.equal(provider(f).base_url,f.url(route))
  assert.deepEqual(f.configured().services.moonshot_fetch,before.services.moonshot_fetch)
  const [backup] = f.backups()
  assert.equal(fs.readFileSync(backup,'utf8'),original)
  const {active} = await save(f,'reader',{fallback:false})
  assert.deepEqual(active,{search:true,reader:true})
  assert.equal(f.configured().services.moonshot_fetch.base_url,f.url('/v1/web/fetch'))
  fs.appendFileSync(f.config,'\r\n[extra]\r\nadded = "by-fixture"\r\n')
  assert.deepEqual((await save(f,'search',{enabled:false})).active,{search:false,reader:true})
  assert.deepEqual(provider(f),before.services.moonshot_search)
  assert.match(f.disk(),/\[services\.moonshot_search\] # 保留搜索注释\r\n/)
  assert.deepEqual((await save(f,'reader',{enabled:false})).active,{search:false,reader:false})
  assert.deepEqual(f.configured().services,before.services)
  assert.equal(f.configured().extra.added,'by-fixture')
  assert.equal(f.configured().theme,'dark')
  assert.equal(f.backups().length,4)
})

test('离线请求反馈：校验路由凭据，桥失联恢复原配置，重新连上重建路由和密钥',options,async t => {
  const f = await metasoFixture(t)
  const before = provider(f)
  await save(f,'search')
  const token = provider(f).api_key
  assert.equal((await search(f,key())).status,401)
  assert.equal((await search(f,token,'  ')).status,400)
  const offline = await search(f,token)
  assert.equal(offline.status,502)
  assert.match(offline.json().error,/联网服务插件是否已启用/)
  assert.equal((await f.read()).last.search.error,offline.json().error)
  const {receive} = await waitForPanel(f)
  f.expireLease()
  assert.deepEqual((await receive).json(),{value:null})
  const recovered = await f.read()
  assert.equal(recovered.connected,false)
  assert.equal(recovered.settings.search.enabled,true)
  assert.equal(recovered.active.search,false)
  assert.deepEqual(provider(f),before)
  const {receive: resumed} = await waitForPanel(f)
  const current = provider(f).api_key
  assert.notEqual(current,token)
  assert.equal((await search(f,token)).status,401)
  const pending = search(f,current)
  const {value:job} = (await resumed).json()
  assert.equal(job.input,'临时搜索')
  assert.equal(job.type,'search')
  assert.deepEqual((await f.rpc('reply',{id:job.id,value:[]})).json(),{value:true})
  assert.deepEqual((await pending).json(),{search_results:[]})
  assert.equal((await f.read()).active.search,true)
  assert.equal(f.backups().length,1)
})

test('拒绝过期保存和环境变量覆盖，配置与备份不被改动',options,async t => {
  const f = await metasoFixture(t), current = await f.read()
  const values = {...current.settings.search,enabled:true}
  const result = await f.rpc('save',{type:'search',revision:'outdated',values})
  assert.match(result.json().error,/其他面板更新/)
  f.setEnv('KIMI_WEB_SEARCH_BASE_URL','https://competing.example.org/')
  const overridden = await f.rpc('save',{type:'search',revision:current.revision,values})
  assert.match(overridden.json().error,/环境变量覆盖了联网服务/)
  assert.equal(f.disk(),original)
  assert.equal((await f.read()).revision,current.revision)
  assert.deepEqual(f.backups(),[])
})

test('正在处理或备份被改时拒绝停用和更新，恢复备份后可安全重试',options,async t => {
  const f = await metasoFixture(t)
  const before = provider(f)
  await save(f,'search')
  const active = f.disk(), control = f.store.get('server.json').control
  const {receive} = await waitForPanel(f)
  const pending = search(f,provider(f).api_key)
  const {value:job} = (await receive).json()
  await assert.rejects(f.launch('disable'),/当前操作尚未结束/)
  await assert.rejects(f.launch('refresh'),/当前操作尚未结束/)
  assert.equal(f.disk(),active)
  assert.deepEqual((await f.rpc('reply',{id:job.id,error:'测试回包失败'})).json(),{value:true})
  assert.deepEqual((await pending).json(),{error:'测试回包失败'})
  const [backup] = f.backups(), contents = fs.readFileSync(backup,'utf8')
  fs.writeFileSync(backup,contents.replace('fixture-search','altered-fixture'))
  const view = await f.read()
  const disabled = await f.rpc('save',{type:'search',revision:view.revision,values:{...view.settings.search,enabled:false}})
  assert.match(disabled.json().error,/备份已变更/)
  await assert.rejects(f.launch('disable'),/无法还原联网配置/)
  await assert.rejects(f.launch('refresh'),/无法还原联网配置/)
  assert.deepEqual(f.win.calls,[])
  assert.equal(f.store.get('server.json').control,control)
  assert.equal(f.disk(),active)
  fs.writeFileSync(backup,contents)
  await f.launch('disable')
  assert.deepEqual(provider(f),before)
  await until(() => f.store.get('server.json') === null,'备份恢复后仍未停用')
  assert.deepEqual(f.win.calls,[{type:'shortcut',enable:false}])
})

test('回传分片偏移错误时明确失败，未完成的抓取不被当作正文',options,async t => {
  const f = await metasoFixture(t)
  await save(f,'reader',{fallback:false})
  const {receive} = await waitForPanel(f)
  const pending = f.wire('/v1/web/fetch',{url:'https://article.example.org/'},{key:f.configured().services.moonshot_fetch.api_key})
  const {value:job} = (await receive).json()
  const reply = await f.rpc('part',{id:job.id,offset:1,chunk:'fixture',done:true})
  assert.deepEqual(reply.json(),{value:false})
  const res = await pending
  assert.equal(res.status,200)
  assert.match(res.headers['content-type'],/^text\/markdown/)
  assert.match(res.body,/已关闭本地回退.*传输不完整.*未取得网页正文/)
  assert.deepEqual((await f.rpc('reply',{id:job.id,value:'迟到的结果'})).json(),{value:false})
  assert.equal((await f.read()).last.reader.fallback,false)
})
