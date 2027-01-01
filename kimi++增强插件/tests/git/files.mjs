const {cwd,a,b,extra,empty,paths,emptyPaths}=fixture
const slot=document.querySelector('#slot'), result=document.querySelector('#result'), errors=[]
const check=(ok,why)=>{if (!ok) throw Error(why)}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const root=()=>slot.firstElementChild?.shadowRoot, get=selector=>root()?.querySelector(selector)
const click=label=>{
  const button=[...root().querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===label || b.querySelector(':scope > span')?.textContent===label)
  check(button?.getClientRects().length && !button.disabled,'找不到按钮 '+label)
  button.click()
}
async function until(predicate,why) {
  for (let i=0;i<250;i++) {if (predicate()) return; await sleep(20)}
  throw Error(why+' / '+errors.join(', ')+' / '+get('#overview')?.innerText+' / '+app.innerText)
}
addEventListener('error',e=>errors.push(e.message))
addEventListener('unhandledrejection',e=>errors.push(String(e.reason)))
const app=document.createElement('div')
app.id='app'
app.innerHTML=`<aside class="session-info"><div class="si-body"><div class="si-folders">
  <section class="sif"><span class="sif-primary">KIMICODE</span></section><section class="sif">外部仓</section>
  </div></div><div class="file-tree-sidebar"><div class="fts-head"><input placeholder="搜索文件"><button>刷新</button></div>
  <div class="fts-body"><div class="file-tree"></div></div></div><output></output></aside>`
document.body.append(app)
const folders=app.querySelectorAll('.sif')
folders[0].dataset.folder=cwd;folders[1].dataset.folder=extra
const pane=app.querySelector('.file-tree-sidebar'), input=app.querySelector('input'), native=app.querySelector('.file-tree')
const preview=app.querySelector('output'), sid='session_group', hooks=new Set(), calls=[], prefs=new Map()
const nextSid='session_group_next'
const sessions={activeSessionId:workspaceMode?undefined:sid,sessions:workspaceMode?[]:[{id:sid,cwd,workspaceId:'group'},{id:nextSid,cwd,workspaceId:'group'},{id:'session_zero',cwd:empty,workspaceId:'zero'}]}
const session=()=>sessions.sessions.find(item=>item.id===sessions.activeSessionId)
const workHooks=new Set(), workChanged=()=>{for (const fn of [...workHooks]) if (workHooks.has(fn)) fn()}
const work={storedActiveWorkspaceId:workspaceMode?null:undefined,activeWorkspaceId:workspaceMode?undefined:'group',
  workspaces:[{id:'group',root:cwd,additionalDirs:[extra]},{id:'zero',root:empty,additionalDirs:[]}],
  trustByWorkspaceId:{group:true,zero:true},
  $subscribe(fn){workHooks.add(fn);return ()=>workHooks.delete(fn)},
  sessionPanelRoots:s=>({root:s.cwd,roots:s.workspaceId==='group'?[cwd,extra]:[empty]})}
const hosts={unavailable:id=>id==='disabled-host'}
if (workspaceMode==='hidden') {
  work.storedActiveWorkspaceId='zero';work.hiddenWorkspaceIds=['zero']
  history.replaceState({draftWorkspaceId:'zero'},'')
  work.workspaces.unshift({id:'cli',root:empty,visibility:['cli']},{id:'remote',hostId:'disabled-host',root:empty})
} else if (workspaceMode==='cold') {
  work.workspaces.reverse();work.workspaceOrder=['group','zero']
} else if (workspaceMode) history.replaceState({draftWorkspaceId:'group'},'')
const wid=()=>work.activeWorkspaceId ?? (work.hiddenWorkspaceIds?.includes(work.storedActiveWorkspaceId)?null:work.storedActiveWorkspaceId) ?? 'group'
let selected=cwd, refuse=false, fail='', dispose, observers=0, delayed, truncated=false
const listCalls=[]
let delayLists=false, delayGit=false, changedFiles=false, heldList, reading = 0, peakReads = 0
const base=()=>selected===cwd || selected===empty?'.':selected
const key=path=>base()==='.'?path || '.':path?base()+'/'+path:base()
const entries=()=>selected===empty?emptyPaths:selected===cwd?['A/','B/',...paths.map(p=>'A/'+p)]:changedFiles?[...paths.filter(path=>path!=='2.zip'),'新增.log']:paths
function entry(path) {
  const rel=path.replace(/\/$/,'')
  return {name:rel.split('/').at(-1),kind:path.endsWith('/')?'directory':'file',path:rel}
}
function children(path,all) {
  const prefix=path===base()?'':(base()==='.'?path:path.slice(base().length+1))+'/'
  return entries().filter(item=>item.startsWith(prefix) && item!==prefix && !item.slice(prefix.length).replace(/\/$/,'').includes('/'))
    .filter(item=>all || !/(测试文件夹|社区插件目录|node_modules|\.zip|缓存目录|\.log)/.test(item)).map(entry)
}
function action(name,...args) {for (const fn of hooks) fn({name,args,after:fn=>fn()})}
const makeTree=()=>({expanded:{A:true},loading:{},children:new Proxy({}, {
  set(obj,prop,val){obj[prop]=val;queueMicrotask(draw);return true},
  deleteProperty(obj,prop){delete obj[prop];queueMicrotask(draw);return true}
})})
const trees={[sid]:makeTree(),[nextSid]:makeTree(),session_zero:makeTree(),
  [`workspace:${cwd}`]:makeTree(),[`workspace:${extra}`]:makeTree(),[`workspace:${empty}`]:makeTree()}, tree=trees[sid]
