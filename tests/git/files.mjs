const {cwd,a,b,extra,empty,paths}=fixture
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
const sessions={activeSessionId:sid,sessions:[{id:sid,cwd,workspaceId:'group'},{id:'session_zero',cwd:empty,workspaceId:'zero'}]}
const session=()=>sessions.sessions.find(item=>item.id===sessions.activeSessionId)
let workChanged
const work={activeWorkspaceId:'group',trustByWorkspaceId:{group:true,zero:true},isLocalWorkspace:true,
  $subscribe(fn){workChanged=fn;return ()=>{workChanged=null}},
  sessionPanelRoots:s=>({root:s.cwd,roots:s.id===sid?[cwd,extra]:[empty]})}
let selected=cwd, refuse=false, fail='', dispose, observers=0, delayed, truncated=false
const base=()=>selected===cwd?'.':selected
const key=path=>base()==='.'?path || '.':path?base()+'/'+path:base()
const entries=()=>selected===empty?[]:selected===cwd?['A/','B/',...paths.map(p=>'A/'+p)]:paths
function entry(path) {
  const rel=path.replace(/\/$/,'')
  return {name:rel.split('/').at(-1),kind:path.endsWith('/')?'directory':'file',path:rel}
}
function children(path,all) {
  const prefix=path===base()?'':(base()==='.'?path:path.slice(base().length+1))+'/'
  return entries().filter(item=>item.startsWith(prefix) && item!==prefix && !item.slice(prefix.length).replace(/\/$/,'').includes('/'))
    .filter(item=>all || !/(测试文件夹|社区插件目录|node_modules|\.zip)/.test(item)).map(entry)
}
function action(name,...args) {for (const fn of hooks) fn({name,args,after:fn=>fn()})}
const tree={expanded:{A:true},loading:{},children:new Proxy({}, {set(obj,prop,val){obj[prop]=val;queueMicrotask(draw);return true}})}
const store={fileTreeBySession:{[sid]:tree},resolveFileTreeRoot:()=>selected,$onAction(fn){hooks.add(fn);return ()=>hooks.delete(fn)}}
function load(path) {
  tree.children[path]=children(path,false)
  action('commitFileTreeChildren',sid,'',0,path,tree.children[path])
}
function draw() {
  native.replaceChildren()
  function visit(path) {
    for (const item of tree.children[path] || []) {
      const row=document.createElement('div')
      row.tabIndex=0; row.className='tree-row';row.dataset.filePath=item.path;row.dataset.fileKind=item.kind==='file'?'file':'folder'
      const label=document.createElement('span');label.className='tree-name';label.textContent=item.name;row.append(label)
      row.onclick=()=>{
        if (item.kind==='file') preview.value=item.path
        else {
          const k=key(item.path);tree.expanded[k]=!tree.expanded[k]
          action('setFileTreeExpanded',sid,k,tree.expanded[k]);if (!tree.children[k]) load(k)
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
pane.querySelector('button').onclick=()=>{load(base());if (selected===cwd) load('A')}
input.oninput=()=>{native.hidden=!!input.value}
window.filePinia={_s:new Map([['kimi.workspaces',work],['kimi.sessions',sessions],['kimi.files',store]])}
app.__vue_app__={config:{globalProperties:{$pinia:window.filePinia}}}
window.fileApi={
  async listDirectory(id,params){
    check(id===sid && !params.allowExternalSymlinks && params.allowIgnoredGlobs[0]==='**','列表边界')
    if (fail==='files') throw Error('文件页断开')
    const items=children(params.path,true).filter(item=>!truncated || item.name!=='3.zip')
    return {items:[...items,entry('.git/')],truncated}
  },
  listWorkspaceDirectory(){throw Error('错误的工作区接口')},
  async suggestFilesAtRoots(roots,{query},{signal}) {
    check(roots.length===1 && roots[0]===selected,'搜索跟随文件根')
    if (delayed) {delayed.signal=signal;return delayed.promise}
    return {items:entries().filter(p=>p.includes(query)).map(entry),truncated}
  }
}
const preload=document.createElement('link');preload.rel='modulepreload';preload.href='/assets/desktop.js';document.head.append(preload)
window[Symbol.for('ekdp.dom-observer.v1')]={observe({target,...options},fn){
  const observer=new MutationObserver(fn);observer.observe(target,options);observers++
  return ()=>{observer.disconnect();observers--}
}}
let pendingCommit
const ctx={activeSessionId:()=>sessions.activeSessionId,ui:{mount(_,fn){return {dispose:fn(slot)}}},onDispose(fn){dispose=fn},
  storage:{async get(k){return prefs.get(k)},async set(k,v){if (!refuse) prefs.set(k,structuredClone(v))}},
  core:{async request(name){return name==='credentials.list'?{items:[{name:'git-local',usable:true}]}:{session:session()}}},
  net:{async fetch(_,init,{signal}){
    const req=JSON.parse(init.body);calls.push(req)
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
async function run() {
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(sources[0]),c=>c.charCodeAt(0))],{type:'text/javascript'}))
  const {activate}=await import(url);URL.revokeObjectURL(url)
  document.querySelector('.toolbar').style.marginTop='604px'
  activate(ctx);await until(()=>get('.trigger')?.textContent.includes('stable'),'手动仓优先')
  fail='overview';await open();check(get('output').value.includes('仓库不可读'),'首仓失败仍可设置')
  check(get('.repo-count').textContent==='2' && get('.repo-list').hidden,'三仓显示另外两个')
  gear();check(!show().checked && cache().disabled && marked().length===0,'默认关闭')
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
  const previous=root();await until(()=>root()!==previous && get('.trigger') && !observers && !hooks.size,'换会话恢复')
  get('.trigger').click();await until(()=>get('output').value.includes('没有可用'),'零仓库可识别')
  gear();check(!show().disabled && !show().checked,'零仓设置独立')
  sessions.activeSessionId=sid;work.activeWorkspaceId='group';selected=extra
  await until(()=>marked().length===6 && get('.trigger').textContent.includes('main'),'按项目记忆选仓和文件开关')
  await open();gear();check(cache().checked,'记忆缓存开关')
  dispose();await sleep(60)
  check(!observers && !hooks.size && !workChanged && !marked().length && !pane.querySelector('.git-file-results'),'停用清理')
  activate(ctx);await until(()=>marked().length===6 && get('.trigger'),'重新启用')
  await open();gear();get('.repo-toggle').click()
  await until(()=>!get('.repo-list').textContent.includes('正在读取'),'三仓摘要')
  check(!errors.length,errors.join(','));result.textContent='PASS'
}
run().catch(e=>{result.textContent=e.stack || e.message}).finally(()=>fetch('/done'))
