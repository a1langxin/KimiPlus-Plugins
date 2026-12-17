function createGitClient(ctx,scope,opts,{active,version,resume,changed}) {
  const sessionId = scope.sid
  let project, connection, retryTimer, retryDelay = 1500
  const target = path=>({sessionId,cwd:project.cwd,projectId:project.projectId,path})
  function check(id) {
    if (!active(id)) throw Error('会话已切换。')
  }
  function localOnly(session) {
    if (location.pathname.startsWith('/devices/') || session?.hostId || session?.host_id || session?.remoteHostId) throw Error('仅支持本机项目。')
  }
  function offline(reason) {
    connection = null
    const message = reason || '正在等待公共增强核心。若尚未启用，请双击「公共增强核心」文件夹中的「启用公共核心.vbs」。'
    return Object.assign(Error(message),{offline:true})
  }
  function retry() {
    if (!active() || retryTimer) return
    retryTimer = setTimeout(()=>{retryTimer = null; resume()},retryDelay)
    retryDelay = Math.min(retryDelay*2,30000)
  }
  opts.signal.addEventListener('abort',()=>clearTimeout(retryTimer),{once:true})
  async function send(action,values={}) {
    check()
    let body = {action,...values}
    for (let i=0;i<480;i++) {
      let response
      try {
        response = await ctx.net.fetch('http://127.0.0.1:48177/v1/git',{
          method:'POST',headers:{'Content-Type':'application/json'},credential:'git-local',body:JSON.stringify(body)
        },opts)
      } catch { check(); throw offline() }
      check()
      let result
      try { result = JSON.parse(response.body) } catch { throw Error('公共增强核心响应异常，请检查版本。') }
      if (response.status===401) throw offline(result.error)
      if (response.status!==200 || result.error) throw Error(result.error || '本机 Git 请求失败。')
      if (!result.job) return result.value
      await new Promise(resolve=>{
        const finish = ()=>{clearTimeout(timer); opts.signal.removeEventListener('abort',finish); resolve()}
        const timer = setTimeout(finish,350)
        opts.signal.addEventListener('abort',finish,{once:true})
      })
      check()
      body = {action:'result',job:result.job}
    }
    throw Error('操作等待超时，请先刷新状态再决定是否重试。')
  }
  async function connect() {
    await scope.credential()
    const coreVersion = await send('initialize')
    if (!coreVersion?.startsWith('1.') || coreVersion==='1.0.0') throw Error('请依次双击「停用公共核心.vbs」和「启用公共核心.vbs」以加载新版核心。')
  }
  async function rpc(action,values) {
    check()
    localOnly()
    connection ??= connect().catch(error=>{connection=null; throw error})
    await connection
    const value = await send(action,values)
    clearTimeout(retryTimer); retryTimer=null; retryDelay=1500
    return value
  }
  async function refreshProject() {
    const id = version()
    localOnly()
    if (!sessionId) throw Error('请先打开本机项目中的会话。')
    const view = await ctx.core.request('sessions.view',{id:sessionId},opts)
    check()
    const session = view?.session ?? view
    localOnly(session)
    if (!session?.cwd) throw Error('当前会话没有工作目录，请打开本机项目后重试。')
    const cwd = session.cwd
    const {projectId,roots} = await rpc('repositories',{sessionId,cwd})
    const key = projectId && 'repo-'+projectId
    const saved = key && roots.length>1 ? await ctx.storage.get(key).catch(()=>null) : null
    check(id)
    const selected = roots.includes(saved)?saved:roots[0]
    if (selected!==project?.selected) changed()
    project = {cwd,projectId,roots,key,selected}
  }
  async function select(path) {
    const next = await rpc('overview',target(path))
    check()
    if (next.root!==path) throw Error('仓库目录已变化，请刷新。')
    await ctx.storage.set(project.key,path)
    if (await ctx.storage.get(project.key)!==path) throw Error('未能记住项目仓库，请重试。')
    check()
    project.selected = path
    changed()
    return next
  }
  async function request(action,values={}) {
    check()
    if (scope.error) throw Error(scope.error)
    if (!project?.selected || action==='overview' || action==='summary') await refreshProject()
    return rpc(action,{...values,...target(project.selected)})
  }
  return {request,select,retry,summary:path=>rpc('summary',target(path)),get project(){return project}}
}

