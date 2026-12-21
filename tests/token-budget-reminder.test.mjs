import assert from 'node:assert/strict'
import {execFileSync, spawnSync, spawn} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {runPanel} from '../工程工具/panel_browser.mjs'
import {buildHookCommand, isManagedHook, saveRules, updateHookRules} from '../Token 预算提醒/renderer.js'

const root = path.resolve(import.meta.dirname, '..', 'Token 预算提醒')
const read = name => fs.readFileSync(path.join(root, name))
const prompt = 'UserPromptSubmit'
const tool = 'PostToolUse'
const step = inputOther => ({type:'context.append_loop_event', event:{type:'step.end', usage:{inputOther}}})
const tag = n => `<total_tokens>${n} tokens left</total_tokens>`

function fixture(t, config) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), '预算 测试-'))
  t.after(() => fs.rmSync(home, {recursive:true, force:true, maxRetries:5}))
  const session = 'session_test'
  const dir = path.join(home, 'sessions', 'wd_test', session, 'agents', 'main')
  fs.mkdirSync(dir, {recursive:true})
  fs.mkdirSync(path.join(home,'KimiPlusCore'))
  fs.copyFileSync(path.join(root,'budget-hook.exe'),path.join(home,'KimiPlusCore/budget-hook.exe'))
  const rules = updateHookRules([], config, true)
  function wire(...records) {
    fs.writeFileSync(path.join(dir, 'wire.jsonl'), records.map(r => JSON.stringify(r)).join('\n') + '\n')
  }
  function run(event, extra = {}) {
    const {command, matcher} = rules.find(rule => rule.event === event)
    const payload = {hook_event_name:event, session_id:session, tool_name:'Bash', tool_output:'完成', ...extra}
    if (matcher && !new RegExp(matcher).test(payload.tool_name)) return
    const result = spawnSync(command, {shell:true, cwd:home, windowsHide:true, timeout:5000,
      input:JSON.stringify(payload), env:{...process.env, KIMI_CODE_HOME:home, LOCALAPPDATA:home}, encoding:'utf8'})
    assert.equal(result.status, 0, result.error?.message || result.stderr.slice(-300))
    assert.equal(result.stderr.slice(-300), '')
    if (!result.stdout) return
    const output = JSON.parse(result.stdout).hookSpecificOutput
    assert.deepEqual(Object.keys(output), [event === tool ? 'updatedToolOutput' : 'additionalContext'])
    return output.updatedToolOutput ?? output.additionalContext
  }
  return {wire, run, home, dir, rules, session}
}

test('自包含安装入口与源码一致，权限与 Windows 命令长度受控', t => {
  const manifest = JSON.parse(read('plugin.json'))
  assert.equal(manifest.id, 'kimipp.token-budget-reminder')
  assert.deepEqual(manifest.capabilities, ['ui:entry','ui:right-panel','config:read','config:write','storage','net:127.0.0.1','credentials:token-budget-local','commands'])
  assert.ok(read('LICENSE').length)
  execFileSync(process.execPath, ['scripts/build-renderer.mjs', '--check'], {cwd:root})
  const length = buildHookCommand().length
  assert.ok(length < 7800)
  t.diagnostic(`完整命令 ${length} 字符`)
})

test('启停幂等，标记相似的用户命令完整保留，其他工具改写优先', () => {
  const keep = [{event:tool,command:'echo -- kimi-token-budget-reminder'}, {event:'Stop',command:'echo keep'}]
  const rules = updateHookRules(keep, {}, true)
  assert.deepEqual(rules.filter(isManagedHook).map(r => r.event), ['SessionStart', prompt, tool, 'PreCompact', 'PostCompact'])
  assert.deepEqual(rules.slice(-2), keep)
  assert.deepEqual(updateHookRules(rules, {}, true), rules)
  assert.deepEqual(updateHookRules(rules, {}, false), keep)
  assert.deepEqual(updateHookRules([], {midTurn:false,sessionStartHint:false}, true).map(r => r.event), [prompt])
  assert.throws(() => buildHookCommand({budget:-1}), /整数/)
})

