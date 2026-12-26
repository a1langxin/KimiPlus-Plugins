const fileCacheLimits = {roots:4,layers:32,items:128,age:60000,recent:6,warm:6,concurrent:3}

function gitFileCache() {
  const roots = new Map(), waiting = new Set()
  let work, unsubscribe, running = 0, background = 0
  function discard(key,scope) {
    roots.delete(key)
    scope.items.clear(); scope.recent.clear(); scope.heavy.clear()
  }
  function forget(projectId) {
    for (const [key,scope] of roots) if (scope.projectId===projectId) discard(key,scope)
  }
  function stop() {
    unsubscribe?.(); unsubscribe = work = null
    for (const [key,scope] of roots) discard(key,scope)
  }
  function scope(target,projectId) {
    if (target.work!==work) {
      stop(); work = target.work
      unsubscribe = work.$subscribe?.(()=>{
        for (const [key,item] of roots) {
          const workspace = work.workspaceById?.get?.(item.wid) ?? work.workspaces?.find?.(w=>w.id===item.wid)
          if (work.trustByWorkspaceId[item.wid]!==true || isRemote(workspace) || (work.activeWorkspaceId===item.wid && work.isLocalWorkspace===false)) discard(key,item)
        }
      },{detached:true,flush:'sync'})
    }
    const {wid,root} = target, key = JSON.stringify([wid,projectId,root])
    const current = roots.get(key) ?? {wid,projectId,items:new Map(),recent:new Set(),heavy:new Set()}
    touch(roots,key,current,fileCacheLimits.roots)
    return current
  }
  function pump() {
    for (const job of waiting) if (job.signal.aborted) {waiting.delete(job); job.resolve()}
    while (running<fileCacheLimits.concurrent) {
      let job, rank = Infinity
      for (const candidate of waiting) {
        const priority = candidate.priority()
        if (priority<rank && (priority<2 || background<fileCacheLimits.concurrent-1)) {job = candidate; rank = priority}
      }
      if (!job) return
      waiting.delete(job); running++; if (rank>=2) background++
      void job.run().then(job.resolve,job.reject).finally(()=>{
        running--; if (rank>=2) background--; pump()
      })
    }
  }
  function enqueue(signal,priority,run) {
    return new Promise((resolve,reject)=>{
      waiting.add({signal,priority,run,resolve,reject}); pump()
    })
  }
  return {scope,forget,stop,enqueue,pump}
}

function touch(collection,key,value,limit) {
  collection.delete(key)
  if (collection instanceof Map) collection.set(key,value)
  else collection.add(key)
  if (collection.size>limit) collection.delete(collection.keys().next().value)
}

function warmFolder(path) {
  return !insideBuildCache(path+'/_')
}
