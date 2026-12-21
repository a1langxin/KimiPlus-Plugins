import {activate as budgetPlugin,updateHookRules} from '/budget.js'

export default async function exercise(activate) {
  const app=document.querySelector('#app')
  app.style.cssText='display:flex;gap:32px;height:690px'
  const check=(ok,msg)=>{if (!ok) throw Error(msg)}
  const wait=async (fn,msg)=>{
    for(let i=0;i<100;i++) {
      if (fn()) return
      await new Promise(resolve=>setTimeout(resolve,10))
    }
    throw Error(msg)
  }
  const keep={event:'Stop',command:'echo personal'}
  const original=updateHookRules([keep],{},true)
  let hooks=original,writes=0,offline=false,command,opens=0,available=true
  const native={id:'demo',name:'示例',enabled:true,hooks:[keep,{event:'PostToolUse',command:'echo demo'}]}
  const ctx={ui:{theme:()=>({scheme:'light'})},onDispose(){},entry:{add(){return {dispose(){}}}},
    core:{request(action,p){
      if(action==='credentials.list')return {items:[{name:'hooks-local',usable:true}]}
      if(action==='config.get')return {hooks}
      check(action==='config.save','unexpected action')
      writes++
      hooks=p.patch.hooks
    }},net:{fetch(url,opts){
      if (offline) throw Error('offline')
      const action=JSON.parse(opts.body).action
      const value=action==='initialize'?'1.10.0':action==='check'?hooks:{groups:[native]}
      return {status:200,body:JSON.stringify({value})}
    }},commands:{
      async register(name,opts){command={name,pluginId:'kimipp.token-budget-reminder',run:opts.run}},
      async list(){return available?[command]:[]},
      async invoke(name){check(command.name===name,'错误的命令');return command.run()}
    }}
  await budgetPlugin({...ctx,rightPanel:{mount(){return {open(){opens++}}}}})
  function mount(dark=false) {
    const slot=document.createElement('div')
    slot.style.cssText='width:420px;flex:none;'+(dark?'color:#eceff4;background:#212327':'background:white')
    app.append(slot)
    const state=new Map()
    let close,dispose,open
    activate({...ctx,ui:{theme:()=>({scheme:dark?'dark':'light'})},onDispose:fn=>dispose=fn,
      entry:{add(opts){open=opts.open;return {dispose(){}}}},
      storage:{get:key=>state.get(key),set:(key,next)=>state.set(key,structuredClone(next))},
      rightPanel:{mount(opts){return {open(){close=opts.render(slot)},dispose(){close()}}}}})
    open()
    const root=slot.firstElementChild.shadowRoot
    return {slot,dispose,root,state,$:s=>root.querySelector(s),all:s=>[...root.querySelectorAll(s)]}
  }
  const {slot,$,all,dispose,state}=mount()
  const toggle=()=>$('.bundle + .switch')
  const loaded=()=>toggle() && !$('.shell').inert
  await wait(loaded,'面板未加载')
  check(all('.switch').length===2 && all('.bundle').length===2 && !$('details').open,'默认应为两组与一条个人规则')
  check($('header').textContent.includes('共 3 项') && $('summary').textContent.includes('1500 万'),'分组计数或预算')
  const search=term=>{const field=$('input');field.value=term;field.dispatchEvent(new Event('input'))}
  search('PreCompact')
  check(all('.bundle').length===1 && $('details').open && all('article').length===5,'按事件搜索显示整组')
  toggle().click()
  await wait(()=>loaded() && toggle().getAttribute('aria-checked')==='false','整组暂停')
  check(writes===1 && hooks.length===1 && hooks[0]===keep,'筛选状态下误写其他钩子')
  toggle().click()
  await wait(()=>loaded() && toggle().getAttribute('aria-checked')==='true','恢复整组')
  check(writes===2 && JSON.stringify(original)===JSON.stringify(hooks),'恢复顺序或设置错误')
  offline=true
  toggle().click()
  await wait(()=>$('output.error'),'离线时应提示失败')
  check(writes===2 && toggle().getAttribute('aria-checked')==='true','离线时应保持状态')
  offline=false
  $('summary').click()
  check($('details').open && all('.state').length===5,'展开所有事件')
  available=false
  $('footer button').click()
  await wait(()=>$('output').textContent.includes('可打开'),'旧版手动打开提示')
  available=true
  $('footer button').click()
  await wait(()=>opens===1,'跨插件打开设置')
  search('示例')
  check(!toggle() && all('article').length===2 && $('details').open,'原生插件应只读')
  $('.inspect').click()
  check($('pre').textContent==='echo personal' && !$('form'),'只读详情')
  $('footer button').click()
  search('personal')
  $('article.item .rule').click()
  check($('#command').value==='echo personal','个人规则应可编辑')
  all('footer button').find(b=>b.textContent==='取消').click()
  search('')
  slot.style.width='320px'
  check($('main').scrollWidth<=$('main').clientWidth,'窄屏溢出')
  const press=text=>{
    const btn=all('button').find(el=>el.textContent===text)
    check(btn,`没有按钮 ${text}`);btn.click()
  }
  const first={event:'PreCompact',command:'node first.js'}, second={event:'Stop',command:'node second.js'}
  hooks=[first,keep,second]
  press('刷新')
  await wait(()=>all('article.item').length===3,'个人列表未加载')
  press('分组')
  $('#group-name').value='备份助手'
  const choices=all('.choice input')
  choices[0].click();choices[2].click();press('保存分组')
  await wait(()=>$('summary')?.textContent.includes('备份助手'),'手动归组')
  check(writes===2,'归组不应该写入钩子')
  press('刷新')
  await wait(()=>loaded() && $('summary').textContent.includes('备份助手'),'重开未保留分组')
  toggle().click()
  await wait(()=>loaded() && toggle().getAttribute('aria-checked')==='false','自定义组停用')
  check(hooks.length===1 && hooks[0]===keep,'自定义组误改其他命令')
  toggle().click()
  await wait(()=>loaded() && toggle().getAttribute('aria-checked')==='true','自定义组启用')
  check(hooks[0].command===first.command && hooks[2].command===second.command,'自定义组顺序')
  $('summary').click();$('.bundle .rule').click()
  $('#event').value='Stop';$('#command').value=keep.command
  press('保存')
  await wait(()=>$('output').textContent.includes('相同规则已存在'),'手动组不应吞入其他相同规则')
  check(writes===4,'分组冲突应阻止写入')
  $('#event').value=first.event;$('#command').value='node first-edited.js'
  press('保存')
  await wait(()=>loaded() && hooks[0].command==='node first-edited.js','编辑规则丢失所属分组')
  if (!$('details').open) $('summary').click()
  press('编辑分组');press('解散分组')
  await wait(()=>all('article.item').length===3,'解散后未恢复为个人钩子')
  check(writes===5,'解散不应该写入配置')
  state.set('manual-hook-groups-v1',[])
  press('刷新')
  await wait(()=>$('main .error')?.textContent.includes('分组读取失败'),'分组记录错误未提示')
  check(all('main .error').length===1 && !toggle(),'分组损坏时不应误报配置读取失败或允许写入')
  state.delete('manual-hook-groups-v1')
  hooks=[first,second].map(rule=>({...rule,event:'Stop',command:rule.command+' --kimipp-plugin=demo.backup'}))
  press('刷新')
  await wait(()=>loaded() && $('summary').textContent.includes('2 条规则'),'同一事件多命令应按规则计数')
  $('summary').click()
  check(all('details[open] code').length===2,'相同事件的不同规则应显示命令')
  dispose()
  check(!slot.firstChild,'未释放面板')
  slot.remove()
  hooks=[...original.slice(0,5),{event:'SessionStart',command:'node start.js --kimipp-plugin=demo.backup'},{event:'Stop',command:'node stop.js --kimipp-plugin=demo.backup'}]
  const light=mount(),dark=mount(true)
  await wait(()=>light.$('summary') && dark.$('summary'),'截图面板未加载')
  dark.$('summary').click()
  check(dark.$('details').open && !light.$('details').open,'展开状态未隔离')
}
