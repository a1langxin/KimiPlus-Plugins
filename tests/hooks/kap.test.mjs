import test from 'node:test'
import { Assert } from 'node:assert'
const assert = new Assert({skipPrototype:true})
import fs from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import toml from '../../公共增强核心/vendor/smol-toml/dist/index.cjs'

import {hookStore} from '../../钩子/renderer.js'

const enabled=[{rule:{event:'SessionStart',command:'echo test'},enabled:true}]
for (const [name,text] of [
  ['未知配置字段','[[hooks]]\nevent="Stop"\ncommand="echo test"\nfuture_field=42\n'],
  ['损坏的 TOML','[[hooks]\ncommand = "unfinished\n']
]) test(name+' 不得覆盖原文件',{timeout:15000},async t=>{
  const home=fs.mkdtempSync(join(import.meta.dirname,'lab-'))
  const file=join(home,'config.toml'),cwd=process.cwd(),env={...process.env}
  t.after(()=>{
    process.chdir(cwd)
    process.env=env
    fs.rmSync(home,{recursive:true,force:true,maxRetries:5})
  })
  process.chdir(home)
  Object.assign(process.env,{HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,KIMI_CODE_HOME:home})
  fs.writeFileSync(file,text)
  const {startBackend}=await import('../../动态工具兼容/backend.mjs')
  const {server,close}=await startBackend({enabled:false})
  try {
    const res=await server.app.inject({method:'GET',url:'/api/v1/config',headers:{authorization:'Bearer '+server.authTokenService.getToken()}})
    const result=res.json()
    assert.equal(result.code,0)
    const core=(await import('../../公共增强核心/hooks.cjs')).default(home)
    const calls=[]
    const store=hookStore({storage:{get:()=>undefined},core:{request(action){calls.push(action);return result.data}}},()=>{
      const reply=core.handle({action:'check'})
      if (reply.error) throw Error(reply.error)
      return reply.value
    })
    await assert.rejects(store.save([],enabled),/配置有警告|格式异常/)
    assert.deepEqual(calls,['config.get'])
    assert.equal(fs.readFileSync(file,'utf8'),text)
  } finally {await close()}
})

const baseline = `default_model = "lab"
[mcp]
startup_wait_ms = 8000
[providers.local]
type = "openai"
base_url = "http://127.0.0.1:1/v1"
api_key = "local-fixture"
[models.lab]
provider = "local"
model = "lab"
max_context_size = 131072
capabilities = ["tool_use"]
`

