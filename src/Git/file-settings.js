function fileSettings(ctx,scope,client,{el,button,active}) {
  let state, paint = ()=>{}
  const valid = item=>state===item && active()
  const options = value=>({show:value?.show!==false,caches:value?.caches===true})
  async function enable(item,validate=false) {
    const adapter = await attachGitFiles(scope.sid,item.project,client,scope.fileCache,()=>valid(item),message=>{
      if (valid(item)) {item.message = message; paint()}
    },validate)
    if (!valid(item)) {adapter.stop(); return}
    item.adapter = adapter
    adapter.search(item.prefs.caches)
  }
  async function resolve(project) {
    const signature = project && JSON.stringify([project.projectId,project.cwd,project.dirs,project.discover])
    if (signature && state?.signature===signature && !state.error) return
    state?.adapter?.stop()
    state = null
    if (!project) return
    const item = state = {project,signature,prefs:options(),busy:true,key:'files-'+project.projectId}
    if (!project.discover) item.reason = '请双击「更新公共核心.vbs」加载 1.11 或更高版本。'
    else if (!project.projectId || !project.dirs?.length) item.reason = '无法核实本机项目，请重新打开项目。'
    try {
      if (item.reason) return
      item.prefs = options(await ctx.storage.get(item.key))
      if (!valid(item)) return
      if (item.prefs.show) await enable(item)
      else scope.fileCache.forget(item.project.projectId)
    } catch (e) {
      item.error = e.message || '无法读取项目设置。'
      item.prefs.show = false
    } finally {item.busy = false; if (valid(item)) paint()}
  }
  async function toggle(name,checked) {
    const item = state
    if (!item || item.busy || !valid(item)) return
    const before = item.prefs, next = {...before,[name]:checked}
    item.busy = true; item.error = ''; item.message = ''; item.prefs = next; paint()
    try {
      if (next.show && !item.adapter) await enable(item,true)
      if (!valid(item)) return
      await ctx.storage.set(item.key,next)
      const saved = await ctx.storage.get(item.key)
      if (saved?.show!==next.show || saved?.caches!==next.caches) throw Error('项目设置保存失败，请重试。')
      if (!valid(item)) return
      if (next.show) item.adapter.search(next.caches)
      else {item.adapter?.stop(); item.adapter = null; scope.fileCache.forget(item.project.projectId)}
    } catch (e) {
      item.prefs = before
      if (!before.show) {item.adapter?.stop(); item.adapter = null; scope.fileCache.forget(item.project.projectId)}
      item.error = e.message || '无法更新文件显示。'
    } finally {item.busy = false; if (valid(item)) paint()}
  }
  function mount(row) {
    const group = el(row.parentNode,'div',null,'file-settings')
    group.id = 'git-file-settings'; group.hidden = true
    const gear = button(row,'项目文件设置','gear',()=>{
      group.hidden = !group.hidden
      gear.setAttribute('aria-expanded',String(!group.hidden))
      paint()
    },'icon')
    gear.title = '项目文件设置'; gear.setAttribute('aria-controls',group.id); gear.setAttribute('aria-expanded','false')
    function option(name,text) {
      const label = el(group,'label',null,'row')
      el(label,'span',text,'grow')
      const input = el(label,'input')
      input.type = 'checkbox'; input.name = name; input.setAttribute('switch',''); input.setAttribute('role','switch')
      input.onchange = ()=>toggle(name,input.checked)
      return input
    }
    const show = option('show','显示 Git 忽略项'), caches = option('caches','搜索依赖与构建缓存')
    const note = el(group,'small'); note.setAttribute('role','status')
    paint = ()=>{
      if (!group.isConnected) return
      show.checked = !!state?.prefs.show
      caches.checked = !!state?.prefs.caches
      show.disabled = !state || !!state.reason || state.busy
      caches.disabled = show.disabled || !show.checked
      note.textContent = !state?'请先连接公共增强核心并打开本机项目。':state.reason || state.error || state.message || (state.busy?'正在更新…':'仅影响本项目的「文件」页。')
      note.className = state?.error?'error':''
    }
    paint()
  }
  return {resolve,mount}
}
