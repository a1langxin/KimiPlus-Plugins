import assert from 'node:assert/strict'
import {before, after, test} from 'node:test'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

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

const parent=join(root,'parent')
const empty=join(root,'empty')
const a=join(parent,'A'), b=join(parent,'B'), worktree=join(parent,'W')
const attached=join(root,'attached')
const layers=join(parent,'ordinary'), deep=join(layers,'deep'), nested=join(attached,'inner')
const missing=join(root,'missing')
const newSession=(name,dir,additional_dirs=[])=>({name,dir,additional_dirs,sessionId:'session_'+name})
const group=newSession('group',parent,[attached,b,missing])
const zero=newSession('zero',empty)
const within=newSession('within',join(a,'build'))
const explicitDeep=newSession('explicitDeep',parent,[deep])
const fixtureProjects=[newSession('fixture',cwd,[other,cwd]),group,zero,within,explicitDeep]
function saveProjects(projects=fixtureProjects,{deleted=[],sessions=projects}={}) {
  writeFileSync(join(root,'session_index.jsonl'),sessions.map(({sessionId,name,dir})=>
    JSON.stringify({sessionId,workDir:dir,sessionDir:join(root,'sessions',name,sessionId)})).join('\n'))
  writeFileSync(join(root,'projects.json'),JSON.stringify({schema_version:2,deleted_project_ids:deleted,projects:Object.fromEntries(projects.map(({name,dir,additional_dirs})=>
    [name,{root:dir,additional_dirs}]))}))
}
const discovered=(action,values={},project=group)=>request(action,{discover:true,sessionId:project.sessionId,cwd:project.dir,projectId:project.name,path:a,...values})
const workspace=(action,values={},project=group)=>discovered(action,{workspaceId:project.name,sessionId:'',...values},project)
const runGit=(dir,args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8',windowsHide:true})

before(()=>{
  const template=join(root,'template')
  for (const dir of [a,b,deep,attached,nested]) {
    mkdirSync(dir,{recursive:true})
    runGit(dir,['init','--quiet','--initial-branch=main','--template='+template])
  }
  runGit(a,['worktree','add','--quiet','--orphan','-b','worktree',worktree])
  mkdirSync(empty)
  mkdirSync(join(parent,'invalid'))
  writeFileSync(join(parent,'invalid','.git'),'gitdir: ./missing\n')
  symlinkSync(other,join(parent,'junction'),'junction')
  symlinkSync(other,join(a,'junction'),'junction')
  mkdirSync(within.dir)
  writeFileSync(join(within.dir,'child.txt'),'ignored by its parent repository')
  for (const dir of [a,deep]) {
    writeFileSync(join(dir,'.gitignore'),'*.tmp\nbuild/\n[[]draft].zip\n')
    writeFileSync(join(dir,'ignored.tmp'),'ignored')
    writeFileSync(join(dir,'tracked.tmp'),'tracked')
    writeFileSync(join(dir,'note.txt'),'untracked')
    runGit(dir,['add','-f','--','tracked.tmp'])
  }
  writeFileSync(join(a,'[draft].zip'),'ignored')
  saveProjects()
})

test('新版先列手动仓库，再按目录补直属仓；分离原始目录和仓库列表',async()=>{
  const {value}=await discovered('repositories')
  assert.deepEqual(value?.roots,[attached,b,a,worktree,nested])
  assert.deepEqual(value.dirs,[parent,attached,b,missing])
  assert.equal(value.projectId,group.name)
  assert.equal(value.warnings.length,2)
  assert.ok(value.warnings.some(warning=>warning.includes(missing)))
  assert.ok(value.warnings.some(warning=>warning.includes(join(parent,'invalid'))))
  for (const repo of [a,worktree,nested]) assert.equal((await discovered('summary',{path:repo})).value?.count>=0,true)
  assert.match((await discovered('summary',{path:deep})).error,/关联目录已变化/)
  assert.ok((await discovered('repositories',{},explicitDeep)).value?.roots.includes(deep))
  assert.deepEqual((await discovered('repositories',{},within)).value?.roots,[a])
  assert.deepEqual(await discovered('repositories',{discover:false}),{value:{projectId:group.name,roots:[attached,b]}})
})

test('已验证零仓项目允许设置；伪造关联只保留旧的当前仓回退',async()=>{
  assert.deepEqual(await discovered('repositories',{},zero),{value:{projectId:zero.name,roots:[],dirs:[empty]}})
  assert.ok((await discovered('repositories',{sessionId:'session_unknown'})).error)
  assert.deepEqual(await discovered('repositories',{sessionId:'session_unknown',cwd:a}),{value:{projectId:'',roots:[a]}})
  assert.deepEqual(await discovered('summary',{sessionId:'session_unknown',cwd:a,projectId:''}).then(result=>result.value?.branch),'main')
  assert.match((await discovered('summary',{projectId:'forged'})).error,/关联目录已变化/)
  assert.match((await discovered('summary',{path:join(parent,'junction')})).error,/关联目录已变化/)
})

test('无会话工作区从项目登记发现真仓库，读取概览和忽略项',async()=>{
  const expected=await discovered('repositories')
  try {
    saveProjects(fixtureProjects,{sessions:[]})
    rmSync(join(root,'session_index.jsonl'))
    assert.deepEqual(await workspace('repositories',{projectId:undefined}),expected)
    assert.deepEqual(await workspace('repositories',{},zero),{value:{projectId:zero.name,roots:[],dirs:[empty]}})
    const {value}=await workspace('overview')
    assert.equal(value.root,a)
    assert.equal(value.branch,'main')
    assert.ok(value.files.some(file=>file.path==='tracked.tmp' && file.staged))
    assert.equal((await workspace('overview',{path:attached})).value?.root,attached)
    assert.deepEqual(await workspace('ignored',{root:parent,partial:true,paths:['A/ignored.tmp','A/tracked.tmp','A/missing']}),
      {value:{hits:['A/ignored.tmp'],skipped:['A/missing']}})
    assert.deepEqual(await workspace('ignored',{root:attached,paths:['inner/']}),{value:[]})
  } finally { saveProjects() }
})

test('无会话工作区拒绝未知身份、无效根和越界路径，不回退到当前仓',async()=>{
  const legacyTarget={cwd:a,path:a,projectId:''}
  for (const values of [legacyTarget,{...legacyTarget,workspaceId:'unknown'},
    {...legacyTarget,workspaceId:undefined},{...legacyTarget,workspaceId:'__proto__'},
    {...legacyTarget,discover:false},{...legacyTarget,sessionId:undefined},
    {...legacyTarget,sessionId:'session_unknown'},{...legacyTarget,workspaceId:''}]) {
    for (const action of ['repositories','overview','ignored']) {
      assert.ok((await workspace(action,values)).error,`${action} ${JSON.stringify(values)}`)
    }
  }
  for (const sessionId of [undefined,'']) {
    assert.ok((await request('repositories',{discover:true,cwd:a,sessionId})).error)
  }
  for (const values of [{workspaceId:'unknown'},{cwd:attached},{cwd:'A'},{cwd:'\\\\remote\\share'},{projectId:'other'},
    {sessionId:group.sessionId},{sessionId:null}]) {
    assert.ok((await workspace('repositories',values)).error,JSON.stringify(values))
  }
  for (const path of [deep,other,join(parent,'junction')]) assert.ok((await workspace('overview',{path})).error,path)
  assert.ok((await workspace('ignored',{root:other,paths:[]})).error)
  assert.ok((await workspace('ignored',{root:parent,paths:['junction/inner/']})).error)
  const junction=newSession('junction',join(parent,'junction'),[a])
  const absent=newSession('absent',missing,[a])
  const metadata=newSession('metadata',join(a,'.git'),[a])
  try {
    saveProjects([...fixtureProjects,junction,absent,metadata],{deleted:[group.name]})
    for (const project of [group,junction,absent,metadata]) {
      assert.ok((await workspace('repositories',{},project)).error,project.name)
    }
  } finally { saveProjects() }
})

test('无会话工作区只允许三种读取，且不影响正式会话确认',async()=>{
  const confirm=await prepare(), before=runGit(a,['status','--porcelain=v2','-z'])
  const {value:{revision}}=await discovered('overview')
  for (const action of ['summary','branches','history','diff','detail','switch','create','commit','commitPush','push','confirm','discard','other']) {
    const result=await workspace(action,{confirm,revision,includeAll:true,message:'no session'})
    assert.ok(result.error,action)
  }
  assert.equal(runGit(a,['status','--porcelain=v2','-z']),before)
  const lock=join(a,'.git','index.lock')
  writeFileSync(lock,'')
  try { assert.match((await discovered('confirm',{confirm})).error,/index\.lock/) }
  finally { rmSync(lock) }
})

test('忽略判定接收文件根并跨仓批量判断，准确返回目录斜杠且无需选中仓',async()=>{
  const paths=['A/ignored.tmp','A/tracked.tmp','A/build/','A/[draft].zip','ordinary/deep/tracked.tmp','ordinary/deep/ignored.tmp','ordinary/deep/note.txt','ordinary/']
  const snapshots=[a,deep].map(dir=>runGit(dir,['status','--porcelain=v2','-z']))
  assert.deepEqual(await discovered('ignored',{root:parent,path:b,paths}),{value:['A/ignored.tmp','A/build/','A/[draft].zip','ordinary/deep/ignored.tmp']})
  assert.deepEqual(await discovered('ignored',{root:parent,paths:['A/tracked.tmp','ordinary/']}),{value:[]})
  assert.deepEqual(await discovered('ignored',{root:within.dir,paths:[]},within),{value:[]})
  assert.deepEqual(await discovered('ignored',{root:within.dir,paths:['child.txt']},within),{value:['child.txt']})
  assert.deepEqual(await discovered('ignored',{root:attached,paths:['inner/']}),{value:[]})
  assert.deepEqual([a,deep].map(dir=>runGit(dir,['status','--porcelain=v2','-z'])),snapshots)
})

test('忽略判定拒绝未经验证的文件根和越界、不存在、内部或类型不符的路径',async()=>{
  for (const paths of [['../outside'],['A/.git/config'],['A/.GIT./config'],['A\\ignored.tmp'],['A/junction/inner/'],['junction/inner/'],['A/tracked.tmp/'],['A/missing'],['/absolute'],Array(129).fill('A/tracked.tmp'),['a'.repeat(61000)]]) {
    assert.ok((await discovered('ignored',{root:parent,paths})).error,JSON.stringify(paths[0].slice(0,50)))
  }
  for (const values of [{root:deep},{root:a},{sessionId:'session_unknown'},{projectId:''},{discover:false}]) {
    assert.ok((await discovered('ignored',{root:parent,paths:['A/tracked.tmp'],...values})).error,JSON.stringify(values))
  }
  assert.ok((await discovered('ignored',{root:parent,paths:['invalid/']})).error)
})

async function prepare() {
  const {value:{revision}}=await discovered('overview')
  const {value}=await discovered('commit',{revision,includeAll:true,message:'test'})
  assert.ok(value?.confirm)
  return value.confirm
}

test('摘要预读不作废确认；切仓概览成功后，切回原仓仍拒绝旧确认',async()=>{
  const intact=await prepare()
  const before=runGit(a,['status','--porcelain=v2','-z'])
  assert.ok((await discovered('summary',{path:b})).value)
  assert.ok((await discovered('overview',{path:deep})).error)
  assert.equal((await discovered('discard',{path:b,confirm:intact})).value,true)
  const lock=join(a,'.git','index.lock')
  writeFileSync(lock,'')
  try { assert.match((await discovered('confirm',{confirm:intact})).error,/index\.lock/) }
  finally { rmSync(lock) }
  const confirm=await prepare()
  assert.ok((await discovered('overview',{path:b})).value)
  assert.ok((await discovered('overview')).value)
  assert.match((await discovered('confirm',{confirm})).error,/仓库状态已变化/)
  assert.equal(runGit(a,['status','--porcelain=v2','-z']),before)
})

test('部分判定保留同层有效结果，并区分失效路径和越界请求',async()=>{
  const mixed={partial:true,root:parent,paths:['A/ignored.tmp','invalid/','A/missing','A/note.txt']}
  const result=await discovered('ignored',mixed)
  assert.deepEqual(result.value.hits,['A/ignored.tmp'])
  assert.deepEqual(result.value.skipped.sort(),['A/missing','invalid/'])
  assert.ok((await discovered('ignored',{...mixed,paths:['../outside']})).error)
})

test('跨窗口、迟到概览和切会话时尚未返回的确认互相隔离',async()=>{
  const {value:{revision}}=await discovered('overview')
  const prepareAt=(viewer,order)=>discovered('commit',{viewer,order,revision,includeAll:true,message:'test'})
  const first=(await prepareAt('one',5)).value.confirm
  const second=(await prepareAt('two',1)).value.confirm
  assert.ok((await discovered('overview',{viewer:'one',order:4,path:b})).value)
  assert.ok((await discovered('overview',{viewer:'three',order:6,path:b})).value)
  const lock=join(a,'.git','index.lock')
  writeFileSync(lock,'')
  try {
    for (const [viewer,confirm] of [['one',first],['two',second]]) {
      assert.match((await discovered('confirm',{viewer,order:7,confirm})).error,/index\.lock/)
    }
  } finally {rmSync(lock)}
  const pending=prepareAt('one',8)
  await discovered('discard',{viewer:'one',order:8})
  const result=await pending
  assert.match(result.error,/仓库状态已变化/)
  const newer=(await prepareAt('one',9)).value.confirm
  assert.ok((await discovered('overview',{viewer:'one',order:10,path:b})).value)
  assert.match((await discovered('confirm',{viewer:'one',order:11,confirm:newer})).error,/仓库状态已变化/)
})

test('待确认按原目标独立作废，项目变更时仍可调用且重复调用成功',async()=>{
  const confirm=await prepare()
  const before=runGit(a,['status','--porcelain=v2','-z'])
  try {
    saveProjects(fixtureProjects.filter(project=>project!==group))
    assert.equal((await discovered('discard',{confirm})).value,true)
    assert.equal((await discovered('discard',{confirm})).value,true)
  } finally { saveProjects() }
  assert.match((await discovered('confirm',{confirm})).error,/仓库状态已变化/)
  assert.equal(runGit(a,['status','--porcelain=v2','-z']),before)
})

test('临时 HTTP 核心公布版本、检查工作区凭据及动作并限制忽略请求原始字节数',async t=>{
  const {createService,profile}=await import('../../公共增强核心/core.cjs')
  const store=profile(join(root,'core-http'))
  const key='1'.repeat(64)
  store.set('git.json',{digest:createHash('sha256').update(key).digest('hex')})
  const server=createService(store,root,root)
  t.after(()=>new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve())))
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  async function send(body,credential=key) {
    const res=await fetch(`http://127.0.0.1:${server.address().port}/v1/git`,{
      method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${credential}`},body
    })
    return {status:res.status,body:await res.json()}
  }
  assert.deepEqual(await send('{"action":"ping"}'),{status:200,body:{value:'1.13.1'}})
  const fields={discover:true,cwd:parent,sessionId:'',workspaceId:group.name}
  const sendAction=(action,values,credential)=>send(JSON.stringify({action,...fields,...values}),credential)
  const unpaired=await sendAction('repositories',{},'2'.repeat(64))
  assert.equal(unpaired.status,401)
  assert.equal(unpaired.body.code,'CONNECT')
  assert.equal(unpaired.body.value,undefined)
  assert.deepEqual((await sendAction('repositories')).body.value?.roots,[attached,b,a,worktree,nested])
  assert.equal((await sendAction('overview',{projectId:group.name,path:a})).body.value?.root,a)
  for (const action of ['initialize','ping','connect','result','commit','confirm','discard']) {
    assert.ok((await sendAction(action)).body.error,action)
  }
  for (const identity of [{sessionId:group.sessionId},{sessionId:'',workspaceId:group.name}]) {
    const body=JSON.stringify({action:'ignored',discover:true,cwd:parent,root:parent,projectId:group.name,paths:['A/ignored.tmp'],...identity})
    const padding=60*1024-Buffer.byteLength(body)
    assert.deepEqual(await send(body+' '.repeat(padding-1)),{status:200,body:{value:['A/ignored.tmp']}})
    assert.equal((await send(body+' '.repeat(padding))).status,413)
  }
})
