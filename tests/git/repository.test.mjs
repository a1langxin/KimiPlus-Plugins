import assert from 'node:assert/strict'
import {before, after, test} from 'node:test'
import {execFileSync} from 'node:child_process'
import {mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

// Node runs this test file in its own process. Only the two empty fixtures are Git targets.
const root=realpathSync.native(mkdtempSync(join(tmpdir(),'git-plugin-')))
const sessionId='session_fixture', projectId='fixture'
const cwd=join(root,'one','同名'), other=join(root,'two','同名')
const input={sessionId,cwd,projectId,path:cwd}
const jobs={busy:false,start:run=>run()}
let core
const request=(action,values={})=>core.handle({...input,action,...values},jobs)
const inspect=()=>execFileSync('git',['--no-optional-locks','status','--porcelain=v2','--branch'],{cwd,encoding:'utf8',windowsHide:true})

before(async()=>{
  for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key)) delete process.env[key]
  Object.assign(process.env,{KIMI_CODE_HOME:root,HOME:root,USERPROFILE:root,GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:join(root,'empty.config'),GIT_CEILING_DIRECTORIES:root,GIT_ALLOW_PROTOCOL:''})
  const template=join(root,'template')
  mkdirSync(template)
  for (const dir of [cwd,other]) {
    mkdirSync(dir,{recursive:true})
    execFileSync('git',['init','--quiet','--initial-branch=main','--template='+template],{cwd:dir,windowsHide:true})
  }
  writeFileSync(join(root,'session_index.jsonl'),JSON.stringify({sessionId,workDir:cwd,sessionDir:join(root,'sessions',projectId,sessionId)}))
  writeFileSync(join(root,'projects.json'),JSON.stringify({schema_version:2,projects:{fixture:{root:cwd,additional_dirs:[other,cwd]}}}))
  writeFileSync(join(cwd,'文件 A.txt'),'one\ntwo')
  writeFileSync(join(cwd,'image.bin'),Buffer.from([0,2,3]))
  const {default:gitModule}=await import('../../公共增强核心/git.cjs')
  core=gitModule()
})
after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100}))

test('关联项目按路径去重，同名仓库保留独立状态',async()=>{
  assert.deepEqual(await request('repositories'),{value:{projectId,roots:[cwd,other]}})
  assert.deepEqual(await request('summary'),{value:{branch:'main',oid:'',count:2}})
  assert.equal((await request('summary',{path:other})).value.count,0)
})
test('空历史、未跟踪文本和二进制文件的概览及差异',async()=>{
  const {value:data}=await request('overview')
  assert.equal(data.root,cwd)
  assert.equal(data.target,null)
  assert.equal(data.files.find(f=>f.path==='文件 A.txt').work.plus,2)
  assert.equal(data.files.find(f=>f.path==='image.bin').work.binary,true)
  assert.ok(data.files.every(f=>!f.staged && f.unstaged && f.xy==='??'))
  assert.deepEqual(await request('branches'),{value:[]})
  assert.deepEqual(await request('diff'),{value:{text:'',truncated:false}})
  assert.deepEqual(await request('history',{offset:0}),{value:{items:[],more:false}})
})
test('项目关联失效、首次提交前建分支和无远端推送均须拒绝',async()=>{
  const {value:{revision}}=await request('overview')
  assert.match((await request('summary',{projectId:'wrong'})).error,/关联目录已变化/)
  assert.match((await request('create',{revision,name:'test'})).error,/首次提交/)
  assert.match((await request('push',{revision})).error,/配置远程仓库/)
  assert.match((await request('commit',{revision,includeAll:false,message:'test'})).error,/没有可提交/)
})
test('准备操作不改暂存区，变更后拒绝旧确认和再次确认',async()=>{
  const before=inspect(),{value:{revision}}=await request('overview')
  const {value:pending}=await request('commit',{revision,includeAll:true,message:'test'})
  assert.equal(pending.title,'提交')
  assert.ok(pending.confirm && pending.detail.includes('包含未暂存和未跟踪文件 · 2 个文件'))
  assert.equal(inspect(),before)
  writeFileSync(join(cwd,'new.txt'),'later')
  const changed=inspect()
  assert.notEqual(before,changed)
  for (let i=0;i<2;i++) assert.match((await request('confirm',{confirm:pending.confirm})).error,/仓库状态已变化/)
  assert.equal(inspect(),changed)
  assert.equal((await request('summary')).value.oid,'')
})