test('KAP 保存、停用和恢复 SessionStart，仅改变钩子配置', {timeout:30000}, async t => {
  const root = fs.mkdtempSync(join(import.meta.dirname,'lab-'))
  const home = join(root,'kimi'), file = join(home,'config.toml')
  const env = {HOME:root,USERPROFILE:root,KIMI_CODE_HOME:home,APPDATA:join(root,'app'),LOCALAPPDATA:join(root,'local')}
  const previous = {...process.env}
  const cwd = process.cwd()
  t.after(() => {
    process.chdir(cwd)
    for (const key in env) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5})
  })
  Object.assign(process.env,env)
  process.chdir(root)
  fs.mkdirSync(home)
  fs.writeFileSync(file,baseline)
  const {startBackend} = await import('../../动态工具兼容/backend.mjs')
  const {server,close} = await startBackend({enabled:false})
  try {
    async function api(url,payload) {
      const res = await server.app.inject({method:payload?'POST':'GET',url:'/api/v1'+url,payload,
        headers:{authorization:'Bearer '+server.authTokenService.getToken()}})
      const data = res.json()
      assert.equal(data.code,0,`${url} ${res.statusCode} ${data.message}`)
      return data.data
    }
    const source = join(root,'sample')
    fs.mkdirSync(source)
    const rules = [{event:'Stop',command:'echo sample'},{event:'PreToolUse',matcher:'^Write$',command:'echo write'}]
    fs.writeFileSync(join(source,'kimi.plugin.json'),JSON.stringify({name:'sample',interface:{displayName:'示例'},hooks:rules}))
    await api('/plugins',{source})
    await api('/plugins/sample:disable',{})
    const other = join(root,'second')
    fs.mkdirSync(join(other,'.kimi-plugin'),{recursive:true})
    fs.writeFileSync(join(other,'.kimi-plugin/plugin.json'),JSON.stringify({name:'second',hooks:rules.slice(0,1)}))
    await api('/plugins',{source:other})
    await api('/plugins/second:enable',{})
    fs.writeFileSync(join(source,'kimi.plugin.json'),'{}')
    const hooksModule = (await import('../../公共增强核心/hooks.cjs')).default(home)
    const catalog = () => JSON.parse(JSON.stringify(hooksModule.handle({action:'catalog'}))).value
    const {groups,warnings} = catalog()
    assert.deepEqual(warnings,[])
    assert.deepEqual(groups.toSorted((a,b)=>a.id.localeCompare(b.id)),[
      {id:'sample',name:'示例',enabled:false,hooks:rules},
      {id:'second',name:'second',enabled:true,hooks:rules.slice(0,1)}
    ])
    for (const group of groups) {
      const info = await api('/plugins/'+group.id)
      assert.equal(info.hook_count,group.hooks.length)
      assert.equal(info.enabled,group.enabled)
    }
    assert.ok(hooksModule.handle({action:'delete'}).error)
    if (process.env.HOOKS_UI==='1') {
      const {exercise} = await import('./panel.mjs')
      await exercise(api,hooksModule)
    }
    await api('/plugins/sample:enable',{})
    assert.equal(catalog().groups.find(g=>g.id==='sample').enabled,true)
    await api('/plugins/second:remove',{})
    assert.deepEqual(catalog().groups.map(g=>g.id),['sample'])
    const control = {event:'SessionStart',command:'echo control > control.txt'}
    const rule = {event:'SessionStart',matcher:'^startup$',command:'echo enabled > enabled.txt',timeout:5}
    const vault = join(root,'storage.json')
    const ctx = {
      storage:{get:()=>fs.existsSync(vault)?JSON.parse(fs.readFileSync(vault,'utf8')):undefined,
        set:(_,data)=>fs.writeFileSync(vault,JSON.stringify(data))},
      core:{request:(action,body)=>api('/config',action==='config.save'?body.patch:undefined)}
    }
    const disk = () => hooksModule.handle({action:'check'}).value
    const store = hookStore(ctx,disk)
    let rows = await store.save(await store.read(),[{rule:control,enabled:true}])
    for (const enabled of [true,false,true]) {
      const hooks = enabled ? [control,rule] : [control]
      rows = await store.save(rows,[rows[0],{rule,enabled}])
      assert.deepEqual(await hookStore(ctx).read(),[{rule:control,enabled:true},{rule,enabled}])
      assert.deepEqual((await api('/config')).hooks,hooks)
      assert.deepEqual(toml.parse(fs.readFileSync(file,'utf8')),{...toml.parse(baseline),hooks})
      const project = fs.mkdtempSync(join(root,'project-'))
      await api('/sessions',{title:'hooks',metadata:{cwd:project},agent_config:{model:'lab',permission_mode:'manual'}})
      const fired = name => fs.existsSync(join(project,name+'.txt'))
      for (let i=0;i<100 && !(fired('control') && (!enabled || fired('enabled')));i++) await delay(50)
      assert.ok(fired('control'),'会话启动对照钩子未触发')
      if (!enabled) await delay(1000)
      assert.equal(fired('enabled'),enabled)
    }
    const original = fs.readFileSync(file,'utf8')
    for (const invalid of [{matcher:'['},{command:' '},{timeout:601},{event:'Other'}]) {
      await assert.rejects(store.save(rows,[{rule:{...rule,...invalid},enabled:true}]))
    }
    const failure = hookStore({...ctx,core:{request(action){
      if (action==='config.save') throw Error('拒绝写入')
      return api('/config')
    }}},disk)
    await assert.rejects(failure.save(rows,[rows[0],{rule,enabled:false}]),/拒绝写入/)
    assert.deepEqual(await store.read(),rows)
    assert.equal(fs.readFileSync(file,'utf8'),original)
    const edited = await store.save(rows,[{rule:{...control,timeout:10},enabled:true}])
    await assert.rejects(store.save(rows,[]),/其他窗口/)
    await store.save(edited,[])
    assert.deepEqual((await api('/config')).hooks ?? [],[])
    const {hooks=[],...rest} = toml.parse(fs.readFileSync(file,'utf8'))
    assert.deepEqual(hooks,[])
    assert.deepEqual(rest,toml.parse(baseline))
  } finally { await close() }
})
