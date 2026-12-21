const fs = require('node:fs'), path = require('node:path')
const {execFile} = require('node:child_process')

class Problem extends Error {}

function gitExecutable() {
  const dirs = [process.env.ProgramFiles && path.join(process.env.ProgramFiles,'Git/cmd'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA,'Programs/Git/cmd'),...(process.env.PATH||'').split(';')]
  for (const dir of dirs) {
    if (!/^[a-z]:[\\/]/i.test(dir)) continue
    const file = path.join(dir,'git.exe')
    if (fs.existsSync(file)) return file
  }
  throw new Problem('找不到 Git for Windows，请安装后重试。')
}

function createGit() {
  let gitPath
  const env = {...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_LITERAL_PATHSPECS:'1',LC_ALL:'C'}
  for (const key of Object.keys(env)) {
    if (/^GIT_(DIR|COMMON_DIR|WORK_TREE|INDEX_FILE|PREFIX|OBJECT_DIRECTORY)$/i.test(key)) delete env[key]
  }
  const checkEnv = Object.fromEntries(Object.entries(env).filter(([key])=>!/^GIT_(LITERAL|GLOB|NOGLOB|ICASE)_PATHSPECS$/i.test(key)))
  return function git(cwd,args,input,{timeout=args[0]==='push'?90000:30000,emptyExit,signal}={}) {
    gitPath ??= gitExecutable()
    const flags = ['--no-pager','--no-optional-locks','-c','color.ui=false','-c','core.quotepath=false','-C',cwd]
    if (!['add','commit','push','switch'].includes(args[0])) flags.push('-c','core.fsmonitor=false','-c','core.hooksPath=')
    return new Promise((resolve,reject)=>{
      const options = {env:args[0]==='check-ignore'?checkEnv:env,signal,windowsHide:true,timeout,maxBuffer:8*1024*1024,encoding:'utf8'}
      const child = execFile(gitPath,[...flags,...args],options,(err,out,stderr)=>{
        if (!err || (emptyExit!==undefined && err.code===emptyExit && !out && !stderr)) return resolve(out)
        let reason = (stderr||out).trim().replace(/(\w+:\/\/)[^\s/]*@/g,'$1…@').slice(-1000)
        if (err.code==='ENOENT') reason = '找不到 Git，请安装 Git for Windows，确认 PATH 后重新启用公共增强核心。'
        else if (err.killed) reason = 'Git 操作超时，请刷新并核对仓库状态。'
        else if (err.code==='ERR_CHILD_PROCESS_STDIO_MAXBUFFER') reason = 'Git 输出过大，请在终端查看。'
        else if (reason.includes('not a git repository')) reason = '当前项目不是 Git 仓库。'
        else if (reason.includes('Author identity unknown')) reason = '请先在 Git 中设置 user.name 和 user.email。'
        reject(new Problem(reason || 'Git 操作失败，请在终端检查仓库状态。'))
      })
      child.stdin.on('error',()=>{})
      child.stdin.end(input)
    })
  }
}

module.exports = {createGit,Problem}
