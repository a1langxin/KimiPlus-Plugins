function isMask(skill) {
  return skill.source==='user' && skill.description==='Kimi++ · 已停用' && /[\\/]\.kimipp-off-[a-f0-9]{64}[\\/]SKILL\.md$/i.test(skill.path)
}
function watchCatalog(signal) {
  let current,unsubscribe,filtering=false
  function attach() {
    const {models}=desktop()
    if (current===models && unsubscribe) return
    unsubscribe?.();unsubscribe=null;current=models
    if (!models?.$subscribe || !models.setSkillsForSession || !models.setSkillsForWorkspace) return
    let workspaceCache,sessionCache
    const checked=new WeakSet()
    function filter() {
      if (filtering || signal.aborted || (workspaceCache===models.skillsByWorkspace && sessionCache===models.skillsBySession)) return
      filtering=true
      try {
        for (const [source,set] of [[models.skillsByWorkspace,models.setSkillsForWorkspace],[models.skillsBySession,models.setSkillsForSession]]) {
          for (const [id,items] of Object.entries(source||{})) {
            if (!Array.isArray(items) || checked.has(items)) continue
            if (items.some(isMask)) set(id,items.filter(x=>!isMask(x)))
            else checked.add(items)
          }
        }
        workspaceCache=models.skillsByWorkspace;sessionCache=models.skillsBySession
      } finally { filtering=false }
    }
    unsubscribe=models.$subscribe(filter,{detached:true,flush:'sync'})
    filter()
  }
  attach()
  const timer=setInterval(attach,1500)
  signal.addEventListener('abort',()=>{clearInterval(timer);unsubscribe?.()},{once:true})
  return ()=>{attach();return !!unsubscribe}
}
async function projectSkills(refresh,warnings) {
  const {models,work,wid,sid,trusted,scope}=desktop()
  if (!work || !models) {
    warnings.push('未识别到桌面端技能列表，请刷新或更新技能管理。')
    return []
  }
  if (!trusted) {
    warnings.push('打开已信任的本机项目后，点刷新查看内置和项目技能。')
    return []
  }
  let live
  if (models.loadSkillsForWorkspace) {
    try {
      if (refresh) {
        for (const id of Object.keys(models.skillsByWorkspace||{})) {
          if (id===wid || trustedWorkspace(work,id)) models.invalidateSkillsForWorkspace?.(id)
        }
      }
      if (await models.loadSkillsForWorkspace(wid)!==false) live=models.skillsByWorkspace?.[wid]
      if (!Array.isArray(live)) throw Error()
    } catch { warnings.push('项目技能刷新失败。') }
  }
  if (scope!==desktop().scope) return []
  if (sid && (refresh || !live) && models.loadSkillsForSession) {
    try {
      if (await models.loadSkillsForSession(sid)===false) throw Error()
    } catch { warnings.push('当前会话的 / 技能列表刷新失败。') }
  }
  if (Array.isArray(live)) return live
  const session=sid && models.skillsBySession?.[sid]
  if (Array.isArray(session)) {
    warnings.push('正在显示当前会话的技能列表。')
    return session
  }
  const cached=models.skillsByWorkspace?.[wid]
  if (Array.isArray(cached)) {
    warnings.push('正在显示项目已加载的技能。')
    return cached
  }
  warnings.push('无法同步内置和项目技能，请刷新或更新技能管理。')
  return []
}
async function catalog(refresh=false) {
  const warnings=[], rows=[]
  const live=await projectSkills(refresh,warnings)
  const known=new Set()
  try {
    const {api}=await desktopClient(), plugins=await api.listPlugins()
    await Promise.all(plugins.filter(p=>p.skillCount!==0).map(async p=>{
      try {
        const {skills}=await api.getPluginInfo(p.id,'zh-CN')
        for (const skill of skills) {
          const name=skill.name.startsWith(p.id+':')?skill.name:p.id+':'+skill.name
          const loaded=live.find(x=>x.name===name)
          known.add(name)
          rows.push({kind:'插件',name,description:skill.description||loaded?.description,alias:skill.displayName,path:loaded?.path,
            group:'插件 · '+(p.displayName||p.id),plugin:p,enabled:p.enabled,
            canManage:typeof api.setPluginEnabled==='function' && typeof p.enabled==='boolean'})
        }
      } catch { warnings.push('无法读取插件 '+p.id) }
    }))
  } catch {
    warnings.push(live.length ? '插件管理接口不可用，暂时只列出已加载的插件技能。请刷新或更新技能管理。' : '插件管理接口不可用，请刷新或更新技能管理。')
  }
  for (const skill of live) {
    if (skill.source==='user' || known.has(skill.name)) continue
    const kind=skill.source==='builtin'?'Kimi 内置':skill.source==='project'?'当前项目':skill.name.includes(':')?'插件':'其他来源'
    rows.push({...skill,kind,group:kind==='插件'?'插件 · '+skill.name.split(':')[0]:kind,enabled:true})
  }
  return {rows,warnings,live}
}
