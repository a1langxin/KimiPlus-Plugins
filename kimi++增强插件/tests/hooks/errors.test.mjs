import test from 'node:test'
import assert from 'node:assert/strict'
import {hookStore} from '../../钩子/renderer.js'

const rule={event:'SessionStart',command:'echo test'}
const enabled=[{rule,enabled:true}], disabled=[{rule,enabled:false}]

test('切换写入后存储失败，重新加载可恢复原顺序和命令',async()=>{
  let hooks=[rule],state,count=0
  const ctx={storage:{get:()=>state,set:(_,value)=>{
    if (++count===2) throw Error('模拟存储失败')
    state=structuredClone(value)
  }},core:{request(action,p){if (action==='config.save') hooks=p.patch.hooks;return {hooks}}}}
  await assert.rejects(hookStore(ctx,()=>hooks).save(enabled,disabled),/模拟存储失败/)
  assert.deepEqual(await hookStore(ctx,()=>hooks).read(),disabled)
  assert.deepEqual(await hookStore(ctx,()=>hooks).save(disabled,enabled),enabled)
})

test('仅内存变更、磁盘未更新时不能报告保存成功',async()=>{
  let hooks=[], writes=0
  const ctx={storage:{get:()=>undefined},core:{request(action,p){
    if (action==='config.save') {writes++; hooks=p.patch.hooks}
    return {hooks}
  }}}
  await assert.rejects(hookStore(ctx,()=>[]).save([],enabled),/无法确认磁盘配置/)
  assert.equal(writes,1)
  await assert.rejects(hookStore(ctx,()=>[]).save(enabled,[]),/配置不一致/)
  assert.equal(writes,1)
})
