const result=document.querySelector('#result'), slot=document.querySelector('#slot'), aside=document.querySelector('aside')
const errors=[]
addEventListener('error',e=>errors.push(e.message))
addEventListener('unhandledrejection',e=>errors.push(String(e.reason)))
function check(ok,why) { if (!ok) throw Error(why) }
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(test,why) {
  for (let i=0;i<130;i++) {
    if (test()) return
    await sleep(20)
  }
  throw Error(why+' / '+errors.join(', ')+' / '+root()?.querySelector('.content')?.innerText.slice(0,160))
}
async function fromBlob(source) {
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(source),c=>c.charCodeAt(0))],{type:'text/javascript'}))
  try { return await import(url) } finally { URL.revokeObjectURL(url) }
}
const roots=['C:\\work\\demo','D:\\other\\demo'], key='repo-p1'
const files=[
  {path:'src/main.js',xy:'MM',staged:true,unstaged:true,index:{plus:4,minus:1},work:{plus:2,minus:0}},
  {path:'photo.png',xy:'??',work:{binary:true,plus:0,minus:0}},
  {path:'未统计.txt',xy:'??'}
]
const historyItem=(id,parents=[],subject='')=>({id:id.repeat(40),parents:parents.map(x=>x.repeat(40)),subject,author:'Tester',refs:subject?'HEAD -> main, v1':'',time:1700000000000})
const calls=[], store=new Map(),state={sid:'session_demo',branch:'main',files,roots}
const requests=action=>calls.filter(c=>c.action===action)
function overview(path) {
  return {root:path,branch:path===roots[0]?state.branch:'topic',oid:'abc123456789',revision:'rev-'+path,
    files:path===roots[0]?state.files:[],target:{remote:'origin',branch:'main',publish:true},...state.overrides}
}
const actions={switch:'切换分支',create:'创建并检出新分支',commit:'提交',push:'推送',commitPush:'提交并推送'}
async function answer(input,signal) {
  const {action,path}=input
  if (action==='ping' || action==='initialize') return {value:state.core || '1.9.1'}
  if (action==='repositories') {
    if (state.pendingRoots) {
      const pending=state.pendingRoots
      state.pendingRoots=null
      return pending.promise
    }
    return {value:{roots:state.roots,projectId:'p1'}}
  }
  if (action==='result') {
    check(input.job==='job-1' && Object.keys(input).length===2,'轮询标识')
    return {value:state.outcome}
  }
  check(input.sessionId===state.sid && input.cwd===roots[0] && input.projectId==='p1' && state.roots.includes(path),'仓库定位 '+action)
  const value=overview(path)
  if (action==='summary') return state.pendingSummary?.promise ?? {value:{branch:value.branch,count:value.files.length}}
  if (action==='overview') {
    if (state.wrongRoot) return {value:overview(roots[0])}
    if (state.hold) {state.hold.signal=signal; return state.hold.promise}
    return {value}
  }
  if (state.failRead===action) return {error:'读取失败 '+action}
  if (action==='diff' && state.delayedDiff) return state.delayedDiff.promise
  if (action==='diff') return {value:{text:'+test\n-old',truncated:true}}
  if (action==='branches') return {value:[{name:'feature/demo',remote:false},{name:'origin/main',remote:true}]}
  if (action==='history' && state.history) return {value:state.history(input.offset)}
  if (action==='history') return {value:input.offset?{items:[historyItem('b'),historyItem('c')],more:false}:{items:[historyItem('a',['b','c'],'Merge')],more:true}}
  check(input.revision===value.revision,'版本参数')
  if (Object.hasOwn(actions,action)) {
    if (state.pendingWrite) return state.pendingWrite.promise
    if (state.reject) return {error:'仓库状态已变化，请刷新后重新确认。'}
    return {value:{title:actions[action],detail:path+'\n'+(input.message || input.name || 'origin/main'),confirm:'confirm-'+action}}
  }
  check(action==='confirm' && input.confirm===state.expected,'确认标识')
  return {job:'job-1'}
}
const ctx={
  assets:{readText(path){check(path==='assets/settings.mjs','设置资产路径');return settingsAsset}},
  activeSessionId:()=>state.sid,
  onDispose(fn){state.dispose=fn},
  ui:{mount(name,fn){check(name==='composer-toolbar','挂载位置');return {dispose:fn(slot)}}},
  storage:{
    async get(k){
      if (k==='preferences' && state.pendingSettings) return state.pendingSettings.promise
      return structuredClone(store.get(k))
    },
    async set(k,v){if (!state.refuse) store.set(k,structuredClone(v))}
  },
  core:{async request(name,params){
    if (name==='credentials.list') return {items:[{name:'git-local',usable:true}]}
    check(name==='sessions.view' && params.id===state.sid,'会话请求')
    return {session:{cwd:roots[0],hostId:state.remote?'device':undefined}}
  }},
  net:{async fetch(url,init,{signal}){
    check(url==='http://127.0.0.1:48177/v1/git' && init.credential==='git-local' && init.method==='POST','服务请求')
    const input=JSON.parse(init.body)
    calls.push(input)
    if (state.unreachable) throw Error('连接中断')
    if (state.offline) return {status:401,body:'{}'}
    const result=await answer(input,signal)
    return {status:state.offline?401:200,body:JSON.stringify(result)}
  }}
}
const root=()=>slot.firstElementChild?.shadowRoot
const get=selector=>root()?.querySelector(selector)
const text=()=>get('.content').textContent
const output=()=>get('output').value
const button=label=>[...root().querySelectorAll('.content button, dialog button')].find(b=>b.getAttribute('aria-label')===label || b.textContent===label || b.firstElementChild?.nextElementSibling?.firstChild?.textContent===label)
function click(label) {
  const b=button(label)
  check(b?.getClientRects().length && !b.disabled,'按钮不可用 '+label)
  b.click()
}
function fill(selector,value) {
  const el=get(selector);el.value=value;el.dispatchEvent(new Event('input',{bubbles:true}))
}
const overviewReady=()=>until(()=>button('提交与推送') && get('.repos'),'仓库概览')
async function open() { get('.trigger').click();await overviewReady() }
async function cancel(action) {
  await until(()=>get('.confirmation'),'出现确认 '+action)
  const n=requests('confirm').length
  check(root().activeElement===button('取消') && text().includes('确认'+actions[action]),'默认取消 '+action)
  const last=requests(action).at(-1)
  check(get('.confirmation').textContent===roots[0]+'\n'+(last.message || last.name || 'origin/main'),'确认内容 '+action)
  click('取消');await sleep(20)
  check(!get('.confirmation') && requests('confirm').length===n,'取消不写入 '+action)
  const previous={switch:'分支',create:'从 main 创建分支',push:'提交与推送',commit:'提交与推送'}
  check(get('.bar strong').textContent===previous[action],'取消返回原页 '+action)
}
async function repositories() {
  await until(()=>get('.count')?.textContent==='(3)','初次摘要')
  check(slot.parentElement?.classList.contains('toolbar-left') && slot.previousElementSibling?.matches('.ui-tip') && slot.previousElementSibling.querySelector('.perm-pill'),'工具栏顺序：无 X tools 时位于完全自动右侧')
  const previous=state.pendingRoots=Promise.withResolvers()
  window.dispatchEvent(new Event('focus'))
  await until(()=>!state.pendingRoots,'旧的项目摘要开始读取')
  store.set(key,'D:\\removed')
  await open()
  check(get('#git-repo-0').checked && requests('overview').at(-1).path===roots[0],'失效选择回退到首仓')
  const reads=requests('summary').length
  previous.resolve({value:{roots:[roots[1]],projectId:'previous'}})
  await sleep(40)
  check(requests('summary').length===reads && get('#git-repo-0').checked,'失效项目回包不能继续发起请求')
  check(text().includes(roots[0]) && text().includes(roots[1]) && text().includes('部分暂存'),'同名路径和部分暂存')
  await until(()=>text().includes('topic · 工作区干净'),'并行摘要')
  check(get('.repo-list').hidden && get('.repo-count').textContent==='1','默认折叠其他仓库')
  click('项目文件设置')
  check(get('.file-settings input').disabled && text().includes('更新公共核心'),'旧核心仍可选仓，文件功能提示升级')
  click('项目文件设置')
  get('.repo-toggle').click()
  check(!get('.repo-list').hidden && root().activeElement===get('#git-repo-0'),'展开焦点指向当前仓库')
  get('#git-repo-0').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))
  check(get('.repo-list').hidden && root().activeElement===get('.repo-toggle'),'Escape 返回当前仓库')
  const choose=i=>{get('.repo-toggle').click();get('label[for=git-repo-'+i+']').click()}
  state.wrongRoot=true;choose(1)
  await until(()=>output().includes('仓库目录已变化'),'切换时返回错误仓库')
  check(get('#git-repo-0').checked && store.get(key)==='D:\\removed','错误仓库不可写入选择')
  state.wrongRoot=false
  state.refuse=true;choose(1)
  await until(()=>output().includes('未能记住'),'存储失败')
  check(get('#git-repo-0').checked && get('.trigger').textContent==='main(3)','切换失败恢复')
  state.refuse=false;choose(1)
  await until(()=>get('.trigger').textContent==='topic','切换仓库')
  check(store.get(key)===roots[1] && text().includes('工作区干净'),'仓库记忆')
  click('刷新');await overviewReady();check(get('#git-repo-1').checked,'刷新保持选择')
  choose(0);await until(()=>get('.trigger').textContent==='main(3)','切回仓库')
  click('查看全部变更')
  check(text().includes('未跟踪') && text().includes('二进制') && text().includes('部分未统计'),'文件状态')
  click('查看工作区差异');await until(()=>get('.diff')?.textContent==='+test\n-old','差异')
  check(output().includes('截断'),'差异截断提示')
  state.failRead='diff';click('刷新')
  await until(()=>get('.diff')?.textContent==='读取失败 diff','读取差异失败')
  state.failRead='';click('返回');state.delayedDiff=Promise.withResolvers()
  const readsBefore=requests('diff').length
  click('查看工作区差异');await until(()=>requests('diff').length>readsBefore,'发出差异请求')
  click('返回');click('返回')
  state.delayedDiff.resolve({value:{text:'stale',truncated:true}});await sleep(50)
  check(!output() && get('.repos'),'离开差异页后丢弃迟到的截断提示')
  state.delayedDiff=null;state.failRead='branches';click('main')
  await until(()=>output()==='读取失败 branches' && !get('.list').childElementCount,'分支读取失败')
  state.failRead='';click('返回')
}
async function graph() {
  click('Git 图谱')
  await until(()=>get('dialog[open] .records button'),'打开图谱')
  const mark=get('.records .merge')
  check(get('.detail').textContent.includes('Merge') && mark?.getAttribute('aria-label')==='合并提交 · 2 个父提交' && mark.querySelector('svg'),'合并提交图标')
  check(getComputedStyle(get('.records circle')).fill===getComputedStyle(get('.records path')).stroke,'合并点使用主线实色')
  click('加载更多');await until(()=>root().querySelectorAll('.records button').length===3,'图谱分页')
  check(requests('history').at(-1).offset===1 && get('.more').hidden,'分页偏移')
  get('.records button:last-child').click()
  check(get('.detail').textContent.includes('首次提交') && get('.detail').textContent.includes('无标题'),'图谱详情')
  click('刷新图谱');await until(()=>get('.detail').textContent.includes('Merge') && !get('.more').hidden && !get('.more').disabled,'刷新图谱')
  check(requests('history').at(-1).offset===0,'刷新偏移')
  await graphLanes()
  click('关闭图谱');await until(()=>!get('dialog'),'清理图谱');await open()
}
async function graphLanes() {
  const items=[historyItem('a',['b','c']),historyItem('c',['b'],'Merge 字样的普通提交'),
    historyItem('b',['d','e']),historyItem('e',['f']),historyItem('d',['1','f']),historyItem('f',['1']),
    historyItem('1',['2','3','4']),historyItem('4',['2']),historyItem('3',['2']),historyItem('2')]
  items[0].refs='HEAD -> main, origin/main, v1, v2, v3, v4, v5'
  state.history=offset=>({items:offset?items.slice(offset):items.slice(0,2),more:!offset})
  click('刷新图谱');await until(()=>get('.records button:nth-child(2)') && !get('.more').disabled,'分支跨页')
  const rows=()=>[...root().querySelectorAll('.records button')]
  const [first,second]=rows()
  check(first.querySelector('.merge') && !second.querySelector('.merge'),'按父提交识别合并，与标题无关')
  check(first.querySelector('.subject').scrollWidth<=first.querySelector('.subject').clientWidth,'多个引用不能挤出合并标记')
  const dot=row=>row.querySelector('circle'), ink=row=>getComputedStyle(dot(row)).fill
  const x=row=>dot(row).getBoundingClientRect().x
  const paths=row=>[...row.querySelectorAll(':scope > svg path')]
  function joins(row,target,stroke) {
    const rect=dot(target).getBoundingClientRect()
    return paths(row).some(path=>{
      const point=path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM())
      return getComputedStyle(path).stroke===stroke && Math.abs(point.x-rect.x-rect.width/2)<.5 && Math.abs(point.y-rect.y-rect.height/2)<.5
    })
  }
  check(x(first)<x(second) && ink(first)!==ink(second) && joins(first,second,ink(second)),'支线从合并点展开')
  state.failRead='history';click('加载更多');await until(()=>get('.more').textContent==='重试','图谱分页失败')
  check(rows().length===2 && get('dialog [role=alert]').textContent.includes('读取失败'),'分页失败保留已绘图谱')
  state.failRead='';get('.more').click();await until(()=>rows().length===items.length,'重试分页')
  check(!get('dialog [role=alert]').textContent && get('.detail').textContent.includes(items[0].id),'重试成功恢复已选详情')
  const [,,b,e,d,f,merge,right,left,base]=rows()
  check(joins(second,b,ink(second)) && x(first)===x(b) && ink(first)===ink(b),'跨页弧线在共同父节点汇合，主线笔直')
  check(x(second)===x(e) && ink(second)!==ink(e),'相邻短分支复用轨道并换色')
  check(x(e)===x(f) && ink(e)===ink(f) && joins(d,f,ink(f)) && paths(d).length===3,'跨行支线与第二次合并共用父节点')
  check(merge.querySelector('.merge').title.includes('3 个') && x(merge)<x(left) && x(left)<x(right),'多父合并展开三轨')
  check(new Set([merge,left,right].map(ink)).size===3 && joins(left,base,ink(right)) && joins(left,base,ink(left)),'并行支线分别连回同一节点')
  check(!paths(base).length,'根节点下方无线')
  state.history=()=>({items:[historyItem('9',['8']),historyItem('8')],more:false})
  click('刷新图谱');await until(()=>rows().length===2,'刷新为线性历史')
  check(x(rows()[0])===x(rows()[1]) && !get('.merge') && paths(rows()[0]).length===1 && joins(rows()[0],rows()[1],ink(rows()[0])),'刷新后清空支线')
  state.history=null
}
async function branches() {
  click('main');await until(()=>button('feature/demo'),'分支读取')
  check(button('main').disabled && text().includes('远程分支') && !button('origin/main'),'当前分支和远端只读')
  fill('input[type=search]','none');check(text().includes('没有匹配'),'空搜索')
  fill('input[type=search]',' DEMO ');click('feature/demo');await cancel('switch')
  await until(()=>button('feature/demo'),'取消后恢复')
  check(get('input[type=search]').value===' DEMO ' && requests('switch').at(-1).name==='feature/demo','搜索和目标分支')
  click('创建并检出新分支…');check(button('创建并检出').disabled,'空分支名')
  fill('.field input','  topic/new ');click('创建并检出');await cancel('create')
  check(requests('create').at(-1).name==='topic/new' && get('.field input').value==='  topic/new ','保留草稿')
  click('返回');click('返回')
}
async function commit() {
  click('提交与推送')
  check(text().includes('本次提交 1 / 3') && text().includes('首次推送将关联 origin/main'),'仅暂存和首次关联')
  click('按文件名生成提交信息');check(get('textarea').value==='更新 src/main.js','自动摘要')
  get('.check input').click();click('按文件名生成提交信息')
  check(get('textarea').value==='更新 src/main.js、photo.png 等 3 个文件','包含全部')
  fill('textarea','  我的提交  ');click('推送');await cancel('push')
  get('textarea').dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,key:'Enter',isComposing:true}))
  check(!requests('commit').length,'输入法未完成不提交')
  get('textarea').dispatchEvent(new KeyboardEvent('keydown',{ctrlKey:true,key:'Enter'}));await cancel('commit')
  check(requests('commit').at(-1).includeAll && requests('commit').at(-1).message==='我的提交','提交参数')
  state.reject=true;click('提交');await until(()=>output().includes('仓库状态已变化') && get('textarea'),'版本过期')
  check(get('textarea').value==='  我的提交  ' && get('.check input').checked,'拒绝后保留输入')
  state.reject=false;click('提交并推送');await until(()=>get('.confirmation'),'组合操作确认')
  state.expected='confirm-commitPush';state.outcome={notice:'已提交 abc，推送失败',warning:true,committed:true}
  const accept=get('.confirm-bar .primary');accept.click();accept.click()
  await until(()=>output().includes('推送失败') && get('.repos'),'异步结果')
  check(requests('confirm').length===1 && requests('result').length===1 && get('output').className==='error','确认一次并提示')
  click('提交与推送');check(!get('textarea').value && !get('.check input').checked,'已提交清空输入')
  click('返回');state.files=[{...files[0],conflict:true}];click('刷新');await overviewReady();click('提交与推送')
  check(button('提交').disabled && button('提交并推送').disabled && button('推送').disabled && text().includes('解决文件冲突'),'冲突限制')
  state.files=files;click('返回');click('关闭');await sleep(50)
}
async function commitStates() {
  const existing={remote:'origin',branch:'stable',publish:false}
  const pending=[{path:'新文件.txt',xy:'??',work:{plus:2,minus:0}}]
  for (const [override,hint,enabled] of [
    [{files:[],target:null},'工作区干净。请先配置远程仓库再推送。',[]],
    [{files:pending,target:existing},'当前没有已暂存文件。推送至 origin/stable',['推送']],
    [{target:null},'请先配置远程仓库再推送。',['提交']],
    [{branch:''},'请先创建或切换分支。',[]],
    [{oid:''},'首次推送将关联 origin/main',['提交','提交并推送']]
  ]) {
    state.overrides=override
    await open()
    if (override.branch==='') check(text().includes('HEAD · abc12345') && text().includes('分离状态'),'分离 HEAD')
    click('提交与推送')
    check(get('.note').textContent===hint,'操作提示 '+hint)
    for (const name of ['提交','提交并推送','推送']) check(button(name).disabled===!enabled.includes(name),'可用性 '+name+' '+hint)
    if (override.files===pending) {
      get('.check input').click()
      check(!button('提交并推送').disabled && text().includes('本次提交 1 / 1'),'包含未跟踪文件后可提交')
      click('提交'); await cancel('commit')
      check(requests('commit').at(-1).message==='更新 新文件.txt','空白输入回退到建议')
    }
    click('关闭'); await until(()=>get('.trigger').getAttribute('aria-expanded')==='false','关闭重置选项')
  }
  state.overrides=null
}
// Observe native timers in this isolated page. Invoke the registered refresh once without waiting 30 s.
const timers=new Map(), schedule=window.setInterval, stop=window.clearInterval
window.setInterval=(fn,delay,...args)=>{
  const id=schedule(fn,delay,...args)
  timers.set(id,{fn,delay})
  return id
}
window.clearInterval=id=>{timers.delete(id);stop(id)}
const periods=()=>[...timers.values()].map(t=>t.delay).sort((a,b)=>a-b).join(',')
function hover() {
  if ('interestForElement' in HTMLButtonElement.prototype) get('#overview').dispatchEvent(new Event('interest',{cancelable:true}))
  else get('.trigger').dispatchEvent(new PointerEvent('pointerenter',{pointerType:'mouse'}))
}
async function lifecycle(settings) {
  check(periods()==='750,30000','默认轮询和自动刷新')
  const toolbar=document.querySelector('.toolbar'), small=()=>slot.firstElementChild.hasAttribute('data-small')
  const bar=slot.closest('.toolbar'), left=slot.parentElement, tip=slot.previousElementSibling, attach=left.querySelector('.composer-attach')
  document.querySelector('#slot').remove()
  slot.id=''
  bar.append(slot)
  await until(()=>slot.parentElement===left && slot.previousElementSibling===tip,'移出左侧后自动归位到完全自动右侧')
  const prompt=document.createElement('span')
  prompt.className='xtools-prompt-trigger';prompt.textContent='提示词'
  left.insertBefore(prompt,attach.nextSibling);bar.append(slot)
  await until(()=>slot.parentElement===left && slot.previousElementSibling===tip,'X tools 存在时仍固定在完全自动右侧')
  prompt.remove()
  tip.style.display='none'
  const savedPill=tip.firstElementChild
  tip.replaceChildren();bar.append(slot)
  await until(()=>slot.parentElement===left && slot.previousElementSibling===attach,'权限按钮缺失时回退到加号右侧')
  tip.append(savedPill);tip.style.display=''
  await until(()=>slot.parentElement===left && slot.previousElementSibling===tip,'恢复完全自动后重新归位')
  toolbar.style.width='500px';await until(small,'窄工具栏')
  check(!get('.trigger .cut').getClientRects().length,'窄工具栏隐藏文字')
  toolbar.style.width='850px';await until(()=>!small(),'恢复工具栏')
  const tick=[...timers.values()].find(t=>t.delay===30000).fn
  const closed=()=>get('.trigger').getAttribute('aria-expanded')==='false'
  for (const refresh of [tick,()=>window.dispatchEvent(new Event('focus')),()=>document.dispatchEvent(new Event('visibilitychange'))]) {
    const count=requests('summary').length
    refresh();await until(()=>requests('summary').length===count+1,'关闭时刷新摘要')
  }
  hover();await overviewReady();await until(()=>!closed(),'悬停预览')
  await until(()=>text().includes('topic · 工作区干净'),'摘要完成')
  const n=calls.length
  tick();await sleep(30);check(calls.length===n,'打开时不自动刷新')
  get('.trigger').click();await sleep(30);check(!closed(),'点击固定预览')
  get('.trigger').click();await until(closed,'再次点击关闭')
  const interval=settings.querySelector('[name=interval]')
  for (const seconds of [15,0,60,30]) {
    const previous=root()
    interval.value=String(seconds);interval.dispatchEvent(new Event('change'))
    await until(()=>root()!==previous && get('.count')?.textContent==='(3)','更新自动刷新设置')
    check(periods()===(seconds?'750,'+seconds*1000:'750'),'替换旧计时器 '+seconds)
  }
  const late=state.pendingSettings=Promise.withResolvers()
  window.dispatchEvent(new Event('kimipp-git-settings'))
  const removed=slot.firstElementChild
  state.pendingSettings=null;window.dispatchEvent(new Event('kimipp-git-settings'))
  await until(()=>get('.count')?.textContent==='(3)','后一次设置已挂载')
  const before=root()
  late.resolve({enabled:true,interval:15});await sleep(40)
  check(!removed.shadowRoot && before===root() && periods()==='750,30000','迟到设置不重新挂载')
  settings.querySelector('[name=hover]').click();state.roots=roots.slice(0,1)
  await until(()=>root()!==before && store.get('preferences')?.hover===false && get('.count')?.textContent==='(3)','关闭悬停')
  hover();await sleep(350);check(closed(),'禁用预览后悬停不打开')
  get('.trigger').click();await until(()=>get('.path')?.textContent===roots[0],'仅一个仓库显示路径')
  check(!get('.repos') && !slot.querySelector('style'),'单仓无切换和侧栏样式')
  click('提交与推送')
  const pending=state.pendingWrite=Promise.withResolvers(), writes=requests('commit').length, confirms=requests('confirm').length
  click('提交');click('提交')
  await until(()=>get('.content').inert && requests('commit').length===writes+1,'提交准备中禁用交互')
  get('.trigger').click();await until(closed,'准备中关闭')
  pending.resolve({value:{title:'提交',confirm:'late'}});state.pendingWrite=null
  await until(()=>!get('.content').inert,'准备结束解除禁用')
  check(!get('.confirmation') && requests('confirm').length===confirms && requests('commit').length===writes+1,'关闭后不确认或重复准备')
  state.roots=roots
}
async function sessions(settings) {
  state.hold=Promise.withResolvers();get('.trigger').click();await until(()=>state.hold.signal,'挂起请求')
  const old=state.hold,prior=root();state.hold=null;state.sid='session_next';state.branch='next'
  await until(()=>root()!==prior && get('.trigger')?.textContent==='next(3)' && old.signal.aborted,'切换会话取消')
  old.resolve({value:{...overview(roots[0]),branch:'stale'}});await sleep(80)
  check(get('.trigger').textContent==='next(3)','迟到结果隔离')
  state.remote=true;const n=calls.length;get('.trigger').click();await until(()=>output().includes('仅支持本机项目'),'远程会话')
  check(calls.length===n,'远程会话未请求本机');state.remote=false;state.offline=true;click('重试')
  await until(()=>button('重新连接'),'断线反馈');state.offline=false;await overviewReady()
  click('关闭');await sleep(30)
  const pref=name=>settings.querySelector('[name='+name+']')
  state.refuse=true;pref('count').click();await until(()=>settings.querySelector('output').value.includes('保存失败'),'保存失败')
  check(pref('count').checked,'选项回退');state.refuse=false;pref('enabled').click()
  await until(()=>slot.style.display==='none','停用工具栏');check(pref('interval').disabled,'附属选项')
  check(periods()==='750','停用后只保留会话监听')
  pref('enabled').click();await until(()=>get('.count')?.textContent==='(3)','重新启用')
  pref('count').click();await until(()=>get('.trigger')?.textContent==='next','隐藏数量')
  settings.querySelector('button').click();await until(()=>settings.querySelector('#connection').value.includes('已连接'),'设置连接')
}
async function cachedOverview(activate) {
  state.core='1.13.1';store.clear();state.sid='session_cached';state.branch='main'
  const held=state.hold=Promise.withResolvers()
  const before=requests('overview').length
  activate(ctx)
  await until(()=>held.signal,'正式会话后台预读')
  check(get('.trigger').getAttribute('aria-expanded')==='false','预读不弹窗')
  get('.trigger').click();get('.trigger').click();get('.trigger').click()
  await sleep(30)
  check(requests('overview').length===before+1 && text().includes('main'),'连续开关合并预读，先展示摘要')
  state.hold=null;held.resolve({value:overview(roots[0])});await overviewReady()
  const reads=calls.length
  click('关闭');await open()
  check(calls.length===reads && text().includes('部分暂存'),'新鲜概览不重扫且不预读折叠行')
  click('关闭')
  const summary=state.pendingSummary=Promise.withResolvers()
  const update=state.hold=Promise.withResolvers()
  const summaries=requests('summary').length
  window.dispatchEvent(new Event('focus'))
  await until(()=>requests('summary').length>summaries,'关闭时摘要在途')
  await open()
  state.pendingSummary=null;summary.resolve({value:{branch:'main',count:2}})
  await until(()=>update.signal,'摘要变化升级为完整读取')
  check(text().includes('部分暂存') && output().includes('正在更新'),'更新时保留完整旧概览')
  state.hold=null;update.resolve({value:{...overview(roots[0]),files:files.slice(0,2),revision:'changed'}})
  await until(()=>text().includes('待提交 · 2 个文件'),'新概览原位更新')
  click('关闭')
  const now=performance.now.bind(performance)
  performance.now=()=>now()+31000
  const pending=state.pendingRoots=Promise.withResolvers()
  get('.trigger').click();await until(()=>!state.pendingRoots,'到期重扫')
  check(text().includes('部分暂存') && output().includes('上次概览'),'扫描期间立即展示缓存')
  pending.resolve({value:{roots,projectId:'p1'}})
  await until(()=>!output() && text().includes('待提交 · 3 个文件') && requests('overview').length===before+3,'过期概览核对完毕')
  delete performance.now
  const refresh=state.hold=Promise.withResolvers()
  click('刷新');await until(()=>refresh.signal,'刷新期间保留概览')
  const scans=requests('repositories').length
  click('刷新');await sleep(30)
  check(requests('repositories').length===scans && text().includes('部分暂存'),'连续刷新合并且不清空可用数据')
  click('提交与推送');fill('textarea','保留草稿')
  state.hold=null;refresh.resolve({value:{...overview(roots[0]),branch:'stale'}})
  await sleep(40)
  check(get('textarea')?.value==='保留草稿' && !text().includes('stale'),'迟到刷新不覆盖输入')
  click('返回');check(text().includes('stale'),'返回概览后应用同仓刷新结果')
  state.unreachable=true;click('刷新')
  await until(()=>output().includes('连接中断'),'失联提醒')
  check(text().includes('部分暂存'),'同仓短时断线保留上次概览')
  state.unreachable=false
  await until(()=>!output() && get('.trigger').textContent==='main(3)','自动重连替换过期概览')
  state.offline=true;click('刷新')
  await until(()=>button('重新连接') && !get('.file'),'授权失败清空缓存')
  state.offline=false;click('重新连接');await overviewReady()
  const denied=state.hold=Promise.withResolvers()
  click('刷新');await until(()=>denied.signal,'挂起即将被拒绝的刷新')
  click('提交与推送');state.hold=null;state.offline=true;denied.resolve({})
  await until(()=>button('重新连接') && !get('textarea') && get('.trigger').textContent==='Git','切页后收到授权失败也清空过期数据')
  state.offline=false;click('重新连接');await overviewReady()
  click('关闭');state.dispose();state.core=null
}
async function main() {
  const [{activate},{renderSettings}]=await Promise.all(sources.map(fromBlob))
  activate(ctx)
  const remove=await renderSettings(ctx,aside), settings=aside.firstElementChild.shadowRoot
  await repositories();await graph();await branches();await commit();await commitStates()
  await lifecycle(settings);await sessions(settings)
  state.dispose();remove();const n=calls.length
  check(!timers.size,'卸载后清除全部轮询')
  state.sid='session_after';window.dispatchEvent(new Event('kimipp-git-settings'));await sleep(1600)
  check(!slot.childElementCount && !aside.childElementCount && calls.length===n,'卸载后不再请求')
  await cachedOverview(activate)
  state.sid='session_demo';state.branch='main';store.clear();activate(ctx);await renderSettings(ctx,aside)
  await until(()=>get('.count')?.textContent==='(3)','重新加载');await open()
  await until(()=>text().includes('topic · 工作区干净'),'截图前摘要');await sleep(500)
  check(get('#overview').scrollWidth===get('#overview').clientWidth,'面板水平溢出')
  check(!errors.length,errors.join(', '));result.textContent='PASS'
}
main().catch(e=>{result.textContent=e.stack || e.message}).finally(()=>fetch('/done'))
