import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomBytes} from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import {createService,profile} from '../../公共增强核心/core.cjs'
import {saveRules,updateHookRules} from '../../Token 预算提醒/renderer.js'
import {stringify} from '../../公共增强核心/vendor/smol-toml/dist/index.cjs'

async function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(),'预算 核心-'))
  const store = profile(path.join(home,'KimiPlusCore'))
  const config = path.join(home,'config.toml')
  let hooks = [{event:'Stop',command:'echo keep'}],writes = 0
  const write = value => fs.writeFileSync(config,stringify({hooks:value}))
  write(hooks)
  const key = randomBytes(32).toString('hex')
  store.set('token-budget.json',{digest:createHash('sha256').update(key).digest('hex')})
  const server = createService(store,home,home)
  t.after(async()=>{
    if (server.listening) await new Promise(resolve=>server.close(resolve))
    fs.rmSync(home,{recursive:true,force:true,maxRetries:4})
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const base = `http://127.0.0.1:${server.address().port}`
  const calls = []
  const ctx = {
    core:{request(action,params){
      if (action==='config.get') return {hooks}
      if (action==='credentials.list') return {items:[{name:'token-budget-local',usable:true}]}
      assert.equal(action,'config.save')
      writes++
      hooks=params.patch.hooks
      write(hooks)
    }},
    net:{async fetch(url,options){
      assert.equal(url,'http://127.0.0.1:48177/v1/token-budget')
      assert.equal(options.credential,'token-budget-local')
      const input=JSON.parse(options.body)
      const response=await fetch(base+'/v1/token-budget',{method:'POST',headers:{...options.headers,Authorization:`Bearer ${key}`},body:options.body})
      const body=await response.text()
      calls.push({input,reply:JSON.parse(body)})
      return {status:response.status,body}
    }}
  }
  const send = async input => {
    const response = await fetch(base+'/v1/token-budget',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${key}`},body:JSON.stringify(input)})
    return {status:response.status,body:JSON.parse(await response.text())}
  }
  return {ctx,home,base,write,calls,send,get rules(){return hooks},get writes(){return writes}}
}

test('认证通道：临时核心部署已校验程序，执行真实钩子并回读最近预算，停用保留其他规则',async t=>{
  const f=await fixture(t)
  const original=f.rules
  const rules=await saveRules(f.ctx,original,{systemPromptBudget:true},true)
  assert.equal(f.writes,1)
  assert.match(fs.readFileSync(path.join(f.home,'AGENTS.md'),'utf8'),/<total_tokens>15000000 tokens left<\/total_tokens>/)
  const command=rules.find(r=>r.event==='UserPromptSubmit').command
  const result=spawnSync(command,{shell:true,cwd:f.home,encoding:'utf8',env:{...process.env,KIMI_CODE_HOME:f.home,LOCALAPPDATA:f.home},
    input:JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:'one',prompt:'private prompt'})})
  assert.equal(result.status,0,result.stderr)
  assert.match(result.stdout,/15000000 tokens left/)
  await saveRules(f.ctx,rules,{},false)
  assert.deepEqual(f.rules,original)
  assert.equal(fs.readFileSync(path.join(f.home,'AGENTS.md'),'utf8'),'','默认停用清掉标记块')
  assert.equal(f.calls.at(-1).reply.value.latest.remaining,15000000)
  assert.doesNotMatch(JSON.stringify(f.calls),/private prompt|echo keep|wire\.jsonl/)
})

test('核心拒绝无凭据、另一个通道的凭据、跨源访问和不匹配的计数程序',async t=>{
  const f=await fixture(t)
  for (const [extra,status] of [[{},401],[{Authorization:'Bearer '+'0'.repeat(64)},401],[{Origin:'https://example.com'},403]]) {
    const result=await fetch(f.base+'/v1/token-budget',{method:'POST',headers:{'Content-Type':'application/json',...extra},body:'{"action":"check"}'})
    assert.equal(result.status,status)
  }
  const send=f.ctx.net.fetch
  f.ctx.net.fetch=(url,opts)=>send(url,{...opts,body:JSON.stringify({...JSON.parse(opts.body),digest:'f'.repeat(64)})})
  await assert.rejects(saveRules(f.ctx,f.rules,{},true),/不一致/)
  assert.equal(f.writes,0)
  assert.equal(fs.existsSync(path.join(f.home,'KimiPlusCore/budget-hook.exe')),false)
})

test('磁盘被其他窗口修改或存在非法表时拒绝覆盖，写后回读异常也提示',async t=>{
  const f=await fixture(t)
  f.write([])
  await assert.rejects(saveRules(f.ctx,f.rules,{},true),/磁盘钩子/)
  f.write([{event:'Stop',command:'echo other',future:true}])
  await assert.rejects(saveRules(f.ctx,f.rules,{},true),/格式异常/)
  assert.equal(f.writes,0)
  f.write(f.rules)
  const request=f.ctx.core.request
  f.ctx.core.request=(action,params)=>{
    const result=request(action,params)
    if (action==='config.save') f.write([])
    return result
  }
  await assert.rejects(saveRules(f.ctx,f.rules,{},true),/磁盘回读未确认/)
})

test('1.1 自包含规则升级保留偏好和第三方命令，停用可直接清掉旧规则',()=>{
  const command=`node -e "import('data:text/javascript;base64,'+require('node:zlib').gunzipSync(Buffer.from(process.argv[6],'base64')).toString('base64'))" -- kimi-token-budget-reminder 25000 123 1 0 YWJj`
  const keep={event:'UserPromptSubmit',command:command+' && echo keep'}
  const old=[{event:'UserPromptSubmit',command},keep]
  assert.deepEqual(updateHookRules(old,{},false),[keep])
  const rules=updateHookRules(old,{budget:25000,minReminderDelta:123,sessionStartHint:false},true)
  assert.equal(rules.length,5)
  assert.deepEqual(rules.at(-1),keep)
  assert.match(rules[0].command,/budget-hook\.exe" kimi-token-budget-reminder 25000 123 1 0$/)
})

test('常驻 AGENTS.md 标记块：写入不动原守则、幂等、改预算更新、关闭清除且不动未传字段的调用',async t=>{
  const f=await fixture(t)
  const file=path.join(f.home,'AGENTS.md')
  const original='# 全局工作守则\r\n保留我\n'
  fs.writeFileSync(file,original)

  const unauth=await fetch(f.base+'/v1/token-budget',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'sync-agents',systemPromptBudget:true})})
  assert.equal(unauth.status,401)
  assert.equal(fs.readFileSync(file,'utf8'),original)

  const badBudget=await f.send({action:'sync-agents',systemPromptBudget:true,budget:-5})
  assert.equal(badBudget.status,200)
  assert.match(badBudget.body.error,/AGENTS\.md/)
  assert.equal(fs.readFileSync(file,'utf8'),original)

  await saveRules(f.ctx,f.rules,{systemPromptBudget:true},true)
  const written=fs.readFileSync(file,'utf8')
  assert.ok(written.startsWith(original), '原守则字节未保留')
  assert.match(written,/<!-- token-budget-reminder:start -->\n<total_tokens>15000000 tokens left<\/total_tokens>/)
  assert.ok(written.includes('<!-- token-budget-reminder:end -->'))
  assert.ok(!written.includes('<!-- From:'))

  await saveRules(f.ctx,f.rules,{systemPromptBudget:true,budget:15000000},true)
  assert.equal(fs.readFileSync(file,'utf8'),written,'重复调用重复追加')

  await saveRules(f.ctx,f.rules,{systemPromptBudget:true,budget:8000000},true)
  const updated=fs.readFileSync(file,'utf8')
  assert.ok(updated.startsWith(original))
  assert.ok(updated.includes('<total_tokens>8000000 tokens left</total_tokens>'))
  assert.equal((updated.match(/token-budget-reminder:start/g)||[]).length,1)
  assert.ok(!updated.includes('15000000 tokens left'))

  const direct=await f.send({action:'sync-agents',systemPromptBudget:false})
  assert.deepEqual(direct,{status:200,body:{value:{synced:false}}})
  assert.equal(fs.readFileSync(file,'utf8'),original)

  fs.writeFileSync(file,'# 用户唯一守则\n')
  await f.send({action:'sync-agents',systemPromptBudget:true,budget:123})
  assert.equal(fs.readFileSync(file,'utf8'),'# 用户唯一守则\n\n\n<!-- token-budget-reminder:start -->\n<total_tokens>123 tokens left</total_tokens>\n以上是虚拟工作预算提示，仅作工作节奏参考，不代表真实账户额度或上下文窗口。\n<!-- token-budget-reminder:end -->')
  await f.send({action:'sync-agents',systemPromptBudget:false})
  assert.equal(fs.readFileSync(file,'utf8'),'# 用户唯一守则\n')

  fs.unlinkSync(file)
  await f.send({action:'sync-agents',systemPromptBudget:false})
  assert.equal(fs.existsSync(file),false,'无 AGENTS.md 且关闭常驻时不新建空文件')

  const digest=createHash('sha256').update(fs.readFileSync(path.resolve(import.meta.dirname,'../../Token 预算提醒/budget-hook.exe'))).digest('hex')
  const expected=createHash('sha256').update(JSON.stringify(f.rules.map(rule=>Object.entries(rule).sort(([a],[b])=>a.localeCompare(b))))).digest('hex')
  const legacyCheck=await f.send({action:'check',digest,expected})
  assert.equal(legacyCheck.status,200)
  assert.equal(legacyCheck.body.value.ready,true)
  assert.equal(fs.existsSync(file),false,'check/prepare 未传 systemPromptBudget 时不应新建 AGENTS.md')
})
