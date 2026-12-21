import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,realpathSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'

export async function fileFixture(dir) {
  const home=realpathSync.native(dir)
  for (const key of Object.keys(process.env)) if (/^GIT_/i.test(key) && !key.endsWith('_SCREENSHOT') && key!=='GIT_PANEL_BROWSER') delete process.env[key]
  Object.assign(process.env,{KIMI_CODE_HOME:home,HOME:home,USERPROFILE:home,GIT_CONFIG_NOSYSTEM:'1',
    GIT_CONFIG_GLOBAL:join(home,'empty.config'),GIT_CEILING_DIRECTORIES:home,GIT_ALLOW_PROTOCOL:''})
  const cwd=join(home,'KIMICODE'), a=join(cwd,'A'), b=join(cwd,'B'), extra=join(home,'外部仓'), empty=join(home,'无仓')
  const rules='*.zip\n/测试文件夹/\n/社区插件目录/\n/node_modules/\n'
  const paths=['测试文件夹/','社区插件目录/','社区插件目录/例子.txt','1.zip','2.zip','3.zip','普通.txt','node_modules/','node_modules/例子.js','work/','work/例子.md','build/','build/例子.txt']
  paths.push('批量/',...Array.from({length:135},(_,i)=>`批量/归档${i}.zip`))
  const run=(path,...args)=>execFileSync('git',args,{cwd:path,encoding:'utf8',windowsHide:true})
  mkdirSync(join(home,'template')); mkdirSync(empty)
  for (const [i,path] of [a,b,extra].entries()) {
    mkdirSync(path,{recursive:true})
    run(path,'init','--quiet','--template='+join(home,'template'),'--initial-branch='+['main','next','stable'][i])
    writeFileSync(join(path,'.gitignore'),rules)
    for (const file of paths) {
      if (file.endsWith('/')) mkdirSync(join(path,file))
      else writeFileSync(join(path,file),'sample')
    }
  }
  const projects={group:{root:cwd,additional_dirs:[extra]},zero:{root:empty}}
  writeFileSync(join(home,'projects.json'),JSON.stringify({schema_version:2,projects}))
  writeFileSync(join(home,'session_index.jsonl'),Object.entries(projects).map(([id,{root}])=>JSON.stringify({
    workDir:root,sessionId:'session_'+id,sessionDir:join(home,'sessions',id,'session_'+id)
  })).join('\n'))
  const status=()=>[a,b,extra].map(path=>[run(path,'--no-optional-locks','status','--porcelain=v2','-z'),run(path,'ls-files','--stage'),readFileSync(join(path,'.gitignore'),'utf8')])
  const before=status()
  const {default:git}=await import('../../公共增强核心/git.cjs')
  const core=git(home)
  return {
    data:{cwd,a,b,extra,empty,paths},
    request(input) {
      if (input.action==='initialize') return {value:'1.11.0'}
      if (!input.discover || ![cwd,empty].includes(input.cwd) || !['repositories','summary','overview','history','ignored','commit','discard'].includes(input.action)) return {error:'测试请求超出范围'}
      return core.handle(input,{busy:false})
    },
    verify(){assert.deepEqual(status(),before)}
  }
}
