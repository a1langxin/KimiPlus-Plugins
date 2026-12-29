const fs = require('node:fs'), path = require('node:path')
const {matchProject,registeredProject} = require('./projects.cjs')
const {Problem} = require('./git-commands.cjs')

const changed = '项目关联目录已变化，请刷新后重新选择。'
const unavailable = '无法核实本机项目，请刷新项目后重试。'
const invalidPath = '文件路径无效、已变化或超出项目目录，请刷新文件页后重试。'
const batchLimit = 60*1024
const local = value=>typeof value==='string' && /^[a-z]:[\\/]/i.test(value) && !value.includes('\0')
const key = value=>path.resolve(value).toLowerCase()
const same = (a,b)=>local(a) && local(b) && key(a)===key(b)
const inside = (relative)=>relative!=='' && relative!=='..' && !relative.startsWith('..'+path.sep) && !path.isAbsolute(relative)
const metadata = value=>value.split(path.sep).some(part=>part.toLowerCase()==='.git')
const absent = error=>error.code==='ENOENT' || error.code==='ENOTDIR'
const isWorkspaceRequest = input=>Object.hasOwn(input,'workspaceId') || input.sessionId===''

function projectFor(input,home,directory) {
  if (!isWorkspaceRequest(input)) {
    if (!local(input.cwd)) return
    try { return matchProject(input.sessionId,input.cwd,home) } catch { return }
  }
  try {
    if (local(input.cwd)) {
      const project = registeredProject(input.workspaceId,input.cwd,home)
      if (project && (input.projectId===undefined || input.projectId===project.id)) {
        directory(project.dirs[0])
        return project
      }
    }
  } catch {}
  throw new Problem(unavailable)
}

function filesystem(git,signal) {
  const entries = new Map(), markers = new Map(), ancestors = new Map(), verified = new Map()
  function entry(value) {
    if (!local(value)) throw new Problem('目录不在本机磁盘上。')
    const full = path.resolve(value), id = key(full)
    if (!entries.has(id)) {
      if (metadata(full)) throw new Problem('Git 元数据目录不在可访问范围。')
      const parent = path.dirname(full)
      if (parent!==full) directory(parent)
      const stat = fs.lstatSync(full)
      if (stat.isSymbolicLink()) throw new Problem('目录链接和联接点不在可访问范围。')
      const real = fs.realpathSync.native(full)
      if (!same(real,full)) throw new Problem('路径别名不在可访问范围。')
      entries.set(id,{stat,real})
    }
    return entries.get(id)
  }
  function directory(dir) {
    const {stat,real} = entry(dir)
    if (!stat.isDirectory()) throw new Problem('项目路径不是目录。')
    return real
  }
  function marker(dir) {
    const id = key(dir)
    if (!markers.has(id)) {
      let stat
      try { stat = fs.lstatSync(path.join(dir,'.git')) }
      catch (error) { if (!absent(error)) throw error }
      if (stat && !(stat.isFile() || stat.isDirectory())) throw new Problem('Git 元数据入口无效。')
      markers.set(id,!!stat)
    }
    return markers.get(id)
  }
  function nearest(dir) {
    const walked = []
    let repo
    for (let current=dir; ; current=path.dirname(current)) {
      const id = key(current)
      if (ancestors.has(id)) { repo=ancestors.get(id); break }
      walked.push(id)
      if (marker(current)) { repo=current; break }
      if (path.dirname(current)===current) break
    }
    for (const id of walked) ancestors.set(id,repo)
    return repo
  }
  function verify(root) {
    const id = key(root)
    if (!verified.has(id)) verified.set(id,(async()=>{
      if (!marker(root)) throw new Problem('找不到 Git 工作树。')
      const top = (await git(root,['rev-parse','--show-toplevel'],undefined,{timeout:5000,signal})).replace(/\r?\n$/,'')
      if (!same(root,top)) throw new Problem('路径不是 Git 工作树根目录。')
      return root
    })())
    return verified.get(id)
  }
  return {entry,directory,marker,nearest,verify}
}

