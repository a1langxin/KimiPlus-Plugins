function createGitClient(ctx,scope,opts,{active,version,resume,changed,resolved}) {
  const {sid:sessionId,workspace} = scope
  const readOnly = !sessionId
  let project, connection, retryTimer, retryDelay = 1500, discover = false, pending
  const address = 'http://127.0.0.1:48177/v1/git'
  const post = (body,options)=>ctx.net.fetch(address,{
    method:'POST',headers:{'Content-Type':'application/json'},credential:'git-local',body:JSON.stringify(body)
  },options)
  const viewer = crypto.getRandomValues(new Uint32Array(4)).join('-')
  let order = 0
  const target = path=>({sessionId,cwd:project.cwd,projectId:project.projectId,path,...(discover?{viewer,order:++order}:{})})
  function check(id) {
    if (!active(id)) throw Error('会话已切换。')
  }
  function localOnly(session) {
    if (location.pathname.startsWith('/devices/') || session?.hostId || session?.host_id || session?.remoteHostId) throw Error('仅支持本机项目。')
  }
  function offline(reason) {
    connection = null
    const message = reason || '正在等待公共增强核心。请双击「公共增强核心」文件夹中的「更新公共核心.vbs」。'
    return Object.assign(Error(message),{offline:true})
  }
  function retry() {
    if (!active() || retryTimer) return
    retryTimer = setTimeout(()=>{retryTimer = null; resume()},retryDelay)
    retryDelay = Math.min(retryDelay*2,30000)
  }
  opts.signal.addEventListener('abort',()=>clearTimeout(retryTimer),{once:true})
  async function send(action,values={},signal=opts.signal) {
    check()
    let body = {action,...values}
    for (let i=0;i<480;i++) {
      signal.throwIfAborted()
      let response
      try {
        response = await post(body,{signal})
      } catch { signal.throwIfAborted(); check(); throw Object.assign(offline(),{unreachable:true}) }
      signal.throwIfAborted()
      check()
      let result
      try { result = JSON.parse(response.body) } catch { throw Error('公共增强核心响应异常，请检查版本。') }
      if (response.status===401) throw offline(result.error)
      if (response.status!==200 || result.error) throw Error(result.error || '本机 Git 请求失败。')
      if (!result.job) return result.value
      await new Promise(resolve=>{
        const finish = ()=>{clearTimeout(timer); signal.removeEventListener('abort',finish); resolve()}
        const timer = setTimeout(finish,350)
        signal.addEventListener('abort',finish,{once:true})
      })
      check()
      body = {action:'result',job:result.job}
    }
    throw Error('操作等待超时，请先刷新状态再决定是否重试。')
  }
  async function connect() {
    await scope.credential()
    const coreVersion = await send('initialize')
    const minor = Number(coreVersion?.match(/^1\.(\d+)\./)?.[1])
    if (readOnly && !(minor>=13)) throw Error('无会话 Git 需要公共增强核心 1.13.0 或更新版，请双击「更新公共核心.vbs」。')
    if (!coreVersion?.startsWith('1.') || coreVersion==='1.0.0') throw Error('请双击「更新公共核心.vbs」以加载新版核心。')
    discover = minor>=11
  }
  async function rpc(action,values,signal=opts.signal) {
    check()
    localOnly()
    if (readOnly) {
      if (!workspace) throw Error('请先打开并信任当前本机项目。')
      if (action==='summary') action = 'overview'
      if (!['repositories','overview','ignored'].includes(action)) throw Error('无会话时仅可查看 Git，操作前请打开本机项目会话。')
      values = {...values,workspaceId:workspace.wid}
    }
    connection ??= connect().catch(error=>{connection=null; throw error})
    await connection
    check()
    const request = signal===opts.signal?signal:AbortSignal.any([opts.signal,signal])
    const value = await send(action,discover?{...values,discover:true}:values,request)
    clearTimeout(retryTimer); retryTimer=null; retryDelay=1500
    return value
  }
  async function refreshProject(id,rediscover,onVerified) {
    localOnly()
    let cwd = workspace?.cwd
    if (!readOnly) {
      const view = await ctx.core.request('sessions.view',{id:sessionId},opts)
      check(id)
      const session = view?.session ?? view
      localOnly(session)
      if (!session?.cwd) throw Error('当前会话没有工作目录，请打开本机项目后重试。')
      cwd = session.cwd
    }
    if (project && project.cwd!==cwd) {
      changed(); project = null; resolved(null)
    }
    if (project?.selected && discover) {
      onVerified()
      if (!rediscover && performance.now()-project.scanned<30000) return
    }
    if (project && !discover) connection = null
    const {projectId,roots,dirs,warnings=[]} = await rpc('repositories',{sessionId,cwd})
    check(id)
    const key = projectId && 'repo-'+projectId
    let saved
    if (key && roots.length>1) {
      try {saved = await ctx.storage.get(key)} catch {warnings.push('读取上次选择失败，请核对当前仓库。')}
    }
    check(id)
    const selected = roots.includes(saved)?saved:roots[0]
    if (selected!==project?.selected || projectId!==project?.projectId || cwd!==project?.cwd) changed()
    project = {cwd,projectId,roots,key,selected,dirs,warnings,discover,scanned:performance.now()}
    resolved(project)
  }
  async function select(path) {
    const id = version()
    discard()
    const next = await rpc('overview',target(path))
    check(id)
    if (next.root!==path) throw Error('仓库目录已变化，请刷新。')
    await ctx.storage.set(project.key,path)
    if (await ctx.storage.get(project.key)!==path) throw Error('未能记住项目仓库，请重试。')
    check(id)
    project.selected = path
    changed()
    return next
  }
  function discard() {
    if (!pending) return
    const body = pending
    pending = null
    post(body,{}).then(response=>{
      const result = JSON.parse(response.body)
      if (response.status!==200 || result.error) throw Error(result.error || response.status)
    }).catch(e=>console.warn('[Git] 取消确认请求失败',e.message))
  }
  async function prepare(rediscover,onVerified) {
    const id = version()
    check(id)
    if (scope.error) throw Error(scope.error)
    try { await refreshProject(id,rediscover,onVerified) }
    catch (e) {
      if (active(id) && !e.unreachable) {project = null; resolved(null)}
      throw e
    }
    check(id)
    if (!project.selected) throw Error('当前项目及其下一级目录中没有可用的 Git 仓库。')
  }
  async function request(action,values={}) {
    const id = version()
    check(id)
    if (!project?.selected) throw Error('请先刷新仓库。')
    const where = target(project.selected)
    if (action==='confirm') pending = null
    const preparing = discover && ['commit','push','commitPush','switch','create'].includes(action)
    if (preparing) pending = {action:'discard',...where,discover:true}
    try {
      const result = await rpc(action,{...values,...where})
      if (preparing && result?.confirm) {
        pending = {action:'discard',...where,discover:true,confirm:result.confirm}
        if (!active(id)) discard()
      }
      return result
    } catch (e) {
      if (preparing) discard()
      throw e
    }
  }
  async function ignored(root,paths,signal) {
    const {cwd,projectId} = project
    const hits = new Set(), skipped = new Set(), encoder = new TextEncoder()
    let batch = [], size = 0
    async function flush() {
      signal.throwIfAborted()
      const result = await rpc('ignored',{sessionId,cwd,projectId,root,paths:batch,partial:true},signal)
      signal.throwIfAborted()
      for (const path of result.hits) hits.add(path)
      for (const path of result.skipped) skipped.add(path)
      batch = []; size = 0
    }
    for (const path of paths) {
      const bytes = encoder.encode(JSON.stringify(path)).length+1
      if (batch.length && (batch.length>=128 || size+bytes>52000)) await flush()
      batch.push(path); size+=bytes
    }
    if (batch.length || !paths.length) await flush()
    return {hits,skipped}
  }
  return {prepare,request,select,retry,discard,ignored,summary:path=>rpc('summary',target(path)),get project(){return project}}
}

