export default async function exercise(activate) {
  const app = document.querySelector('#app')
  app.style.cssText = 'width:420px;height:680px'
  let open, dispose, close, saved, fail, theme, hooks, count = 0
  const syncCalls = []
  const check = (ok, message) => { if (!ok) throw Error(message) }
  const wait = () => new Promise(resolve => setTimeout(resolve, 20))
  activate({
    entry:{add(opts){open = opts.open; return {dispose(){count++}}}},
    rightPanel:{mount(opts){return {open(){close = opts.render(app)}, dispose(){close();count++}}}},
    ui:{theme:()=>({scheme:'light'}),onThemeChange(fn){theme = fn;return {dispose(){count++}}}},
    onDispose(fn){dispose = fn},
    storage:{get:()=>saved,set(_,value){if (fail === 'storage') throw Error('存储失败');saved = value}},
    net:{async fetch(url,opts){
      check(url.endsWith('/v1/token-budget') && opts.credential === 'token-budget-local','核心通道错误')
      if (fail === 'offline') throw Error('offline')
      const input = JSON.parse(opts.body)
      if (input.action === 'sync-agents') {
        syncCalls.push(input)
        if (fail === 'sync-agents') return {status:200,body:JSON.stringify({error:'AGENTS.md 标记块写入失败'})}
        return {status:200,body:JSON.stringify({value:{synced:input.systemPromptBudget}})}
      }
      const value = input.action === 'initialize' ? '1.11.0' : {ready:true,latest:{budget:5000,remaining:4000,updated:Date.now(),agents:2}}
      return {status:200,body:JSON.stringify({value})}
    }},
    core:{request(action, params){
      if (action === 'credentials.list') return {items:[{name:'token-budget-local',usable:true}]}
      if (action === 'config.get') return {hooks}
      check(action === 'config.save', '请求超出范围')
      if (fail === 'write') throw Error('拒绝保存')
      hooks = params.patch.hooks
    }},
  })
  const $ = selector => app.firstElementChild.shadowRoot.querySelector(selector)
  open()
  await wait()
  check($('#budget').value === '15000000' && $('#delta').value === '5000' && $('#stop').hidden && $('#sys').checked, '初始状态或常驻默认未勾选')
  check($('#delta-hint').textContent.includes('默认 5000') && $('#mid').parentElement.nextElementSibling.textContent.includes('2000 字'), '提示文案')
  $('#budget').value = '-10'
  $('.primary').click()
  await wait()
  check(!hooks && !$('#budget').validity.valid, '非法输入写入了配置')
  $('#budget').value = '5000'
  $('#delta').value = '0'
  $('#hint').click()
  $('.primary').click()
  await wait()
  check(hooks?.length === 4 && !$('#stop').hidden, '首次启用失败')
  check(syncCalls.at(-1)?.systemPromptBudget === true && syncCalls.at(-1)?.budget === 5000, '启用未同步 AGENTS.md 常驻标签')
  close()
  saved = undefined
  open()
  await wait()
  check($('#budget').value === '5000' && $('#delta').value === '0' && !$('#hint').checked && $('#sys').checked, '未能从实际规则恢复设置或 storage 读取常驻开关')
  check($('progress').value === 1000 && $('progress').max === 5000 && $('#recent').textContent.includes('4,000'), '最近用量')
  fail = 'offline'
  $('#refresh').click()
  await wait()
  check($('output').textContent.includes('更新公共核心.vbs') && $('form').hidden && hooks.length === 4, '核心离线恢复提示')
  fail = null
  $('#refresh').click()
  await wait()
  fail = 'write'
  $('#stop').click()
  await wait()
  check($('output').textContent.includes('拒绝保存') && !$('#stop').hidden && hooks.length === 4, '失败状态')
  fail = 'storage'
  $('#mid').click()
  $('.primary').click()
  await wait()
  check(hooks.length === 1 && $('#delta').disabled && $('output').textContent.includes('存储权限'), '只提示开场或存储故障反馈')
  fail = null
  $('#stop').click()
  await wait()
  check(hooks.length === 0 && $('#stop').hidden, '预备停用失败')
  fail = 'sync-agents'
  $('#sys').checked = false
  $('.primary').click()
  await wait()
  check($('output').textContent.includes('AGENTS.md 标记块写入失败'), '常驻同步失败未显式报错')
  check(saved.systemPromptBudget !== false && hooks.length === 0, '同步失败后不应保存关闭状态或启用钩子')
  fail = null
  $('.primary').click()
  await wait()
  check(saved.systemPromptBudget === false && syncCalls.at(-1).systemPromptBudget === false, '关闭常驻未保存并同步')
  $('#sys').checked = true
  $('.primary').click()
  await wait()
  check(saved.systemPromptBudget === true && syncCalls.at(-1).systemPromptBudget === true && hooks.length === 1 && !$('#stop').hidden, '重新开启常驻未同步或未启用')
  $('#stop').click()
  await wait()
  check(hooks.length === 0 && $('#stop').hidden && syncCalls.at(-1).systemPromptBudget === false, '停用未清除 AGENTS.md 常驻标签')
  $('#refresh').click()
  await wait()
  check($('#budget').value === '5000' && !$('#mid').checked, '停用后设置丢失')
  theme({scheme:'dark'})
  check(app.firstElementChild.style.colorScheme === 'dark', '深色模式')
  app.style.width = '320px'
  check(app.firstElementChild.scrollWidth <= 320, '窄面板溢出')
  dispose()
  check(!app.firstElementChild && count === 4, '面板资源未释放')
  app.style.width = '420px'
  open()
  await wait()
}