const treeFor=id=>trees[id]
const currentSid=()=>sessions.activeSessionId
const treeId=()=>currentSid() || `workspace:${selected}`
const store={fileTreeBySession:trees,resolveFileTreeRoot:(id,roots)=>id===wid() && roots.includes(selected)?selected:roots[0],
  $onAction(fn){hooks.add(fn);return ()=>hooks.delete(fn)}}
function load(path) {
  const id=treeId(), t=treeFor(id)
  t.children[path]=children(path,false)
  action('commitFileTreeChildren',id,'',0,path,t.children[path])
}
function draw() {
  native.replaceChildren()
  const tree=treeFor(treeId())
  function visit(path) {
    if (tree.children[path]?.length===0) {
      const emptyRow=document.createElement('span');emptyRow.dataset.emptyLayer=path;native.append(emptyRow)
    }
    for (const item of tree.children[path] || []) {
      const row=document.createElement('div')
      row.tabIndex=0; row.className='tree-row';row.dataset.filePath=item.path;row.dataset.fileKind=item.kind==='file'?'file':'folder'
      const label=document.createElement('span');label.className='tree-name';label.textContent=item.name;row.append(label)
      row.onclick=()=>{
        if (item.kind==='file') preview.value=item.path
        else {
          const k=key(item.path);tree.expanded[k]=!tree.expanded[k]
          action('setFileTreeExpanded',treeId(),k,tree.expanded[k]);if (!tree.children[k]) queueMicrotask(()=>load(k))
          draw()
        }
      }
      native.append(row)
      if (tree.expanded[key(item.path)]) visit(key(item.path))
    }
  }
  visit(base())
}
load('.');load('A')
pane.querySelector('button').onclick=()=>{action('pruneFileTreeForRefresh',treeId());load(base());if (selected===cwd) load('A')}
input.oninput=()=>{native.hidden=!!input.value}
window.filePinia={_s:new Map([['kimi.workspaces',work],['kimi.sessions',sessions],['kimi.hosts',hosts],['kimi.files',store]])}
app.__vue_app__={config:{globalProperties:{$pinia:window.filePinia}}}
window.fileApi={
  listDirectory(id,params){
    check(id && id===currentSid() && arguments.length===2,'会话列表 ID')
    return listFiles(id,params)
  },
  listWorkspaceDirectory(id,params){
    check(!currentSid() && id===wid() && arguments.length===2,'工作区列表 ID')
    return listFiles(id,params)
  },
  async suggestFilesAtRoots(roots,{query},{signal}) {
    check(roots.length===1 && roots[0]===selected,'搜索跟随文件根')
    if (delayed) {delayed.signal=signal;return delayed.promise}
    return {items:entries().filter(p=>p.includes(query)).map(entry),truncated}
  }
}
async function listFiles(id,params) {
  check(!params.allowExternalSymlinks && params.allowIgnoredGlobs[0]==='**','列表边界')
  check(params.depth===1 && !('limit' in params),'逐层读取使用桌面真实接口')
  if (fail==='files') throw Error('文件页断开')
  const items=children(params.path,true).filter(item=>!truncated || item.name!=='3.zip')
  listCalls.push({id,path:params.path,time:performance.now()})
  peakReads=Math.max(peakReads,++reading)
  try {
    if (heldList?.path===params.path && !heldList.started) {
      const hold=heldList
      hold.started=true; await hold.promise
      items.push(...hold.entries ?? [])
    } else if (delayLists) await sleep(70)
  } finally {reading--}
  return {items:[...items,entry('.git/')],truncated}
}
const preload=document.createElement('link');preload.rel='modulepreload';preload.href='/assets/desktop.js';document.head.append(preload)
window[Symbol.for('ekdp.dom-observer.v1')]={observe({target,...options},fn){
  const observer=new MutationObserver(fn);observer.observe(target,options);observers++
  return ()=>{observer.disconnect();observers--}
}}
let pendingCommit, remountToolbar, heldOverview, heldScan, coreVersion
const ctx={activeSessionId:()=>sessions.activeSessionId,ui:{mount(_,fn){
  let unmount=fn(slot)
  remountToolbar=()=>{unmount();unmount=fn(slot)}
  return {dispose:()=>unmount()}
}},onDispose(fn){dispose=fn},
  storage:{async get(k){return prefs.get(k)},async set(k,v){if (!refuse) prefs.set(k,structuredClone(v))}},
  core:{async request(name,params){
    if (name==='credentials.list') return {items:[{name:'git-local',usable:true}]}
    check(name==='sessions.view' && currentSid() && params.id===currentSid(),'只查已有正式会话')
    return {session:session()}
  }},
  net:{async fetch(_,init,{signal}){
    const req=JSON.parse(init.body);calls.push(req)
    if (req.action==='initialize' && coreVersion) return {status:200,body:JSON.stringify({value:coreVersion})}
    if (req.action==='repositories' && heldScan) {
      heldScan.started=true;await heldScan.promise
    }
    if (req.action==='overview' && heldOverview) {
      const hold=heldOverview;heldOverview=null;hold.signal=signal;return hold.promise
    }
    if (delayGit && req.action==='ignored' && req.paths.length) await sleep(260)
    if (req.action===fail) return {status:200,body:'{"error":"仓库不可读"}'}
    if (fail==='skip' && req.action==='ignored') return {status:200,body:JSON.stringify({value:{hits:[],skipped:req.paths}})}
    if (req.action==='commit' && pendingCommit) return pendingCommit.promise
    const response=await fetch('/git',{method:'POST',headers:{'x-fixture':'local'},body:init.body,signal})
    return {status:response.status,body:await response.text()}
  }}}