test('实际 Shell 执行会话说明、默认 1500 万、按增长扣减和重置', t => {
  const {run, wire, home} = fixture(t)
  assert.match(run('SessionStart'), /虚拟工作预算/)
  wire(step(10000))
  assert.ok(run(prompt).includes(tag(15000000)))
  assert.ok(fs.existsSync(path.join(home, 'token-budget-reminder/state/session_test.json')))
  wire(step(30000))
  assert.equal(run(tool), '完成\n\n'+tag(14980000))
  wire(step(50000))
  assert.equal(run(tool), '完成\n\n'+tag(14960000))
  assert.ok(run(prompt).includes(tag(15000000)))
})

test('正在调用工具时优先采用更新的 usage.record，含缓存，排除非本轮用量', t => {
  const {run,wire} = fixture(t, {budget:5000})
  wire(step(1000))
  run(prompt)
  wire(step(1000), {type:'usage.record', usageScope:'turn', usage:{inputOther:1000,inputCacheRead:800,inputCacheCreation:200,output:50}},
    {type:'usage.record',usageScope:'auxiliary',usage:{inputOther:9000}}, {type:'tool.call',data:'x'.repeat(75000)})
  assert.equal(run(tool), '完成\n\n'+tag(3950))
})

test('提醒间隔包含边界、缩短不回升、归零只提醒一次且继续执行', t => {
  const {run,wire} = fixture(t, {budget:2000,minReminderDelta:1000})
  run(prompt)
  wire(step(999))
  assert.equal(run(tool), undefined)
  wire(step(1000))
  assert.equal(run(tool), '完成\n\n'+tag(1000))
  wire(step(300))
  assert.equal(run(tool), undefined)
  wire(step(3500))
  assert.equal(run(tool), '完成\n\n'+tag(0))
  assert.equal(run(tool), undefined)
  assert.ok(run(prompt).includes(tag(2000)))
})

test('重复压缩事件去重、相同大小的两次成功压缩分别计数，取消时不扣', t => {
  const {run,wire} = fixture(t, {budget:5000,minReminderDelta:0})
  wire(step(100))
  run(prompt)
  run('PreCompact', {token_count:1000})
  wire(step(1100))
  assert.equal(run(tool), '完成\n\n'+tag(4000))
  for (const remaining of [3800,2600]) {
    for (let i=0; i<2; i++) run('PreCompact', {token_count:1200})
    for (let i=0; i<2; i++) run('PostCompact')
    wire(step(100))
    assert.equal(run(tool), '完成\n\n'+tag(remaining))
  }
  wire(step(10))
  assert.equal(run(tool), '完成\n\n'+tag(2600))
})

test('长输出、媒体、空白、已有提醒、其他会话和明确的子代理不改写', t => {
  const {run,wire} = fixture(t, {minReminderDelta:0})
  run(prompt)
  wire(step(100))
  for (const extra of [{tool_output:'x'.repeat(2000)}, {tool_output:' '}, {tool_output:tag(100)},
    {tool_name:'Read',tool_input:{path:'a.PNG'}}, {tool_name:'mcp__screenshots'}, {session_id:'another'},
    {agent_id:'child'}, {session_id:'../bad'}]) assert.equal(run(tool, extra), undefined)
  const text = '原'.repeat(1999)
  assert.equal(run(tool, {tool_output:text}), text+'\n\n'+tag(14999900))
})

function paired(ctx) {
  const request = ctx.core.request
  return {core:{request:(action,params)=>action==='credentials.list'?{items:[{name:'token-budget-local',usable:true}]}:request(action,params)},
    net:{fetch:()=>({status:200,body:JSON.stringify({value:{ready:true}})})}}
}

test('无 hooks 的新用户可启用，回读字段顺序不同也能核对，停用保留其他配置', async () => {
  let config = {default_model:'test'}
  const ctx = {core:{request(action, params) {
    if (action === 'config.save') {
      assert.deepEqual(Object.keys(params.patch), ['hooks'])
      config.hooks = params.patch.hooks.map(rule => Object.fromEntries(Object.entries(rule).reverse()))
    }
    return config
  }}}
  const rules = await saveRules(paired(ctx), [], {}, true)
  assert.equal(rules.length, 5)
  await saveRules(paired(ctx), rules, {}, false)
  assert.deepEqual(config, {default_model:'test', hooks:[]})
})

test('配置警告、格式异常、并发修改和关闭面板均中止写入', async () => {
  for (const config of [null,{warnings:['bad']},{hooks:null},{hooks:[{event:'Stop',command:'x',future:1}]},{hooks:[{event:'Stop',command:'keep'}]},{}]) {
    const calls = []
    const ctx = {core:{request(action){calls.push(action);return config}}}
    await assert.rejects(saveRules(paired(ctx), [], {}, true, AbortSignal.abort()), /警告|刷新|aborted/i)
    assert.deepEqual(calls, ['config.get'])
  }
})

