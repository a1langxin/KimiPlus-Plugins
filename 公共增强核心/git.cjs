const fs = require('node:fs'), path = require('node:path')
const repositories = require('./projects.cjs')

function gitExecutable() {
  const dirs = [path.join(process.env.ProgramFiles,'Git/cmd'),path.join(process.env.LOCALAPPDATA,'Programs/Git/cmd'),...process.env.PATH.split(';')]
  for (const dir of dirs) {
    if (!/^[a-z]:[\\/]/i.test(dir)) continue
    const file = path.join(dir,'git.exe')
    if (fs.existsSync(file)) return file
  }
  throw Error('找不到 Git for Windows，请安装后重试。')
}
function locate(dir) {
  const local = value => typeof value==='string' && /^[a-z]:[\\/]/i.test(value) && !value.includes('\0')
  if (!local(dir)) throw Error('当前会话需要使用本机磁盘上的项目。')
  let current = fs.realpathSync.native(dir)
  if (!local(current) || !fs.statSync(current).isDirectory()) throw Error('当前会话需要使用本机磁盘上的项目。')
  while (true) {
    if (fs.existsSync(path.join(current,'.git'))) return current
    const parent = path.dirname(current)
    if (parent===current) throw Error('当前会话目录不属于 Git 仓库。请打开已有 Git 仓库的本机项目。')
    current = parent
  }
}
module.exports = function gitModule() {
  let manager
  return {
    async handle(input,jobs) {
      try {
        if (input.action==='repositories') return {value:repositories(input,locate)}
        if (typeof input.sessionId!=='string' || !input.cwd) return {error:'请更新 Git 管理插件并打开本机项目。'}
        const project = repositories(input,locate)
        if (input.projectId!==project.projectId || !project.roots.includes(input.path)) return {error:'项目关联目录已变化，请刷新后重新选择。'}
        manager ??= createGitManager({resolveRoot:locate,gitPath:gitExecutable()})
        if (input.action==='confirm') return jobs.start(()=>manager(input))
        if (jobs.busy && ['commit','commitPush','push','switch','create'].includes(input.action)) return {error:'上次操作仍在进行。'}
        return manager(input)
      } catch(e) { return {error:e.code?'无法访问本机目录，请检查项目目录后刷新。':e.message} }
    }
  }
}