const show=()=>get('[name=show]'), cache=()=>get('[name=caches]'), gear=()=>click('项目文件设置')
const marked=()=>native.querySelectorAll('[data-git-ignored]')
const find=path=>pane.querySelector(`.git-file-results [data-file-path="${path}"]`)
function search(value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}))}
const requests=action=>calls.filter(item=>item.action===action)
const open=async()=>{get('.trigger').click();await until(()=>get('.repo-toggle'),'多仓入口')}
const row=path=>native.querySelector(`[data-file-path="${CSS.escape(path)}"]`)
async function timingScenario(activate) {
  const timings=document.createElement('output');timings.id='timings';timings.hidden=true;document.body.append(timings)
  const metrics={}
  const measure=async(name,from,predicate)=>{await until(predicate,name);metrics[name]=Math.round(performance.now()-from);timings.textContent=JSON.stringify(metrics)}
  selected=extra;load(extra);pane.remove();delayLists=delayGit=true
  activate(ctx);await until(()=>get('.trigger')?.textContent.includes('stable'),'后台识别项目')
  await sleep(1100)
  const prewarmed=listCalls.map(call=>call.path)
  const opened=performance.now();app.querySelector('.session-info').append(pane)
  await measure('openRowsMs',opened,()=>row('1.zip'))
  await measure('openMarksMs',opened,()=>row('1.zip')?.hasAttribute('data-git-ignored'))
  let flashed=false
  const observer=new MutationObserver(()=>{flashed ||= !!native.querySelector('[data-empty-layer$="/node_modules"]')})
  observer.observe(native,{childList:true})
  const cold=performance.now();row('node_modules').click()
  await measure('coldRowsMs',cold,()=>row('node_modules/例子.js'))
  await measure('coldMarksMs',cold,()=>row('node_modules/例子.js')?.hasAttribute('data-git-ignored'))
  observer.disconnect()
  const warm=performance.now();row('社区插件目录').click()
  await measure('warmRowsMs',warm,()=>row('社区插件目录/二层'))
  await until(()=>listCalls.some(call=>call.path===extra+'/社区插件目录/二层'),'展开后预读下一层').catch(e=>{throw Error(e.message+' / '+JSON.stringify(listCalls))})
  check(!listCalls.some(call=>call.path.endsWith('/二层/三层')),'预热不递归读取孙目录')
  const prior=root();sessions.activeSessionId=nextSid;load(extra);remountToolbar()
  await until(()=>root()!==prior && get('.trigger')?.textContent.includes('stable'),'同项目新会话与工具栏重挂')
  const mounted=performance.now()
  await measure('nextRowsMs',mounted,()=>row('1.zip'))
  await measure('nextMarksMs',mounted,()=>row('1.zip')?.hasAttribute('data-git-ignored'))
  const recentRead=()=>listCalls.find(call=>call.id===nextSid && call.path!==extra)
  await until(recentRead,'同项目新会话预热近期目录')
  check(recentRead().path===extra+'/社区插件目录','最近展开的目录优先')
  check(prewarmed.includes(extra) && prewarmed.includes(extra+'/社区插件目录'),'未打开文件页时预热根与浅层')
  check(!prewarmed.includes(extra+'/node_modules') && prewarmed.length<=7 && peakReads<=3,'跳过依赖目录并限制任务量与并发')
  check(!flashed,'冷展开不绘制宿主空列表')
  check(metrics.coldMarksMs-metrics.coldRowsMs>=150,'冷目录先显示再标色')
  check(metrics.openRowsMs<220 && metrics.warmRowsMs<220 && metrics.nextRowsMs<220 && metrics.nextMarksMs<220,'预热和跨对话命中')

  delayLists=delayGit=false
  const edit=async action=>check((await (await fetch('/git',{method:'POST',headers:{'x-fixture':'local'},body:JSON.stringify({action})})).json()).value===true,action)
  const refresh=()=>pane.querySelector('.fts-head button').click()
  const stale=heldList={...Promise.withResolvers(),path:extra}
  refresh();await until(()=>stale.started,'旧目录请求已发出')
  await edit('testUpdateFiles');changedFiles=true
  refresh()
  await until(()=>row('新增.log')?.hasAttribute('data-git-ignored') && !row('2.zip') && row('1.zip') && !row('1.zip').hasAttribute('data-git-ignored'),'刷新反映真实增删和新忽略规则')
  stale.resolve();await sleep(60)
  check(row('新增.log') && !row('2.zip'),'不可取消的旧目录读取不能覆盖刷新')
  await edit('testRestoreFiles');changedFiles=false
  refresh();await until(()=>row('2.zip')?.hasAttribute('data-git-ignored'),'恢复临时仓库')

  const revoked=heldList={...Promise.withResolvers(),path:extra}
  refresh();await until(()=>revoked.started,'等待可撤销的目录读取')
  work.trustByWorkspaceId.group=false;workChanged()
  await until(()=>!row('2.zip') && !marked().length,'撤销信任即还原原生列表')
  fail='files';work.trustByWorkspaceId.group=true;workChanged();revoked.resolve()
  await until(()=>pane.innerText.includes('文件页断开'),'重新授权后重读并反馈失败')
  check(!row('2.zip') && !marked().length,'撤销期间的回包与缓存不能重新展示')
  fail='';refresh();await until(()=>row('2.zip')?.hasAttribute('data-git-ignored'),'重读恢复')
  dispose();check(!errors.length,errors.join(','));result.textContent='PASS'
}
async function workspaceScenario(activate) {
  const closed=()=>get('.trigger')?.getAttribute('aria-expanded')==='false'
  const branch=name=>get('.trigger')?.textContent.startsWith(name+'(')
  const refresh=()=>pane.querySelector('button').click()
  function chooseWorkspace(id,root) {
    work.storedActiveWorkspaceId=id;selected=root;workChanged();load('.');if (selected===cwd) load('A')
  }
  const waitTitle=message=>until(()=>get('.trigger')?.title.includes(message),message)
  activate(ctx)
  if (workspaceMode==='cold' || workspaceMode==='hidden') {
    if (workspaceMode==='hidden') {
      await until(()=>requests('repositories').length,'隐藏旧项目后读取当前工作区')
      check(requests('repositories').every(req=>req.workspaceId==='group' && req.cwd===cwd),'隐藏旧项目不能收到 Git 请求')
    }
    await until(()=>branch('stable') && marked().length===6,'无历史或旧选择已隐藏时自动跟随宿主实际工作区')
    check(closed() && requests('repositories').every(req=>req.workspaceId==='group' && req.cwd===cwd),'仅查询宿主选中的登记项目')
  } else if (workspaceMode==='off-refresh') {
    chooseWorkspace('zero',empty)
    await waitTitle('没有可用的 Git 仓库');get('.trigger').click();await until(()=>get('.file-settings'),'普通目录文件设置')
    gear();await until(()=>show()?.checked && !show().disabled,'普通目录可以关闭显示忽略项')
    show().click();click('关闭')
    await until(()=>closed() && prefs.get('files-zero')?.show===false && !pane.querySelector('.git-file-results'),'关闭后回到原生文件页')
    check((await (await fetch('/git',{method:'POST',headers:{'x-fixture':'local'},body:'{"action":"testInitRepo"}'})).json()).value===true,'外部初始化临时仓库')
    const scans=requests('repositories').length
    refresh();await until(()=>branch('main') && requests('repositories').length>scans,'关闭忽略项后原生刷新仍应重新发现新仓库')
    check(!marked().length && !pane.querySelector('.git-file-results') && prefs.get('files-zero')?.show===false,'仅刷新 Git 概览，继续使用原生文件页')
  } else if (workspaceMode==='overview') {
    await until(()=>/^stable\([1-9]\d*\)$/.test(get('.trigger')?.textContent),'无会话首次自动显示分支和变更数')
    check(closed(),'自动概览保持浮层关闭')
    const scansBefore=requests('repositories').length, readsBefore=requests('overview').length
    await open()
    check(requests('repositories').length===scansBefore && requests('overview').length===readsBefore,'复用无会话概览，折叠列表不请求其他仓库')
    check(get('.content').textContent.includes('只读概览') && !/Git 图谱|查看工作区差异|创建并检出/.test(get('.content').textContent),'无会话缺少写入和额外 RPC 入口')
    check(![...get('.content').querySelectorAll('button')].some(b=>b.textContent==='提交与推送' || b.textContent.startsWith('stable')),'不显示写操作与切分支入口')
    const original=get('.trigger').textContent
    const edit=async action=>check((await (await fetch('/git',{method:'POST',headers:{'x-fixture':'local'},body:JSON.stringify({action})})).json()).value===true,action)
    await edit('testUpdateFiles')
    const refreshHold=heldOverview=Promise.withResolvers()
    gear();click('刷新');await until(()=>refreshHold.signal,'手动刷新已发出')
    check(get('.repo-toggle') && !get('#git-file-settings').hidden,'刷新中保留概览与展开的设置')
    const body=JSON.stringify(requests('overview').at(-1))
    refreshHold.resolve({status:200,body:await (await fetch('/git',{method:'POST',headers:{'x-fixture':'local'},body})).text()})
    await until(()=>branch('stable') && get('.trigger').textContent!==original,'外部修改后刷新概览')
    check(!get('#git-file-settings').hidden,'刷新后保持展开')
    gear();await edit('testRestoreFiles');click('刷新')
    await until(()=>get('.trigger').textContent===original,'刷新还原临时项目')
    click('查看全部变更')
    check(get('.list')?.children.length && ![...get('.content').querySelectorAll('button')].some(b=>/提交与推送|查看工作区差异/.test(b.textContent)),'可查看已读取的完整变更清单')
    click('返回');get('.repo-toggle').click();get('label[for=git-repo-1]').click()
    await until(()=>branch('main') && prefs.get('repo-group')===a,'无会话切仓并记忆')
    click('关闭');await until(closed,'关闭 Git 浮层')
    const stale=heldOverview=Promise.withResolvers()
    window.dispatchEvent(new Event('focus'));await until(()=>stale.signal,'旧工作区概览已请求')
    chooseWorkspace('zero',empty)
    await waitTitle('没有可用的 Git 仓库');check(stale.signal.aborted,'切换工作区取消旧概览')
    stale.resolve({status:200,body:'{"value":{"branch":"stale","count":976}}'})
    await sleep(70);check(!branch('stale'),'迟到概览不能覆盖普通目录')
    chooseWorkspace('group',cwd);await until(()=>branch('main'),'回来时记住原选仓')
    coreVersion='1.12.0';chooseWorkspace('zero',empty)
    await waitTitle('1.13.0');get('.trigger').click()
    await until(()=>get('output')?.value.includes('更新公共核心'),'旧核心明确提示需升级')
    check(requests('repositories').every(req=>req.workspaceId==='group' || req.workspaceId==='zero') &&
      !calls.some(req=>!['initialize','repositories','overview','ignored'].includes(req.action)),'无会话只请求白名单动作')
    sessions.sessions.push({id:sid,cwd,workspaceId:'group'});sessions.activeSessionId=sid;chooseWorkspace('group',cwd)
    await until(()=>branch('main') && requests('summary').some(req=>req.sessionId===sid && !Object.hasOwn(req,'workspaceId')),'进入正式会话恢复旧核心请求与选仓')
    await open();check([...get('.content').querySelectorAll('button')].some(b=>b.textContent==='提交与推送'),'正式会话恢复操作入口')
  } else {
    await until(()=>marked().length===6,'无会话未打开浮层即显示侧栏忽略项')
    check(closed() && listCalls.some(call=>call.id==='group' && call.path==='A'),'走真实工作区列表接口与树状态')
    search('例子');await until(()=>find('A/社区插件目录/例子.txt')?.hasAttribute('data-git-ignored'),'浮层关闭时可搜索忽略文件')
    check(!find('A/node_modules/例子.js'),'缓存独立默认关闭')
    await open();gear();cache().click();click('关闭')
    await until(()=>closed() && !!find('A/node_modules/例子.js'),'关浮层后已开启的缓存搜索仍生效')
    search('');await open();gear();show().click();click('关闭')
    await until(()=>closed() && !marked().length && !row('A/1.zip') && !pane.querySelector('.git-file-results'),'关闭开关后恢复原生文件页')
    await open();gear();show().click();click('关闭')
    await until(()=>closed() && marked().length===6 && prefs.get('files-group')?.caches,'闭窗不取消显示设置保存')
    selected=extra;load(extra);action('selectFileTreeRoot')
    await until(()=>marked().length===6 && !!row('1.zip') && listCalls.some(call=>call.id==='group' && call.path===extra),'工作区附加文件根走独立树状态与绝对路径')
    const late=delayed=Promise.withResolvers();search('例子');await until(()=>late.signal,'待返回的侧栏搜索')
    work.trustByWorkspaceId.group=false;workChanged()
    check(!marked().length && !pane.querySelector('.git-file-results') && late.signal.aborted,'撤信同步恢复原生显示并取消搜索')
    delayed=null;late.resolve({items:[entry('stale.zip')]});search('')
    await waitTitle('信任');check(!row('1.zip'),'撤信后忽略文件不留在宿主状态')
    work.trustByWorkspaceId.group=true;workChanged();await until(()=>marked().length===6,'恢复信任后重读')
    chooseWorkspace('zero',empty)
    await until(()=>row('run.log') && !marked().length,'普通目录可用且无忽略标记')
    fail='files';refresh();await until(()=>pane.innerText.includes('文件页断开'),'普通目录列表失败提示')
    fail='';refresh();await until(()=>row('run.log') && !pane.innerText.includes('文件页断开'),'普通目录刷新恢复')
    check((await (await fetch('/git',{method:'POST',headers:{'x-fixture':'local'},body:'{"action":"testInitRepo"}'})).json()).value===true,'普通目录初始化临时仓库')
    refresh();await until(()=>marked().length===4 && branch('main'),'初始化后刷新恢复 Git 分支及忽略项')
    heldScan=Promise.withResolvers();refresh();await until(()=>heldScan.started,'挂起侧栏发起的扫描')
    const scans=requests('repositories').length
    refresh();refresh();refresh();await sleep(80)
    check(requests('repositories').length===scans,'侧栏连点不能并发扫描')
    heldScan.resolve();heldScan=null
    await until(()=>requests('repositories').length===scans+1,'合并后补读最后一次刷新')
    chooseWorkspace('group',cwd);await until(()=>marked().length===6,'找回原工作区侧栏')
    const old=heldList={...Promise.withResolvers(),path:'.',entries:[entry('过期.txt')]};refresh()
    await until(()=>old.started,'正式会话之前挂起工作区根列表')
    sessions.sessions.push({id:sid,cwd,workspaceId:'group'});sessions.activeSessionId=sid;workChanged();load('.');load('A')
    await until(()=>listCalls.some(call=>call.id===sid) && marked().length===6,'转为正式会话使用会话接口')
    const draft=trees[`workspace:${cwd}`].children, original=draft['.']
    old.resolve();await sleep(70)
    check(marked().length===6 && closed() && draft['.']===original && draft['.'].every(item=>item.name!=='过期.txt'),'不可取消的旧回包不会写回草稿根列表')
  }
  dispose();check(!observers && !hooks.size && !workHooks.size && !marked().length,'清理全部文件树联动')
  check(!errors.length,errors.join(','));result.textContent='PASS'
}
async function run() {
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(sources[0]),c=>c.charCodeAt(0))],{type:'text/javascript'}))
  const {activate}=await import(url);URL.revokeObjectURL(url)
  document.querySelector('.toolbar').style.marginTop='604px'
  if (measureTiming) return timingScenario(activate)
  if (workspaceMode) return workspaceScenario(activate)
  activate(ctx);await until(()=>get('.trigger')?.textContent.includes('stable'),'手动仓优先')
  fail='overview';await open();check(get('output').value.includes('仓库不可读'),'首仓失败仍可设置')
  check(get('.repo-count').textContent==='2' && get('.repo-list').hidden,'三仓显示另外两个')
  gear();await until(()=>show().checked && !show().disabled && !cache().checked && !cache().disabled && marked().length===6,'默认显示忽略项且缓存搜索独立默认关')
  check(!prefs.has('files-group'),'未设置时不提前写入存储')
  show().click();await until(()=>!show().checked && !marked().length && !observers && !hooks.size,'手动关闭恢复')
  check(prefs.get('files-group')?.show===false && prefs.get('files-group')?.caches===false,'手动关闭写入项目存储')
  work.trustByWorkspaceId.group=false;show().click()
  await until(()=>get('.file-settings').textContent.includes('信任'),'不可信项目拒绝')
  work.trustByWorkspaceId.group=true;fail='files';show().click()
  await until(()=>get('.file-settings').textContent.includes('文件页断开') && !show().disabled,'刷新失败')
  check(!show().checked && !hooks.size && !observers,'失败清理')
  fail='';refuse=true;show().click()
  await until(()=>get('.file-settings').textContent.includes('保存失败'),'存储回退')
  check(!show().checked && !marked().length && !observers && !hooks.size,'储存失败恢复原文件树')
  refuse=false;show().click()
  await until(()=>marked().length===6 && show().checked && !cache().disabled,'五个忽略项和依赖目录可见')
  check([...marked()].every(row=>row.title==='Git 已忽略') && !native.textContent.includes('.git'),'准确标记并排除内部目录')
  check(![...folders].some(el=>!el.getClientRects().length),'手动目录可见')
  const count=requests('repositories').length
  get('.repo-toggle').click()
  check(get('.repo-list').getBoundingClientRect().bottom<=get('.repo-toggle').getBoundingClientRect().top,'仓库列表在当前仓上方')
  check(root().querySelectorAll('.repos :checked').length===1,'唯一选仓')
  get('label[for=git-repo-1]').click()
  await until(()=>get('.trigger').textContent.includes('main') && get('.repo-list')?.hidden,'失败仓切换到有效仓')
  check(prefs.get('repo-group')===a && requests('repositories').length===count && selected===cwd && marked().length===6,'切仓保留文件根且不重复扫描')
  click('Git 图谱');await until(()=>requests('history').at(-1)?.path===a,'图谱跟随切仓')
  click('关闭图谱');await until(()=>!get('dialog'),'关闭实际图谱');await open()
  click('提交与推送'); get('.check input').click();click('提交');await until(()=>get('.confirmation'),'真实提交预览')
  check(get('.confirmation').textContent.includes(a) && !get('.confirmation').textContent.includes('1.zip'),'确认只针对选中仓库')
  click('取消');await until(()=>requests('discard').length===1,'撤销确认')
  const cancelled=requests('discard')[0], prepared=requests('commit')[0]
  check(cancelled.viewer && cancelled.viewer===prepared.viewer && cancelled.order===prepared.order && cancelled.confirm,'按当前窗口与请求撤销')
  pendingCommit=Promise.withResolvers();click('提交');await until(()=>requests('commit').length===2,'开始第二次准备')
  get('.trigger').click();get('.trigger').click()
  pendingCommit.resolve({status:200,body:JSON.stringify({value:{confirm:'stale',title:'提交',detail:'迟到确认'}})})
  await until(()=>!get('.content').inert,'关闭重开完成')
  check(!get('.confirmation') && requests('discard').some(req=>req.order===requests('commit')[1].order && !req.confirm),'关闭重开不展示旧确认')
  await until(()=>get('.repo-toggle'),'重新加载概览')
  click('关闭');await sleep(50)
  search('测试文件夹');await until(()=>find('A/测试文件夹'),'搜空目录')
  find('A/测试文件夹').click();await until(()=>tree.expanded['A/测试文件夹'],'定位空目录')
  search('例子');await until(()=>find('A/社区插件目录/例子.txt'),'未展开目录的文件')
  check(find('A/work/例子.md') && find('A/build/例子.txt') && !find('A/node_modules/例子.js'),'缓存默认过滤保留普通目录')
  find('A/社区插件目录/例子.txt').click();await until(()=>preview.value==='A/社区插件目录/例子.txt','原始预览')
  await open();gear();cache().click();await until(()=>cache().checked,'开启缓存')
  search('例子');await until(()=>find('A/node_modules/例子.js'),'恢复依赖结果')
  const late=delayed=Promise.withResolvers();search('晚');await until(()=>late.signal,'延迟搜索')
  delayed=null;search('.zip');await until(()=>find('A/3.zip'),'搜索 ZIP')
  late.resolve({items:[]});await sleep(50);check(late.signal.aborted && find('A/1.zip'),'迟到查询不覆盖')
  find('A/1.zip').click();await until(()=>preview.value==='A/1.zip','点击 ZIP 走原预览')
  truncated=true;pane.querySelector('button').click()
  await until(()=>pane.innerText.includes('仅显示部分') && marked().length>=6 && !native.textContent.includes('3.zip'),'原生刷新和截断提示')
  search('3.zip');await until(()=>find('A/3.zip'),'截断外结果')
  find('A/3.zip').click();await until(()=>preview.value==='A/3.zip','截断外仍可定位文件')
  fail='ignored';search('普通.txt')
  await until(()=>pane.innerText.includes('搜索失败') && getComputedStyle(pane.querySelector('.fts-body')).display!=='none','运行中断线恢复原搜索')
  fail='skip';search('例子.txt')
  await until(()=>pane.innerText.includes('搜索失败') && getComputedStyle(pane.querySelector('.fts-body')).display!=='none','全部判定失效也要恢复原搜索')
  fail='';search('');truncated=false;show().click();await until(()=>!show().checked && !observers && !hooks.size,'关闭恢复')
  check(!marked().length && !native.textContent.includes('测试文件夹') && !native.textContent.includes('3.zip') && tree.expanded.A && preview.value==='A/3.zip','关闭保留展开和预览')
  show().click();await until(()=>show().checked && marked().length>=6,'重新显示')
  selected=extra;load(extra);action('selectFileTreeRoot')
  await until(()=>marked().length===6 && requests('ignored').at(-1).root===extra,'切附加文件根')
  check(prefs.get('repo-group')===a && !tree.children.A.some(item=>item.name==='1.zip'),'恢复旧根，Git 仓库独立')
  native.querySelector('[data-file-path="批量"]').click()
  await until(()=>native.querySelectorAll('[data-file-path^="批量/"][data-git-ignored]').length===135,'大目录完整分批')
  check(requests('ignored').some(req=>req.paths.length===128) && requests('ignored').every(req=>req.paths.length<=128 && new Blob([JSON.stringify(req)]).size<61440),'分批上限')
  work.trustByWorkspaceId.group=false; workChanged()
  await until(()=>!marked().length && !pane.querySelector('.git-file-results'),'撤回信任后清理文件增强')
  work.trustByWorkspaceId.group=true; workChanged()
  await until(()=>marked().length===141,'恢复信任后保留展开')
  native.querySelector('[data-file-path="批量"]').click()
  sessions.activeSessionId='session_zero';work.activeWorkspaceId='zero';selected=empty
  const previous=root();await until(()=>root()!==previous && get('.trigger') && marked().length===0,'换会话恢复')
  get('.trigger').click();await until(()=>get('output').value.includes('没有可用'),'零仓库可识别')
  load('.');action('commitFileTreeChildren')
  gear();await until(()=>!show().disabled && show().checked && !cache().checked && !cache().disabled,'普通目录默认开启且缓存独立默认关')
  await sleep(60)
  check(marked().length===0 && !get('.file-settings').textContent.includes('失败') && native.textContent.includes('plain.txt') && native.textContent.includes('run.log') && !native.querySelector('[data-file-path="run.log"][data-git-ignored]'),'未 git init 时正常浏览不报错且无忽略标记')
  check((await (await fetch('/git',{method:'POST',headers:{'x-fixture':'local'},body:JSON.stringify({action:'testInitRepo'})})).json()).value===true,'在普通目录执行 git init')
  pane.querySelector('button').click()
  await until(()=>marked().length===4,'git init 后无需重开即识别忽略项')
  check(native.textContent.includes('run.log') && native.textContent.includes('日志.log') && native.textContent.includes('缓存目录') && !native.textContent.includes('.git'),'git init 后显示忽略文件')
  search('log');await until(()=>find('run.log')?.dataset.gitIgnored!==undefined && !!find('日志.log'),'普通目录忽略文件可搜索')
  search('pkg');await until(()=>pane.querySelector('.git-file-results')?.textContent.includes('没有匹配'),'缓存搜索默认关闭')
  check(!find('node_modules/pkg.js'),'node_modules 默认不出现在搜索结果')
  search('缓存目录');await until(()=>find('缓存目录')?.dataset.gitIgnored!==undefined,'忽略目录本身可搜到')
  check(!find('node_modules/pkg.js'),'node_modules 默认不出现在搜索结果')
  search('');show().click();await until(()=>!show().checked && !marked().length && !observers && !hooks.size,'普通目录手动关闭')
  dispose();await sleep(60)
  check(!observers && !hooks.size && !workHooks.size && !marked().length,'重新激活前清理')
  activate(ctx)
  await until(()=>get('.trigger'),'重新激活工具栏')
  get('.trigger').click();await until(()=>get('.file-settings'),'重新激活打开浮层')
  if (get('#git-file-settings')?.hidden) gear()
  await until(()=>show() && !show().disabled && !show().checked && !marked().length,'重新激活后保留手动关闭持久化')
  sessions.activeSessionId=sid;work.activeWorkspaceId='group';selected=extra;load(extra);action('selectFileTreeRoot')
  await until(()=>marked().length===6 && get('.trigger').textContent.includes('main'),'按项目记忆选仓和文件开关')
  await open();gear();check(cache().checked,'记忆缓存开关')
  dispose();await sleep(60)
  check(!observers && !hooks.size && !workHooks.size && !marked().length && !pane.querySelector('.git-file-results'),'停用清理')
  activate(ctx);await until(()=>marked().length===6 && get('.trigger'),'重新启用')
  await open();gear();get('.repo-toggle').click()
  await until(()=>!get('.repo-list').textContent.includes('正在读取'),'三仓摘要')
  check(!errors.length,errors.join(','));result.textContent='PASS'
}
run().catch(e=>{result.textContent=e.stack || e.message}).finally(()=>fetch('/done'))
