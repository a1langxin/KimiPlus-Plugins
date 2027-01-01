import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runPanel} from '../../../工程工具/验证组件/panel_browser.mjs'
import {groupRules,toggleGroup,hookStore} from '../../钩子/renderer.js'
import {updateHookRules} from '../../Token 预算提醒/renderer.js'

const personal={event:'Stop',command:'echo keep'}
const wrap=rule=>({rule,enabled:true})
const budget=updateHookRules([],{},true)
const rows=[...budget.slice(0,2),personal,...budget.slice(2)].map(wrap)
const active=items=>items.filter(x=>x.enabled).map(x=>x.rule)

test('识别真实生成的五条规则，按事件顺序聚合，不合并用户或相似命令',()=>{
  const similar=[{...budget[1],command:budget[1].command+' && echo keep'}, {...budget[1],event:'Stop'},personal]
  const result=groupRules([...rows,...similar.map(wrap)])
  assert.equal(result.length,5)
  assert.equal(result[0].id,'kimipp.token-budget-reminder')
  assert.deepEqual(active(result[0].members),budget)
  assert.deepEqual(result.slice(1).map(g=>g.members[0].rule),[personal,...similar])
  const reduced=updateHookRules([],{budget:54321,midTurn:false,sessionStartHint:false},true)
  const [group]=groupRules(reduced.map(wrap))
  assert.equal(group.members.length,1)
  assert.match(group.summary,/54,321/)
})

test('一次写入整组停用，重开后恢复原有参数、顺序和个人规则',async()=>{
  let hooks=active(rows),state,writes=0
  const ctx={core:{request(action,p){
    if(action==='config.save'){hooks=p.patch.hooks;writes++}
    return {hooks}
  }},storage:{get:()=>state,set:(_,v)=>{state=structuredClone(v)}}}
  const first=hookStore(ctx,()=>hooks)
  const off=await first.save(rows,toggleGroup(rows,groupRules(rows)[0]))
  assert.equal(writes,1)
  assert.deepEqual(hooks,[personal])
  const reopened=hookStore(ctx,()=>hooks)
  assert.deepEqual(await reopened.read(),off)
  await reopened.save(off,toggleGroup(off,groupRules(off)[0]))
  assert.equal(writes,2)
  assert.deepEqual(hooks,active(rows))
  assert.deepEqual(state.paused,[])
})

test('部分暂停可一次恢复；预算插件更新设置后只操作新规则，旧记录不会重复启用',()=>{
  const partial=rows.with(1,{...rows[1],enabled:false})
  assert.deepEqual(toggleGroup(partial,groupRules(partial)[0]),rows)
  const paused=toggleGroup(rows,groupRules(rows)[0])
  for(const config of [{},{budget:4000,sessionStartHint:false}]) {
    const own=updateHookRules([],config,true)
    const updated=[...paused,...own.map(wrap)]
    const [group]=groupRules(updated)
    assert.deepEqual(active(group.members),own)
    assert.equal(group.members.length,own.length)
    const off=toggleGroup(updated,group)
    assert.deepEqual(active(off),[personal])
    assert.deepEqual(active(toggleGroup(off,groupRules(off)[1])),[personal,...own])
  }
})

test('同一事件重复时拒绝整组写入，外部修改时拒绝覆盖',async()=>{
  const duplicates=[...rows,wrap(budget[0])]
  assert.throws(()=>toggleGroup(duplicates,groupRules(duplicates)[0]),/多个版本/)
  const store=hookStore({core:{request:action=>{assert.equal(action,'config.get');return {hooks:[personal]}}},storage:{get:()=>undefined}},()=>assert.fail())
  await assert.rejects(store.save(rows,toggleGroup(rows,groupRules(rows)[0])),/其他窗口/)
})

test('隔离浏览器加载两个插件：分组、搜索、启停、错误恢复、跳转、窄屏和只读来源',async t=>{
  const file=name=>readFileSync(new URL(name,import.meta.url))
  await runPanel(t,'hook-groups',file('../../钩子/renderer.js'),file('groups-panel.mjs'),[['/budget.js',file('../../Token 预算提醒/renderer.js')]])
})


