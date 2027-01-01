const SETTINGS_EVENT = 'kimipp-git-settings'

export async function renderSettings(ctx, element, signal) {
  if (signal?.aborted) return
  const host = element.ownerDocument.createElement('section')
  host.dataset.ekdpOwned = ''
  element.append(host)
  const root = host.attachShadow({mode:'open'})
  root.innerHTML = `<style>
    :host{display:block;font:14px/1.6 var(--font-ui,system-ui,sans-serif);color:inherit}
    label{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px 2px;border-bottom:1px solid color-mix(in srgb,currentColor 12%,transparent)}
    select,button{font:inherit;color:inherit;background:transparent;border:1px solid color-mix(in srgb,currentColor 20%,transparent);border-radius:7px;padding:5px 8px;cursor:pointer}input{width:18px;height:18px}small,output{display:block;color:var(--color-text-secondary,inherit);margin:8px 0}button{margin:8px 8px 0 0}
    :focus-visible{outline:2px solid CanvasText;outline-offset:2px}
  </style><strong>聊天框 Git</strong>
  <label>显示 Git 分支按钮<input type="checkbox" role="switch" name="enabled"></label>
  <label>悬停预览<input type="checkbox" role="switch" name="hover"></label>
  <label>显示未提交文件数<input type="checkbox" role="switch" name="count"></label>
  <label>自动刷新<select name="interval"><option value="0">关闭</option><option value="15">15 秒</option><option value="30">30 秒</option><option value="60">60 秒</option></select></label>
  <output role="status"></output>
  <strong>公共增强核心</strong>
  <small>双击「公共增强核心」里的「更新公共核心.vbs」，打开本机项目会话即可连接。使用 1.11 及以上版本时，点击仓库名可切换到直属子仓，点齿轮可管理文件页的 Git 忽略项（默认显示，可关闭）。选择按项目记忆。</small>
  <button type="button">检查连接</button><output id="connection" role="status"></output>`
  const output = root.querySelector('output')
  const fields = [...root.querySelectorAll('input,select')]
  const check = root.querySelector('button'), connection = root.getElementById('connection')
  const events = new AbortController()
  const dispose = ()=>{
    if (events.signal.aborted) return
    events.abort()
    signal?.removeEventListener('abort',dispose)
    host.remove()
  }
  signal?.addEventListener('abort',dispose,{once:true})
  const defaults = {enabled:true,hover:true,count:true,interval:30}
  let prefs = {...defaults}, reading = 0
  const paint = () => {
    for (const field of fields) {
      field.disabled = field.name!=='enabled' && !prefs.enabled
      if (field.name==='interval') field.value = prefs.interval
      else field.checked = prefs[field.name]
    }
  }
  async function readPreferences() {
    const id = ++reading
    try {
      const saved = await ctx.storage.get('preferences')
      if (!events.signal.aborted && id===reading) { prefs = {...defaults,...saved}; paint() }
    } catch {
      if (!events.signal.aborted && id===reading) { output.value = '无法读取插件设置。'; paint() }
    }
  }
  window.addEventListener(SETTINGS_EVENT,readPreferences,{signal:events.signal})
  fields.forEach(input=>input.disabled=true)
  check.disabled = true
  await readPreferences()
  if (events.signal.aborted) return dispose
  for (const field of fields) field.addEventListener('change',async () => {
    const value = field.name==='interval' ? Number(field.value) : field.checked
    fields.forEach(input=>input.disabled=true)
    try {
      await ctx.storage.set('preferences',{...prefs,[field.name]:value})
      const saved = await ctx.storage.get('preferences')
      if (saved?.[field.name]!==value) throw Error()
      prefs = saved
      window.dispatchEvent(new Event(SETTINGS_EVENT))
      if (!events.signal.aborted) output.value = '已保存。'
    } catch { if (!events.signal.aborted) output.value = '保存失败，请检查插件存储权限。' }
    finally { if (!events.signal.aborted) paint() }
  },{signal:events.signal})
  check.disabled = false
  check.addEventListener('click',async () => {
    check.disabled = true
    try {
      const res = await ctx.net.fetch('http://127.0.0.1:48177/v1/git',{
        method:'POST',headers:{'Content-Type':'application/json'},credential:'git-local',body:JSON.stringify({action:'ping'})
      },{signal:events.signal})
      if (events.signal.aborted) return
      const result = JSON.parse(res.body)
      if (res.status!==200 || !result.value?.startsWith('1.')) throw Error()
      connection.value = '公共增强核心 '+result.value+' 已连接。'+(Number(result.value.split('.')[1])<11?'请双击「更新公共核心.vbs」启用新功能。':'')
    } catch {
      if (!events.signal.aborted) connection.value = '请双击「更新公共核心.vbs」，然后打开本机项目会话，Git 将自动连接。'
    } finally { if (!events.signal.aborted) check.disabled = false }
  },{signal:events.signal})
  return dispose
}