test('写入被拒或回读失败时显式报错', async () => {
  const ctx = {core:{request:()=>({})}}
  await assert.rejects(saveRules(paired(ctx), [], {}, true), /回读|保存后/)
  ctx.core.request = action => { if (action === 'config.save') throw Error('拒绝写入'); return {} }
  await assert.rejects(saveRules(paired(ctx), [], {}, true), /拒绝写入/)
})

test('浏览器加载实际入口，修改、重开、失败恢复、停用并释放面板', async t => {
  await runPanel(t, 'token-budget', read('renderer.js'), fs.readFileSync(new URL('./token-budget/panel.mjs', import.meta.url)))
})

const usage = inputOther => ({type:'usage.record',usageScope:'turn',usage:{inputOther}})
const call = (toolCallId,stepUuid,turnId='0') => ({type:'context.append_loop_event',event:{type:'tool.call',toolCallId,stepUuid,turnId,name:'Bash'}})

test('并行工具只在同一步追加一次，下一步增长不足 1000 仍更新', async t=>{
  const {run,wire,session,home,rules}=fixture(t)
  run(prompt)
  const ids=['a','b','c','d','e']
  wire(usage(100),...ids.map(id=>call(id,'step-1')))
  const outputs=await Promise.all(ids.map(id=>new Promise((resolve,reject)=>{
    const proc=spawn(rules.find(r=>r.event===tool).command,{shell:true,windowsHide:true,cwd:home,
      env:{...process.env,KIMI_CODE_HOME:home,LOCALAPPDATA:home},timeout:5000})
    let out='',err=''
    proc.stdout.setEncoding('utf8').on('data',chunk=>out+=chunk)
    proc.stderr.on('data',chunk=>err+=chunk)
    proc.on('error',reject)
    proc.on('close',status=>status!==0 || err ? reject(Error(err||String(status))):resolve(out))
    proc.stdin.end(JSON.stringify({hook_event_name:tool,session_id:session,tool_name:'Bash',tool_call_id:id,tool_output:'完成'}))
  })))
  assert.equal(outputs.filter(Boolean).length,1)
  assert.ok(outputs.join('').includes(tag(14999900)))
  wire(usage(103),call('f','step-2'))
  assert.equal(run(tool,{tool_call_id:'f'}),'完成\n\n'+tag(14999897))
})

test('真实结构的子代理调用编号独立扣减，跨代理冲突和陈旧编号跳过',t=>{
  const {run,dir,wire}=fixture(t,{budget:1000})
  wire(step(600))
  run(prompt)
  wire(usage(800),call('m','m1'))
  const child=path.join(path.dirname(dir),'agent-0')
  fs.mkdirSync(child)
  const writeChild=(id,n,turn='0')=>fs.writeFileSync(path.join(child,'wire.jsonl'),[usage(n),call(id,'c'+id,turn)].map(x=>JSON.stringify(x)).join('\n')+'\n')
  writeChild('child',300)
  assert.equal(run(tool,{tool_call_id:'child'}),'完成\n\n'+tag(700))
  assert.equal(run(tool,{tool_call_id:'m'}),'完成\n\n'+tag(800))
  assert.equal(run(tool,{tool_call_id:'old'}),undefined)
  writeChild('r',150,'1')
  assert.equal(run(tool,{tool_call_id:'r'}),'完成\n\n'+tag(850))
  wire(usage(850),call('same','m2'))
  writeChild('same',400)
  assert.equal(run(tool,{tool_call_id:'same'}),undefined)
  assert.equal(run(tool,{tool_call_id:'same',agent_id:'main'}),'完成\n\n'+tag(750))
})

test('结构化输出和 UTF-16 截断边界只记账，同步骤后续短文本补提醒',t=>{
  const {wire,run}=fixture(t)
  run(prompt)
  wire(usage(1900),call('a','step'),call('b','step'))
  for (const text of ['{"code":0}', '[1,2]', '𠮷'.repeat(1000)]) assert.equal(run(tool,{tool_call_id:'a',tool_output:text}),undefined)
  assert.equal(run(tool,{tool_call_id:'b'}),'完成\n\n'+tag(14998100))
})
