function repoName(path) { return path.split(/[\\/]/).at(-1) || path }
function repositoryPicker({content,el,icon},{project,data,summary,active,select}) {
  const {roots,selected,warnings} = project
  if (warnings?.length) el(content,'div',warnings.join('\n'),'note error')
  if (!selected) return
  const many = roots.length>1
  const group = el(content,many?'fieldset':'div',null,many?'repos':'section')
  if (many) el(group,'legend','项目关联仓库')
  const current = el(group,many?'button':'div',null,many?'repo-toggle':'row')
  current.append(icon('folder'))
  const folder = el(current,'span','Git · '+repoName(selected),'grow')
  el(folder,'small',selected,'path')
  if (!many) return
  current.type = 'button'
  const badge = el(current,'span',String(roots.length-1),'repo-count')
  badge.setAttribute('aria-label',`另有 ${roots.length-1} 个仓库`)
  current.append(icon('up'))
  const list = el(group,'div',null,'repo-list'), queue = []
  list.id = 'git-repositories'
  current.before(list)
  current.setAttribute('aria-controls',list.id)
  let started = false
  function start() {
    if (started) return
    started = true
    void readRows(); void readRows()
  }
  function expand(on,focus=true) {
    if (on) start()
    list.hidden = !on
    current.setAttribute('aria-expanded',String(on))
    if (!focus) return
    const checked = list.querySelector(':checked')
    if (on) {
      checked.focus({preventScroll:true})
      checked.nextElementSibling.scrollIntoView({block:'nearest'})
    } else current.focus()
  }
  expand(false,false)
  current.onclick = ()=>expand(list.hidden)
  group.onkeydown = event=>{
    if (event.key==='Escape' && !list.hidden) {
      event.preventDefault(); event.stopPropagation(); expand(false)
    } else if (event.target===current && event.key==='ArrowUp') {
      event.preventDefault(); expand(true)
    }
  }
  function status(value) {
    const branch = value.branch || value.oid?.slice(0,8) || '暂无提交'
    const count = value.count ?? value.files.length
    return branch+' · '+(count?count+' 个改动':'工作区干净')
  }
  const names = new Map()
  for (const path of roots) names.set(repoName(path),(names.get(repoName(path)) || 0)+1)
  roots.forEach((path,i)=>{
    const input = el(list,'input')
    input.type = 'radio'; input.name = 'repository'; input.id = 'git-repo-'+i
    input.value = path; input.checked = path===selected
    const row = el(list,'label',null,'repo-choice')
    row.htmlFor = input.id; row.title = path; row.append(icon('folder'))
    const body = el(row,'span',null,'grow'), name = repoName(path)
    el(body,'span',names.get(name)>1?path:name,'cut')
    const sub = el(body,'small',input.checked?(data?status(data):'读取失败'):'正在读取…','cut')
    row.append(icon('check'))
    input.onclick = ()=>{ if (path===selected) expand(false) }
    input.onchange = ()=>{ if (input.checked) select(path) }
    if (!input.checked) queue.push({path,sub})
  })
  async function readRows() {
    while (queue.length && active()) {
      const {path,sub} = queue.shift()
      try {
        const value = await summary(path)
        if (active()) sub.textContent = status(value)
      } catch (e) {
        if (active()) {sub.textContent = '暂时无法读取'; sub.title = e.message}
      }
    }
  }
  if (!project.discover) start()
}
