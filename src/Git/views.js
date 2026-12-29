function createGitViews({content,el,button,icon,title,controls,message},{render,write,showGraph,request,version,readOnly},draft) {
  function stats(parent,files,all=true) {
    const counts = files.flatMap(f=>all?[f.index,f.work]:[f.index]).filter(Boolean)
    const row = el(parent,'span',null,'stats')
    if (all && files.some(f=>f.xy==='??' && !f.work)) el(row,'small','部分未统计')
    if (!counts.length && files.length) return
    if (counts.length && counts.every(n=>n.binary)) {el(row,'small','二进制');return}
    el(row,'span','+'+counts.reduce((sum,n)=>sum+n.plus,0),'add')
    el(row,'span','−'+counts.reduce((sum,n)=>sum+n.minus,0),'del')
  }
  function fileRow(parent,file) {
    const row = el(parent,'div',null,'file row'); row.append(icon('file'))
    const name = el(row,'div',file.path,'grow')
    const kind = file.conflict?'冲突':file.xy==='??'?'未跟踪':file.staged?(file.unstaged?'部分暂存':'已暂存'):'未暂存'
    const action = file.xy.includes('D')?'删除':file.xy.includes('R')?'重命名':file.xy.includes('A')?'新增':''
    el(name,'small',[kind,action,file.from].filter(Boolean).join(' · '),file.conflict?'error':'')
    stats(row,[file])
  }
  function branchName(data) { return data.branch || 'HEAD · '+data.oid.slice(0,8) }
  function overview(data,repositories) {
    const files = data.files, bar = el(content,'div',null,'bar')
    el(bar,'span',files.length?'最近一次文件修改':'工作区干净','muted grow')
    if (files.length) button(bar,'查看全部变更','',()=>render('changes'),'link').append(icon('right'))
    controls(bar)
    if (files.length) fileRow(content,files[0])
    repositories()
    const tracking = data.upstream?`${data.upstream} · 领先 ${data.ahead}，落后 ${data.behind}`:data.branch?'未关联远程分支':'分离状态'
    if (readOnly) {
      const branch = el(el(content,'div',null,'section'),'div',null,'row')
      branch.append(icon('branch'))
      el(el(branch,'span',branchName(data),'grow'),'small',tracking,'path')
    } else {
      const branch = button(content,branchName(data),'branch',()=>render('branches'))
      branch.append(icon('down'))
      el(branch.querySelector('span'),'small',tracking,'sub')
    }
    const changes = button(content,files.length?'待提交 · '+files.length+' 个文件':'没有未提交的更改','changes',()=>render('changes'))
    stats(changes,files)
    if (readOnly) el(content,'div','当前为项目只读概览。打开本机项目会话后可查看图谱、切换分支、提交与推送。','note muted')
    else {
      button(content,'Git 图谱','graph',showGraph)
      button(content,'提交与推送','push',()=>render('commit'))
    }
  }
  function changes(data) {
    title('全部变更 · '+data.files.length+' 个文件',()=>render('overview'))
    const list = el(content,'div',null,'list')
    for (const file of data.files) fileRow(list,file)
    if (!data.files.length) el(list,'div','工作区干净。','note muted')
    if (!readOnly) {
      if (data.files.length) button(content,'查看工作区差异','file',()=>render('diff'))
      button(content,'提交与推送','push',()=>render('commit'),'line primary')
    }
  }
  async function diff() {
    title('工作区差异',()=>render('changes'))
    const id = version(), pre = el(content,'pre','正在读取差异…','diff')
    try {
      const value = await request('diff')
      if (version()!==id) return
      pre.textContent = value.text || '暂无已跟踪文件的差异。'
      if (value.truncated) message('差异内容已截断。')
    } catch (e) {if (version()===id) pre.textContent = e.message}
  }
  async function branches(data) {
    title('分支',()=>render('overview'))
    const input = el(el(content,'search',null,'field'),'input')
    input.type = 'search'; input.placeholder = '搜索分支'; input.value = draft.query
    input.setAttribute('aria-label','搜索分支'); input.focus()
    const list = el(content,'div','正在读取分支…','list')
    button(content,'创建并检出新分支…','plus',()=>render('create'),'line item')
    button(content,'Git 图谱','graph',showGraph)
    const id = version()
    let items
    function filter() {
      draft.query = input.value
      if (!items) return
      list.replaceChildren()
      const term = draft.query.trim().toLowerCase()
      const matches = items.filter(b=>b.name.toLowerCase().includes(term))
      for (const remote of [false,true]) {
        const group = matches.filter(b=>b.remote===remote)
        if (!group.length) continue
        el(list,'div',remote?'远程分支':'本地分支','note muted')
        for (const {name} of group) {
          if (remote) { el(list,'div',name,'note'); continue }
          const b = button(list,name,'branch',()=>write('switch',{name}))
          if (name===data.branch) {b.classList.add('current'); b.disabled = true; b.append(icon('check'))}
        }
      }
      if (!matches.length) el(list,'div','没有匹配的分支。','note muted')
    }
    input.oninput = filter
    try {
      items = await request('branches')
      if (id!==version()) return
      if (data.branch && !items.some(b=>b.name===data.branch && !b.remote)) items.unshift({name:data.branch,remote:false})
      filter()
    } catch (e) { if (id===version()) {list.replaceChildren();message(e.message,true)} }
  }
  function create(data) {
    title('从 '+branchName(data)+' 创建分支',()=>render('branches'))
    const input = el(el(content,'label','新分支名','field'),'input')
    input.value = draft.createName; input.placeholder = 'feature/…'; input.focus()
    const add = button(content,'创建并检出','plus',()=>write('create',{name:draft.createName.trim()}),'primary')
    input.oninput = ()=>{draft.createName = input.value; add.disabled = !draft.createName.trim() || !data.oid}
    input.onkeydown = e=>{if (!e.isComposing && e.key==='Enter') add.click()}
    input.oninput()
    if (!data.oid) message('请先完成首次提交。',true)
  }
  function commit(data) {
    title('提交与推送',()=>render('overview'))
    const current = button(content,branchName(data),'branch',()=>render('branches'))
    const totals = el(current,'span')
    const label = el(content,'div',null,'bar')
    const name = el(label,'label','提交信息','grow muted'); name.htmlFor = 'git-message'
    const generate = button(label,'按文件名生成提交信息','spark',()=>{draft.message = field.value = suggestion; field.focus()},'icon')
    const field = el(content,'textarea'); field.id = 'git-message'; field.rows = 4; field.maxLength = 10000
    field.value = draft.message; field.placeholder = '留空时按本次文件名自动生成'; field.oninput = ()=>{draft.message = field.value}
    const check = el(content,'label',null,'row check'), box = el(check,'input'); box.type = 'checkbox'
    box.checked = draft.includeAll
    el(check,'span','包含未暂存和未跟踪的更改','grow')
    const count = button(check.parentNode,'','changes',()=>render('changes'),'link')
    const hint = el(content,'div',null,'note muted')
    const actions = el(content,'div',null,'line')
    const send = action=>write(action,{message:draft.message.trim()||suggestion,includeAll:draft.includeAll})
    const local = button(actions,'提交','commit',()=>send('commit'),'primary')
    el(local,'kbd','Ctrl + Enter')
    const both = button(actions,'提交并推送','push',()=>send('commitPush'))
    const push = button(actions,'推送','push',()=>write('push'))
    const {target,branch,oid} = data
    const blocked = !branch?'请先创建或切换分支。':data.files.some(f=>f.conflict)?'请先解决文件冲突。':''
    const staged = data.files.filter(f=>f.staged)
    let suggestion
    function update() {
      draft.includeAll = box.checked
      const files = box.checked ? data.files : staged
      const names = files.slice(0,2).map(f=>f.path).join('、')
      suggestion = files.length?'更新 '+names+(files.length>2?' 等 '+files.length+' 个文件':''):''
      generate.disabled = !files.length
      count.querySelector('span').textContent = '本次提交 '+files.length+' / '+data.files.length+' 个文件 · 查看变更'
      totals.replaceChildren(); stats(totals,files,draft.includeAll)
      local.disabled = !!blocked || !files.length
      both.disabled = local.disabled || !target
      push.disabled = !!blocked || !target || !oid
      hint.textContent = blocked ||
        (!files.length?(data.files.length?'当前没有已暂存文件。':'工作区干净。'):'')+
        (target?(target.publish?'首次推送将关联 ':'推送至 ')+target.remote+'/'+target.branch:'请先配置远程仓库再推送。')
    }
    box.onchange = update; update(); field.focus()
    field.onkeydown = e=>{if (e.ctrlKey && e.key==='Enter' && !e.isComposing) {e.preventDefault();local.click()}}
  }
  function confirm(prepared,previous) {
    const heading = el(content,'div',null,'bar')
    el(heading,'strong','确认'+prepared.title+'？','grow')
    el(content,'div',prepared.detail,'note confirmation')
    const actions = el(content,'div',null,'confirm-bar')
    const cancel = button(actions,'取消','',()=>render(previous))
    button(actions,prepared.title,'check',()=>write('confirm',{confirm:prepared.confirm}),'primary')
    cancel.focus()
  }
  return {overview,changes,branches,create,commit,diff,confirm}
}

