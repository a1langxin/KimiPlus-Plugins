function node(parent, tag, text, cls) {
  const el = parent.ownerDocument.createElement(tag)
  if (text != null) el.textContent = text
  if (cls) el.className = cls
  parent.append(el)
  return el
}
function button(parent, text, action, cls) {
  const b = node(parent, 'button', text, cls)
  b.type = 'button'
  b.onclick = action
  return b
}
function field(parent, title, name, type = 'text', initial = '') {
  const label = node(parent, 'label', title, 'field')
  const el = node(label, ['select','textarea'].includes(type) ? type : 'input')
  if (el.tagName === 'INPUT') el.type = type
  el.name = name
  el.spellcheck = false
  el.value = initial
  el.autocomplete = 'off'
  return el
}
function view(ctx, target, title) {
  const host = node(target, 'section')
  host.dataset.ekdpOwned = ''
  host.lang = 'zh-CN'
  host.style.cssText = 'display:block;width:100%;height:100%;min-width:0;min-height:0;overflow:hidden;flex:1'
  const root = host.attachShadow({mode:'open'})
  const theme = t => { host.style.colorScheme = t?.scheme === 'dark' ? 'dark' : 'light' }
  theme(ctx.ui.theme())
  const watch = ctx.ui.onThemeChange?.(theme)
  node(root, 'style', `
    :host{font:13px/1.55 var(--font-ui,system-ui,sans-serif);color:inherit;--ink:light-dark(#145cbc,#92c1ff);--muted:light-dark(#626975,#aab3bf);--line:color-mix(in srgb,currentColor 14%,transparent);--tint:color-mix(in srgb,currentColor 5%,transparent);--wash:color-mix(in srgb,var(--ink) 10%,transparent);--bad:light-dark(#ae3027,#ffaaa1);accent-color:var(--ink)}
    *{box-sizing:border-box;min-width:0;overflow-wrap:anywhere} [hidden]{display:none}
    .shell{display:flex;height:100%;flex-direction:column;user-select:text}
    header,footer,.row,.check{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
    header{padding:12px 15px;border-bottom:1px solid var(--line)}header b{font-size:15px}
    main{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 15px 18px;scrollbar-width:thin}
    output{display:block;font-size:12px;padding:9px 15px;color:var(--muted);border-top:1px solid var(--line)}output:empty{display:none}
    article,details{border-bottom:1px solid var(--line);padding:12px 0} details article:last-child,article details:last-child{border:0}
    summary{cursor:pointer;font-weight:600}details[open]>summary{margin-bottom:8px}h3,legend,b{font-size:13px;font-weight:600} h3{margin:14px 0 6px}
    small,p{display:block;margin:5px 0;color:var(--muted);font-size:12px}strong{color:var(--ink)}.grow{flex:1 1 105px}.row+.row{margin-top:7px}
    .field{display:grid;gap:4px;margin:11px 0;font-weight:500}.check{gap:6px;cursor:pointer;min-height:28px}fieldset{border:0;padding:4px 0;margin:8px 0}
    input,select,textarea,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:7px;padding:6px 9px;background:var(--tint);max-width:100%}
    input:not([type=checkbox]),select,textarea,search{width:100%}input[type=checkbox]{margin:0;width:15px;height:15px}option{color:CanvasText;background:Canvas}
    textarea,pre,code{font:12px/1.55 Consolas,monospace}textarea{min-height:90px;resize:vertical}pre{margin:9px 0;white-space:pre-wrap;tab-size:2;background:var(--tint);padding:10px;border-radius:7px}
    button{cursor:pointer;background:transparent;padding:4px 10px;min-height:29px;font-size:12px}button:disabled{cursor:default;opacity:.55}
    button:not(:disabled):hover,summary:hover{color:var(--ink)}button:not(:disabled):hover{background:var(--wash)}.primary,button.primary:not(:disabled):hover{background:var(--ink);color:light-dark(white,#142842);border-color:transparent}
    .danger,.error{color:var(--bad)}:focus-visible{outline:2px solid var(--ink);outline-offset:2px}:user-invalid{border-color:var(--bad)}
    footer{margin-top:12px;justify-content:flex-end}.tag{display:inline-block;padding:2px 6px;margin:4px 4px 0 0;border-radius:5px;font-size:12px;background:var(--tint)}strong.tag{background:var(--wash)}
  `)
  const shell = node(root, 'div', '', 'shell')
  const head = node(shell, 'header')
  node(head, 'b', title, 'grow')
  const main = node(shell, 'main')
  const status = node(shell, 'output')
  status.setAttribute('role','status')
  let live = true
  function say(message = '', error = false) {
    if (!live) return
    status.textContent = message
    status.className = error ? 'error' : ''
  }
  function dispose() { live = false; watch?.dispose(); host.remove() }
  return {root, head, main, say, dispose, alive: () => live}
}
function register(ctx, title, icon, render) {
  if (!ctx.rightPanel || !ctx.entry) throw Error('请授权右侧面板和菜单入口。')
  const panel = ctx.rightPanel.mount({title, render, width:410})
  const entry = ctx.entry.add({id:'open',title,icon,open:() => panel.open()})
  ctx.onDispose(() => { entry.dispose(); panel.dispose() })
}
function skillMeta(text) {
  const normalized=text.replace(/\r\n?/g,'\n')
  const match = normalized.match(/^---\s*\n([\s\S]*?)\n---(?:\n|$)/)
  if (!match) throw Error('每个技能必须以 YAML frontmatter 开头，并包含 --- 分隔线。')
  const name = match[1].match(/^name:\s*["']?([a-z0-9]+(?:-[a-z0-9]+)*)["']?\s*$/m)?.[1]
  const description = match[1].match(/^description:\s*["']?(.+?)["']?\s*$/m)?.[1]?.trim()
  if (!name || name.length>64 || !description || description.length>1024) throw Error('SKILL.md 需要有效的 name 与 description frontmatter。')
  return {name,description}
}
function plainTitle(name) { return name.replaceAll('-',' ') }
function files(ctx,target,back) {
  const {head,main,say,alive,dispose}=view(ctx,target,'离线文件')
  button(head,'返回本机',back)
  let rows=[],busy=false,query='',editing=false
  const list=node(main,'section')
  const search=field(node(main,'search'),'搜索技能','q','search')
  search.oninput=()=>{query=search.value.trim().toLowerCase();render()}
  const picker=node(head,'input');picker.type='file';picker.accept='.md,.markdown,text/markdown';picker.multiple=true;picker.webkitdirectory=true;picker.hidden=true
  picker.onchange=()=>{void importFiles(Array.from(picker.files||[]));picker.value=''}
  button(head,'导入技能目录',()=>picker.click(),'primary')
  async function importFiles(files){
    const candidates=files.filter(file=>{const relative=(file.webkitRelativePath||file.name).replace(/\\/g,'/');return(relative.endsWith('/SKILL.md')||/^SKILL\.md$/i.test(file.name))&&file.size<=1024*1024}).slice(0,300)
    const imported=await Promise.all(candidates.map(async file=>{
      try{const text=await file.text(),meta=skillMeta(text),relative=file.webkitRelativePath||file.name;return{folder:relative.replace(/\\/g,'/').replace(/\/SKILL\.md$/i,''),text,...meta,source:file.name}}
      catch{return null}
    }))
    if(!alive())return
    const valid=imported.filter(Boolean)
    rows.push(...valid)
    rows.sort((a,b)=>a.name.localeCompare(b.name));if(!editing)render()
    say(valid.length?`已导入 ${valid.length} 个有效技能${valid.length<files.length?'，其余文件格式无效或不符合导入条件':''}。修改后可分别导出 SKILL.md。`:'未发现格式有效的 SKILL.md。请检查 frontmatter、文件大小和技能目录结构。',valid.length===0)
  }
  function render(){
    if(editing)return
    list.replaceChildren()
    const bar=node(list,'div','','row');node(bar,`${rows.length?'b':'span'}`,rows.length?`${rows.length} 个已导入技能`:'尚未导入技能','grow')
    button(bar,'导入目录',()=>picker.click())
    button(bar,'新建技能',()=>edit(null),'primary')
    if(!rows.length){node(list,'p','选择包含一个或多个技能子目录的文件夹；插件仅读取其中的 SKILL.md，不访问目录内其他文件。');node(list,'p','编辑结果会通过浏览器下载为单独的 SKILL.md 文件，请手动放回你的技能目录。');return}
    const matches=rows.filter(x=>(x.name+' '+x.description+' '+x.folder).toLowerCase().includes(query))
    if(!matches.length)node(list,'p',query?'没有匹配的 SKILL.md。':'没有有效技能。')
    for(const item of matches){
      const article=node(list,'article'),row=node(article,'div','','row')
      node(row,'b',plainTitle(item.name),'grow');button(row,'编辑',()=>edit(item));button(row,'导出',()=>download(item.name,item.text))
      node(article,'small',item.description);node(article,'code',item.folder+'/SKILL.md','tag')
    }
  }
  function edit(item){
    editing=true
    list.replaceChildren();node(list,'h3',item?'编辑技能':'新建技能')
    const article=node(list,'form');article.setAttribute('aria-label',item?'编辑技能':'新建技能')
    const title=field(article,'名称（小写英文、数字与短横线）','name','text',item?.name||'');title.required=true;title.readOnly=!!item;title.maxLength=64;title.pattern='[a-z0-9]+(-[a-z0-9]+)*'
    const description=field(article,'简短说明','description','text',item?.description||'');description.required=true;description.maxLength=1024
    const content=field(article,'SKILL.md 全文','content','textarea',item?.text||'');content.rows=16;content.required=true;content.maxLength=1000000
    node(article,'p','保存会下载 SKILL.md 文件；请将它放回你的技能目录。Kimi Code 会按自身技能发现规则加载，插件不能清除已打开会话的技能缓存。')
    const actions=node(article,'footer');button(actions,'取消',()=>{editing=false;render()});node(actions,'button','生成 SKILL.md','primary').type='submit'
    article.onsubmit=event=>{event.preventDefault();save(item,title.value.trim(),description.value.trim(),content.value)};title.focus()
  }
  function save(item,name,description,text){
    if(busy)return
    let meta
    try{meta=skillMeta(text)}catch{say('SKILL.md 格式无效，请检查 frontmatter。',true);return}
    if(meta.name!==name||meta.description!==description)return say('表单名称和说明必须与 SKILL.md 的 frontmatter 一致。',true)
    if(!item&&rows.some(x=>x.name===name))return say('已导入同名技能。',true)
    download(name,text)
    const updated={folder:item?.folder||name,text,...meta,source:name+'.md'}
    if(item)rows=rows.map(row=>row===item?updated:row);else rows.push(updated)
    editing=false;render();say('已生成文件下载，请核对浏览器下载结果。')
  }
  function download(name,text){
    const url=URL.createObjectURL(new Blob([text],{type:'text/markdown;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='SKILL.md';a.click();setTimeout(()=>URL.revokeObjectURL(url),3000)
  }
  render()
  return ()=>{rows=[];dispose()}
}
const offline='请依次双击「公共增强核心」里的「停用公共核心.vbs」和「启用公共核心.vbs」，再刷新。'
function bridge(ctx,signal) {
  const name='skills-local'
  let pending
  async function send(action,params={}) {
    signal.throwIfAborted()
    let response,data
    try {
      response=await ctx.net.fetch('http://127.0.0.1:48177/v1/skills',{method:'POST',credential:name,headers:{'Content-Type':'application/json'},body:JSON.stringify({action,...params})},{signal})
      data=JSON.parse(response.body)
    } catch { throw Error(offline) }
    if (response.status===401) throw Error(offline)
    if (response.status!==200 || data.error) throw Error(data.error||offline)
    return data.value
  }
  async function initialize() {
    const entry=async()=> (await ctx.core.request('credentials.list',{})).items.find(x=>x.name===name)
    const current=await entry()
    if (!current?.usable) {
      if (current?.stored) throw Error('请先解锁 KimiCode+ 凭据库。')
      const value=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
      signal.throwIfAborted()
      await ctx.core.request('credentials.save',{name,value})
      if (!(await entry())?.usable) throw Error('请检查技能管理的凭据权限。')
    }
    if (!/^1\.(?:[4-9]|\d{2,})\./.test(await send('initialize'))) throw Error('技能开关需要新版公共增强核心。'+offline)
  }
  return async(action,params)=>{
    pending??=initialize().finally(()=>{pending=null})
    await pending
    if (action) return send(action,params)
  }
}