test('两个全新 KimiCode+ 插件自动聚合，名称相同也不互相启停，同一事件允许多个命令',()=>{
  const sources=[
    {event:'Stop',command:String.raw`node "%APPDATA%\EnhancedKimiDesktop\plugins\alpha.helper\finish.js"`},
    {event:'Stop',command:'node report.js --kimipp-plugin=beta.helper'},
    {event:'PreToolUse',command:String.raw`"C:\Users\test user\AppData\Local\KimiPlusSuite\kimicode-plus\data\plugins\alpha.helper\begin.exe" --start`},
    {event:'Stop',command:'node log.js --kimipp-plugin=beta.helper'},
    {event:'Stop',command:'node clean.js --kimipp-plugin=alpha.helper'}
  ].map(wrap)
  const list=groupRules(sources,new Map(),['alpha.helper','beta.helper'].map(pluginId=>({pluginId,pluginName:'同名插件'})))
  assert.deepEqual(list.map(g=>[g.id,g.name,g.members.length]),[['alpha.helper','同名插件',3],['beta.helper','同名插件',2]])
  assert.deepEqual(active(toggleGroup(sources,list[0])),[sources[1].rule,sources[3].rule])
  assert.deepEqual(active(toggleGroup(sources,list[1])),[sources[0].rule,sources[2].rule,sources[4].rule])
})

test('新旧环境变量和标准盘符路径可归为同一插件',()=>{
  const locations=[
    '%LOCALAPPDATA%/KimiPlusSuite/kimicode-plus/data/plugins/demo.helper/main.js',
    'D:/Users/测试 用户/AppData/Local/KimiPlusSuite/kimicode-plus/data/plugins/demo.helper/main.js',
    '%APPDATA%/EnhancedKimiDesktop/plugins/demo.helper/main.js',
    'C:/Users/测试 用户/AppData/Roaming/EnhancedKimiDesktop/plugins/demo.helper/main.js',
  ]
  const entries=locations.map((file,index)=>wrap({event:'Stop',command:`node "${file}"${index===0?' --kimipp-plugin=demo.helper':''}`}))
  const groups=groupRules(entries)
  assert.equal(groups.length,1)
  assert.equal(groups[0].id,'demo.helper')
  assert.deepEqual(groups[0].members,entries)
})

test('普通命令、伪路径、冲突声明和追加 shell 指令均不推断归属',()=>{
  const commands=['node same.js','node same.js',String.raw`echo "%APPDATA%\EnhancedKimiDesktop\plugins\demo\run.cmd"`,
    'node %APPDATA%/EnhancedKimiDesktop/plugins/demo.helper/../file.js',
    'node %APPDATA%/EnhancedKimiDesktop/plugins/demo.helper/file.js --kimipp-plugin=another.helper',
    'node x.js --kimipp-plugin=demo.helper --kimipp-plugin=another.helper',
    'node x.js --kimipp-plugin=invalid',
    'node x.js --kimipp-plugin=demo.helper && echo keep',
    'node %LOCALAPPDATA%/KimiPlusSuite/kimicode-plus/data/plugins/demo.helper/./file.js',
    'node %LOCALAPPDATA%/KimiPlusSuite/kimicode-plus/data/plugins/demo.helper/../file.js',
    'node %LOCALAPPDATA%/KimiPlusSuite/kimicode-plus/data/plugins/demo.helper/file.js --kimipp-plugin=another.helper',
    'node %APPDATA%/KimiPlusSuite/kimicode-plus/data/plugins/demo.helper/file.js',
    'node C:/work/plugins/demo.helper/file.js',
    'node C:/Users/a/AppData/Local/KimiPlusSuite/kimicode-plus/data-backup/plugins/demo.helper/file.js',
    'node C:/Users/a/AppData/Local/KimiPlusSuite/kimicode-plus/data/plugins/demo.helper//file.js']
  const items=groupRules(commands.map((command,i)=>wrap({event:i?'Stop':'PreCompact',command})))
  assert.equal(items.length,commands.length)
  assert.ok(items.every(item=>!item.id))
})
