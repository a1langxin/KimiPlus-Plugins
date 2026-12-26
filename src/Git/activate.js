export function activate(ctx) {
  const fileCache = gitFileCache()
  let preparing, stopped = false
  async function prepare() {
    const name = 'git-local'
    const usable = async()=>{
      const credentials = await ctx.core.request('credentials.list',{})
      if (!Array.isArray(credentials?.items)) throw Error()
      return credentials.items.find(item=>item.name===name)?.usable
    }
    if (await usable() || stopped) return
    const value = Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
    await ctx.core.request('credentials.save',{name,value})
    if (!await usable()) throw Error()
  }
  function credential() {
    return preparing ??= prepare().catch(()=>{throw Error('无法保存本机连接设置，请在 KimiCode+ 中检查 Git 插件权限。')}).finally(()=>{preparing=null})
  }
  const handle = ctx.ui.mount('composer-toolbar',slot=>{
    const alignOff = placeToolbarSlot(slot)
    slot.style.cssText = 'display:inline-flex;align-self:center;align-items:center;min-width:26px;max-width:142px;flex:0 1 auto'
    let current, cleanup, disposed = false
    const session = () => ctx.activeSessionId() || ''
    function clear() {
      current = null
      cleanup?.(); cleanup = null
      slot.replaceChildren()
    }
    async function mount() {
      if (disposed) return
      clear()
      const scope = current = {sid:session(),prefs:{enabled:true,hover:true,count:true,interval:30},credential,fileCache}
      scope.sessionActive = ()=>scope===current && scope.sid===session()
      const host = slot.ownerDocument.createElement('span')
      host.dataset.ekdpOwned = ''
      host.lang = 'zh-CN'
      slot.append(host)
      try { Object.assign(scope.prefs,await ctx.storage.get('preferences')) }
      catch {scope.error='无法读取插件设置，请检查存储权限。'}
      if (scope.sessionActive()) {
        if (!scope.prefs.enabled) fileCache.stop()
        cleanup = createChatGit(host,ctx,scope)
      }
    }
    const poll = setInterval(()=>{if (current?.sid!==session()) void mount()},750)
    window.addEventListener('kimipp-git-settings',mount)
    void mount()
    return ()=>{
      disposed = true; clearInterval(poll)
      window.removeEventListener('kimipp-git-settings',mount)
      clear(); alignOff()
    }
  })
  ctx.onDispose(()=>{stopped=true;handle.dispose();fileCache.stop()})
}