function createGitManager({resolveRoot, gitPath}) {
  const {execFile} = require('node:child_process')
  const {createHash,randomUUID} = require('node:crypto')
  class Problem extends Error {}
  const changed = '仓库状态已变化，请刷新后重新确认。'
  const hash = data=>createHash('sha256').update(data).digest('hex')
  const lines = text=>text.split('\n').filter(Boolean)
  const env = {...process.env,GIT_TERMINAL_PROMPT:'0',GCM_INTERACTIVE:'never',GIT_LITERAL_PATHSPECS:'1',LC_ALL:'C'}
  for (const key of ['GIT_DIR','GIT_COMMON_DIR','GIT_WORK_TREE','GIT_INDEX_FILE','GIT_PREFIX','GIT_OBJECT_DIRECTORY']) delete env[key]
  function git(cwd,args,input) {
    const flags = ['--no-pager','--no-optional-locks','-c','color.ui=false','-c','core.quotepath=false','-C',cwd]
    if (!['add','commit','push','switch'].includes(args[0])) flags.push('-c','core.fsmonitor=false','-c','core.hooksPath=')
    return new Promise((resolve,reject)=>{
      const child = execFile(gitPath,[...flags,...args],{env,windowsHide:true,timeout:args[0]==='push'?90000:30000,maxBuffer:8*1024*1024,encoding:'utf8'},(err,out,stderr)=>{
        if (!err) return resolve(out)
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
  async function repository(input) {
    const root = await resolveRoot(input.path)
    const top = (await git(root,["rev-parse","--show-toplevel"])).trimEnd()
    if (path.relative(root,top)!=="") throw new Problem("仓库路径发生变化，请检查项目目录后刷新。")
    return root
  }
  function parseStatus(raw) {
    const records = raw.split('\0'), files = [], info = {}
    for (let i=0;i<records.length;i++) {
      const line = records[i]
      if (!line) continue
      if (line.startsWith('# branch.')) {
        const k = line.indexOf(' ',9)
        info[line.slice(9,k)] = line.slice(k+1); continue
      }
      const type = line[0], fields = {'1':8,'2':9,'u':10,'?':1}[type]
      if (!fields) throw new Problem('当前 Git 状态格式不受支持。')
      let pos = 0
      for (let j=0;j<fields;j++) pos = line.indexOf(' ',pos)+1
      const xy = type==='?'?'??':line.slice(2,4)
      files.push({path:line.slice(pos),from:type==='2'?records[++i]:undefined,xy,conflict:type==='u',
        staged:type!=='?' && xy[0]!=='.',unstaged:xy[1]!=='.',submodule:line[5]==='S' && type!=='?'})
    }
    const [ahead,behind] = (info.ab||'').split(' ').map(n=>Math.abs(Number(n))||0)
    return {branch:info.head==='(detached)'?'':info.head,oid:info.oid==='(initial)'?'':info.oid,
      upstream:info.upstream,ahead,behind:behind||0,files}
  }
  async function status(root) {
    const raw = await git(root,['status','--porcelain=v2','--branch','-z','--untracked-files=all','--ignore-submodules=none'])
    return {...parseStatus(raw),root,revision:hash(root+'\0'+raw)}
  }
  function addStats(files,raw,kind) {
    const parts = raw.split('\0')
    for (let i=0;i<parts.length && parts[i];i++) {
      const [,plus,minus,name] = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(parts[i])
      if (!name) i+=2
      const file = files.get(name||parts[i])
      if (file) file[kind] = {plus:Number(plus)||0,minus:Number(minus)||0,binary:plus==='-'}
    }
  }
  async function pushTarget(root,branch) {
    if (!branch) return null
    const ref = 'refs/heads/'+branch
    const upstream = await git(root,['for-each-ref','--format=%(refname)%00%(upstream:remotename)%00%(upstream:remoteref)',ref])
    const [,remote,dest] = lines(upstream).find(line=>line.startsWith(ref+'\0'))?.split('\0') || []
    const names = lines(await git(root,['remote']))
    const name = remote || (names.includes('origin')?'origin':names.length===1?names[0]:null)
    if (!name || !names.includes(name) || name.startsWith('-') || name==='.' || (remote && !dest?.startsWith('refs/heads/'))) return null
    return {remote:name,branch:remote?dest.slice(11):branch,publish:!remote}
  }
  async function overview(root) {
    const data = await status(root), files = new Map(data.files.map(f=>[f.path,f]))
    const diff = ['diff','--numstat','-z','--no-ext-diff','--no-textconv']
    const [index,work,target] = await Promise.all([
      data.files.some(f=>f.staged)?git(root,[...diff,'--cached']):'',
      data.files.some(f=>f.unstaged && f.xy!=='??')?git(root,diff):'',pushTarget(root,data.branch)
    ])
    addStats(files,index,'index'); addStats(files,work,'work')
    const stamps = []
    let budget = 8*1024*1024
    for (let i=0;i<data.files.length;i+=32) {
      await Promise.all(data.files.slice(i,i+32).map(async(file,j)=>{
        const full = path.join(root,file.path)
        const stat = await fs.promises.lstat(full).catch(()=>null)
        file.time = stat?.mtimeMs||0
        stamps[i+j] = [file.time,stat?.size]
        if (file.xy!=='??' || !stat?.isFile() || stat.size>Math.min(budget,1024*1024)) return
        budget -= stat.size
        const bytes = await fs.promises.readFile(full).catch(()=>null)
        if (!bytes) return
        const binary = bytes.subarray(0,8000).includes(0)
        let plus = 0
        if (!binary && bytes.length) {
          for (const byte of bytes) if (byte===10) plus++
          if (bytes.at(-1)!==10) plus++
        }
        file.work = {plus,minus:0,binary}
      }))
    }
    const staged = data.files.some(file=>file.staged) ? hash(await git(root,["ls-files","--stage","-z"])) : ""
    const destination = target ? hash(await git(root,["remote","get-url","--push","--all",target.remote])) : ""
    data.revision = hash(JSON.stringify([data.revision,stamps,target,staged,destination]))
    data.files.sort((a,b)=>b.time-a.time)
    return {...data,target}
  }
  async function branches(root) {
    const raw = await git(root,['for-each-ref','--sort=-committerdate','--format=%(refname)%00%(symref)','refs/heads','refs/remotes'])
    return lines(raw).map(line=>line.split('\0')).filter(([,sym])=>!sym).map(([ref])=>({
      name:ref.replace(/^refs\/(heads|remotes)\//,''),remote:ref.startsWith('refs/remotes/')
    }))
  }
  async function history(root,offset=0) {
    if (!Number.isSafeInteger(offset) || offset<0) throw new Problem('页码无效。')
    const {oid} = await status(root)
    const raw = await git(root,['log','--topo-order','--branches','--remotes','--tags',...(oid?[oid]:[]),
      '--decorate=short','--no-show-signature','--format=%H%x00%P%x00%an%x00%at%x00%s%x00%D','-z','--skip='+offset,'-101','--'])
    const fields = raw.split('\0'), items = []
    for (let i=0;i+5<fields.length;i+=6) {
      const [id,parents,author,time,subject,refs] = fields.slice(i,i+6)
      items.push({id,parents:parents.split(' ').filter(Boolean),author,time:Number(time)*1000,subject,refs})
    }
    return {items:items.slice(0,100),more:items.length>100}
  }
  async function detail(root,id) {
    if (typeof id!=='string' || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(id)) throw new Problem('提交编号无效。')
    return (await git(root,['show','--no-ext-diff','--no-textconv','--no-show-signature','--first-parent','--stat=100,70,100','--format=%B',id,'--'])).trim()
  }
  const titles = {switch:'切换分支',create:'创建并检出新分支',commit:'提交',commitPush:'提交并推送',push:'推送'}
  let pending
  async function write(input,root,confirmed) {
    const {action,name,includeAll,message,revision} = input, title = titles[action]
    const data = await overview(root), {branch,files,target,oid} = data
    if (revision!==data.revision) throw new Problem(changed)
    const switchBranch = action==='switch'||action==='create', commit = action==='commit'||action==='commitPush', push = action==='push'||action==='commitPush'
    const details = [root,'当前分支：'+(branch||'HEAD · '+oid.slice(0,8))]
    if (files.some(f=>f.conflict)) throw new Problem('请先解决合并冲突。')
    if (switchBranch) {
      if (!oid) throw new Problem('请先完成首次提交。')
      if (typeof name!=='string' || !name || name.startsWith('-') || name.includes('\0') || name.includes('@{') || name==='HEAD') throw new Problem('请输入有效的分支名。')
      await git(root,['check-ref-format','--branch',name])
      if (action==='switch' && !(await branches(root)).some(b=>!b.remote && b.name===name)) throw new Problem('本地分支不存在，请刷新。')
      details.push('目标分支：'+name)
      if (files.length) details.push('工作区有未提交的更改，Git 会尝试保留它们。')
    } else if (!branch) throw new Problem('当前 HEAD 已分离，请先创建或切换分支。')
    if (commit) {
      if (typeof message!=='string' || message.includes('\0') || message.length>10000 || typeof includeAll!=='boolean') throw new Problem('提交信息无效或过长。')
      const selected = files.filter(f=>f.staged||includeAll)
      if (!selected.length) throw new Problem('没有可提交的更改。')
      if (includeAll && files.some(f=>f.unstaged && f.submodule)) throw new Problem('请先在子模块内处理更改，或仅提交已暂存的文件。')
      details.push((includeAll?'包含未暂存和未跟踪文件':'仅已暂存更改')+' · '+selected.length+' 个文件',message.trim()||'请填写提交信息。')
      if (!message.trim()) throw new Problem('请填写提交信息。')
    }
    if (push) {
      if (!target || (!commit && !oid)) throw new Problem('请先创建提交并配置远程仓库。')
      details.push((target.publish?'推送并关联：':'推送至：')+target.remote+'/'+target.branch)
    }
    if (!confirmed) {
      const id = randomUUID()
      const targetOid = action==="switch" ? (await git(root,["rev-parse","--verify","refs/heads/"+name])).trim() : null
      pending = {id,root,input,targetOid,expires:Date.now()+120000}
      return {confirm:id,title,detail:details.join('\n')}
    }
    if (switchBranch && action==="switch" && (await git(root,["rev-parse","--verify","refs/heads/"+name])).trim()!==confirmed.targetOid) throw new Problem(changed)
    if (switchBranch) {
      await git(root,action==='create'?['switch','-c',name]:['switch','--no-guess','--',name])
      if ((await status(root)).branch!==name) throw new Problem("切换后分支核对失败，请刷新。")
      return {notice:'已切换到 '+name}
    }
    let tip = oid
    if (commit) {
      const paths = files.filter(f=>f.unstaged).map(f=>f.path)
      if (includeAll && paths.length) await git(root,['add','-A','--pathspec-from-file=-','--pathspec-file-nul'],paths.join('\0')+'\0')
      try { await git(root,['commit','-F','-'],message.trim()+'\n') }
      catch (error) { if (includeAll && paths.length) throw new Problem('已暂存更改，提交失败：'+error.message); throw error }
      tip = (await git(root,['rev-parse','HEAD'])).trim()
    }
    if (commit && (!tip || tip===oid || (await status(root)).branch!==branch)) throw new Problem("提交后状态核对失败，请刷新。")
    const notice = commit?'已提交 '+tip.slice(0,8):''
    if (push) {
      try {
        const current = await status(root)
        if (current.branch!==branch || current.oid!==tip) throw new Problem(changed)
        await git(root,['push',...(target.publish?['--set-upstream']:[]),'--',target.remote,'refs/heads/'+branch+':refs/heads/'+target.branch])
      } catch (error) {
        if (!commit) throw error
        return {notice:notice+'，推送失败：'+error.message,warning:true,committed:true}
      }
    }
    return {notice:notice+(push?(commit?'，':'')+'已推送至 '+target.remote+'/'+target.branch:''),committed:commit}
  }
  let writing = false
  return async input=>{
    try {
      let confirmed
      if (input.action==="confirm") {
        if (!pending || pending.id!==input.confirm || pending.expires<Date.now() || input.path!==pending.input.path ||
          input.sessionId!==pending.input.sessionId || input.projectId!==pending.input.projectId || input.cwd!==pending.input.cwd) throw new Problem(changed)
        confirmed = pending; pending = null; input = confirmed.input
      }
      const root = await repository(input)
      if (confirmed && confirmed.root!==root) throw new Problem(changed)
      switch (input.action) {
        case 'summary': {
          const {branch,oid,files} = await status(root)
          return {value:{branch,oid,count:files.length}}
        }
        case 'overview': return {value:await overview(root)}
        case "diff": {
          const flags = ["diff","--no-ext-diff","--no-textconv","--no-color"]
          const {oid} = await status(root)
          const diff = oid ? await git(root,[...flags,"HEAD","--"]) : (await git(root,[...flags,"--cached","--"]))+(await git(root,[...flags,"--"]))
          return {value:{text:diff.slice(0,524288),truncated:diff.length>524288}}
        }
        case "branches": return {value:await branches(root)}
        case 'history': return {value:await history(root,input.offset)}
        case 'detail': return {value:await detail(root,input.id)}
      }
      if (!Object.hasOwn(titles,input.action)) throw new Problem('不支持此 Git 操作。')
      if (writing) throw new Problem('Git 操作进行中，请稍候。')
      writing = true
      try { return {value:await write(input,root,confirmed)} } finally { writing = false }
    } catch (e) { return {error:e instanceof Problem?e.message:'无法读取项目，请确认本机仓库目录后重试。'} }
  }
}
