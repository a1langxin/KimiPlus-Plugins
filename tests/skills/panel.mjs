const app = document.querySelector('#app')
const builtin = {name:'write-goal', source:'builtin', description:'编写目标'}
const project = {name:'demo', source:'project', description:'本项目技能'}
const pluginSkill = {name:'sample:review', source:'extra', path:'C:/test/plugin/SKILL.md'}
const local = {name:'local', original:'C:/test/.agents/skills/local/SKILL.md', enabled:true, group:'我的技能 · .agents'}
const calls = []
const session = {id:'s', workspaceId:'w'}
const sessions = {activeSessionId:'s', sessions:[session]}
const work = {
  storedActiveWorkspaceId:'w', workspaces:[{id:'w'}, {id:'remote',hostId:'other'}],
  trustByWorkspaceId:{w:true, remote:true}, workspaceIdForSession:s=>s.workspaceId,
  sessionBelongsToWorkspace:(s,id)=>s.workspaceId===id,
}
const models = {
  skillsByWorkspace:{}, skillsBySession:{},
  async loadSkillsForWorkspace(id) {
    calls.push('workspace:'+id)
    if (this.fail) return false
    this.skillsByWorkspace[id]=[builtin,project,pluginSkill,{...local,source:'user',path:local.original}]
    return true
  },
  async loadSkillsForSession(id) { calls.push('session:'+id); return true },
  invalidateSkillsForWorkspace(id) { delete this.skillsByWorkspace[id] },
}
const pinia = {_s:new Map([['kimi.workspaces',work],['kimi.sessions',sessions],['kimi.models',models]])}
app.__vue_app__={config:{globalProperties:{$pinia:pinia}}}
const api = {
  async listPlugins() { return [{id:'sample',skillCount:1,enabled:true,managed:true}, {id:'empty',skillCount:0}] },
  async getPluginInfo(id) {
    calls.push('plugin:'+id)
    return {skills:[{name:'review',description:'插件技能'}]}
  },
  setPluginEnabled() { throw Error('不应修改插件状态') },
}
globalThis.testHost = {pinia,api}
const link = document.createElement('link')
link.rel='modulepreload'
link.href='/assets/renamed-desktop.js'
document.head.append(link)
const {setApi}=await import(link.href)

function check(ok, reason) { if (!ok) throw Error(reason) }
export default async function run(activate) {
  app.style.cssText='width:630px;height:680px;border:1px solid #ddd'
  let panel
  activate({
    ui:{theme:()=>({scheme:'light'})},
    rightPanel:{mount(opts){panel=opts; return {dispose(){}}}},
    entry:{add:()=>({dispose(){}})},onDispose:fn=>window.addEventListener('pagehide',fn,{once:true}),
    core:{request:async()=>({items:[{name:'skills-local',usable:true}]})},
    net:{async fetch(url,options){
      const action=JSON.parse(options.body).action
      check(action==='initialize'||action==='list','意外本机操作')
      const value=action==='initialize'?'1.8.0':{items:[local],warnings:[]}
      return {status:200,body:JSON.stringify({value})}
    }},
  })
  const unmount=panel.render(app)
  let root=app.firstElementChild.shadowRoot
  const get=selector=>root.querySelector(selector)
  const notice=()=>get('output').textContent
  const names=()=>Array.from(root.querySelectorAll('article summary span'),x=>x.textContent).sort().join(',')
  async function loaded() {
    for (let i=0;i<150 && get('main').inert;i++) await new Promise(resolve=>setTimeout(resolve,10))
    check(!get('main').inert,'等待加载超时')
  }
  const refresh=async()=>{get('header button').click();await loaded()}
  await loaded()
  check(names()==='demo,local,sample:review,write-goal' && !notice(),`技能来源缺失或重复：${names()} / ${notice()}`)
  check(calls.includes('plugin:sample') && !calls.includes('plugin:empty'),'插件详情按需读取')
  const filter=get('select')
  function select(value){filter.value=value;filter.dispatchEvent(new Event('change'))}
  select('Kimi 内置');check(names()==='write-goal','内置筛选')
  select('插件');check(names()==='sample:review','插件筛选')
  select('全部');await refresh()
  check(calls.includes('session:s'),'刷新当前会话')
  calls.length=0
  work.trustByWorkspaceId.w=false
  await refresh()
  check(names()==='local,sample:review' && notice().includes('信任'),'未信任时仅展示本机和插件')
  work.trustByWorkspaceId.w=true
  work.storedActiveWorkspaceId=session.workspaceId='remote'
  await refresh()
  check(names()==='local,sample:review' && !calls.some(x=>/^(session|workspace):/.test(x)),'远程和未信任项目不发起技能请求')
  work.storedActiveWorkspaceId=session.workspaceId='w'
  setApi(null)
  await refresh()
  check(names()==='demo,local,sample:review,write-goal' && notice().includes('插件管理接口'),'管理接口缺失时仍显示项目已加载的插件')
  setApi({...api, setPluginEnabled:undefined, listPlugins:async()=>[{id:'sample',skillCount:1,enabled:true}]})
  await refresh()
  check(names().includes('sample:review') && [...root.querySelectorAll('h3')].some(h=>h.innerText.includes('插件') && h.innerText.includes('只读')) && !get('h3 button'),'只有读取能力时保留插件列表')
  setApi({...api, listPlugins:async()=>[{id:'sample',skillCount:1,enabled:true}]})
  await refresh()
  check(get('h3 button')?.textContent==='停用插件','完整能力恢复时显示插件管理按钮')
  setApi(api)
  for (const [name,store] of [...pinia._s]) {
    pinia._s.delete(name)
    pinia._s.set('renamed.'+name,store)
  }
  await refresh()
  check(names()==='demo,local,sample:review,write-goal' && !notice(),'状态仓库改名后按能力识别')
  check(!globalThis.testHost.unexpected,'不能试调用无关导出')
  link.remove()
  await refresh()
  check(names().includes('write-goal') && notice().includes('插件管理接口'),'完整入口消失时仅使用项目列表')
  document.head.append(link)
  const load=models.loadSkillsForWorkspace
  delete models.loadSkillsForWorkspace
  models.skillsBySession.s=[builtin,project]
  await refresh()
  check(names()==='demo,local,sample:review,write-goal' && notice().includes('会话'),'项目接口变动时读取本会话列表')
  models.loadSkillsForWorkspace=load
  models.skillsBySession={}
  models.fail=true
  await refresh()
  check(notice().includes('刷新失败') && names()==='local,sample:review','项目读取失败不影响其他来源')
  models.fail=false
  unmount()
  check(!app.children.length,'面板清理')
  panel.render(app)
  root=app.firstElementChild.shadowRoot
  await loaded()
  check(names()==='demo,local,sample:review,write-goal','重新打开技能面板')
}