function createScope({git,home,locate,legacy}) {
  async function repositories(input,signal) {
    const {directory,marker,nearest,verify} = filesystem(git,signal)
    const project = projectFor(input,home,directory)
    if (!project) return legacy({cwd:input.cwd},locate,home)
    const dirs = project.dirs.filter(dir=>typeof dir==='string')
    const roots = [], starts = new Map(), candidatesByPath = new Map(), warnings = new Set()
    let examined = 0, truncated = false
    function warn(dir,error) {
      signal?.throwIfAborted()
      if (warnings.size>=24) { truncated = true; return }
      warnings.add(`${dir}：${error instanceof Problem?error.message:'无法读取目录，请检查后刷新。'}`)
    }
    if (dirs.length!==project.dirs.length) warnings.add('部分项目目录配置无效，请检查项目设置。')
    function add(root) {
      const id = key(root)
      if (candidatesByPath.has(id)) return
      if (candidatesByPath.size>=128) { truncated = true; return }
      candidatesByPath.set(id,root)
    }
    for (const dir of dirs) {
      try {
        const start = directory(dir), id = key(start)
        if (starts.has(id)) continue
        if (starts.size>=128) { truncated = true; break }
        starts.set(id,start)
        const root = nearest(start)
        if (root) add(root)
      } catch (error) { warn(dir,error) }
    }
    for (const start of starts.values()) {
      if (examined>=8192 || candidatesByPath.size>=128) { truncated = true; break }
      try {
        const candidates = []
        let count = 0
        for await (const item of await fs.promises.opendir(start)) {
          signal?.throwIfAborted()
          if (count>=2048 || examined>=8192) { truncated = true; break }
          count++; examined++
          if (item.isDirectory() && item.name.toLowerCase()!=='.git') candidates.push(item.name)
        }
        for (const name of candidates.sort()) {
          const candidate = path.join(start,name)
          if (candidatesByPath.has(key(candidate))) continue
          try { if (marker(directory(candidate))) add(candidate) }
          catch (error) { warn(candidate,error) }
          if (candidatesByPath.size>=128) { truncated = true; break }
        }
      } catch (error) { warn(start,error) }
    }
    const paths = [...candidatesByPath.values()]
    for (let i=0;i<paths.length;i+=3) {
      signal?.throwIfAborted()
      const results = await Promise.allSettled(paths.slice(i,i+3).map(verify))
      results.forEach((result,j)=>{
        if (result.status==='fulfilled') roots.push(result.value)
        else warn(paths[i+j],result.reason)
      })
    }
    if (truncated) warnings.add('部分目录或仓库超出扫描上限，请将需要的仓库直接添加到项目。')
    return {projectId:project.id,roots,dirs,...(warnings.size?{warnings:[...warnings]}:{})}
  }

  async function repository(input) {
    const {directory,nearest,verify} = filesystem(git)
    const project = projectFor(input,home,directory)
    if (!project) {
      const fallback = legacy({cwd:input.cwd},locate,home)
      if (input.projectId!==fallback.projectId || !fallback.roots.includes(input.path)) throw new Problem(changed)
      return verify(fallback.roots[0])
    }
    if (input.projectId!==project.id || !local(input.path)) throw new Problem(changed)
    for (const dir of project.dirs) {
      if (!local(dir)) continue
      const relative = path.relative(dir,input.path)
      const child = inside(relative) && !relative.includes(path.sep) && relative.toLowerCase()!=='.git'
      if (!child && relative!=='' && !inside(path.relative(input.path,dir))) continue
      let root, start
      try {
        start = directory(dir)
        root = child?directory(path.join(start,relative)):nearest(start)
      } catch { continue }
      if (same(root,input.path)) return verify(root)
    }
    throw new Problem(changed)
  }

  async function ignored(input,signal) {
    const {paths,root} = input
    if (!Array.isArray(paths) || paths.length>128 || Buffer.byteLength(JSON.stringify(input))>=batchLimit) throw new Problem('忽略判定请求最多包含 128 条路径，且必须小于 60 KB。')
    const {entry,directory,nearest,verify} = filesystem(git,signal)
    const project = projectFor(input,home,directory)
    if (!project || input.projectId!==project.id) throw new Problem(unavailable)
    const configured = project.dirs.find(dir=>same(dir,root))
    if (!configured || metadata(path.resolve(configured))) throw new Problem(invalidPath)
    signal?.throwIfAborted()
    const base = directory(configured), batches = new Map(), skipped = new Set()
    const partial = input.partial===true
    for (const item of new Set(paths)) {
      if (typeof item!=='string' || !item) throw new Problem(invalidPath)
      const folder = item.endsWith('/'), segments = (folder?item.slice(0,-1):item).split('/')
      for (const segment of segments) {
        if (!segment || /[\\:\x00-\x1f<>"|?*]|[. ]$|^\.git$|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(segment)) throw new Problem(invalidPath)
      }
      let full = base, stat, repo
      try {
        for (const segment of segments) ({real:full,stat} = entry(path.join(full,segment)))
        if (folder?!stat.isDirectory():!stat.isFile()) throw new Problem(invalidPath)
        repo = nearest(folder?full:path.dirname(full))
      } catch {
        if (!partial) throw new Problem(invalidPath)
        skipped.add(item); continue
      }
      if (!repo) continue
      if (!batches.has(repo)) batches.set(repo,new Map())
      const relative = path.relative(repo,full).split(path.sep).join('/')
      const name = relative?relative+(folder?'/':''):''
      const batch = batches.get(repo)
      if (!batch.has(name)) batch.set(name,[])
      batch.get(name).push(item)
    }
    const matches = new Set()
    for (const [repo,batch] of batches) {
      try {
        await verify(repo)
        batch.delete('')
        if (!batch.size) continue
        const output = await git(repo,['check-ignore','-z','--stdin'],[...batch.keys()].join('\0')+'\0',{emptyExit:1,signal})
        for (const name of output.split('\0')) for (const item of batch.get(name)||[]) matches.add(item)
      } catch (e) {
        signal?.throwIfAborted()
        if (!partial) throw e
        for (const items of batch.values()) for (const item of items) skipped.add(item)
      }
    }
    const hits = [...new Set(paths)].filter(item=>matches.has(item))
    return partial?{hits,skipped:[...skipped]}:hits
  }

  return {repositories,repository,ignored}
}

module.exports = {createScope,batchLimit,isWorkspaceRequest}
