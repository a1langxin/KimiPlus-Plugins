// Exercise the real renderer in an isolated browser, with in-memory host services only.
const app = document.querySelector('#app')
const id = 'studio/demo'
const backup = 'model-5474186ed00bd5adc85b698af847751014a5e26910f0e6cd89b2509f26be9c8b'
const original = {
  capabilities: ['tool_use', 'dynamically_loaded_tools', 'thinking', 'custom_v1'],
  supportEfforts: ['low', 'future'], defaultEffort: 'low',
}
const sample = {
  providers: {studio: {type: 'openai'}, lab: {type: 'openai_responses'}},
  models: {
    [id]: {providerId: 'studio', model: 'demo', displayName: '示例模型', capabilities: original.capabilities,
      support_efforts: original.supportEfforts, default_effort: 'low'},
    'lab/vision': {provider: 'lab', model: 'Vision', overrides: {
      capabilities: ['image_in', 'thinking'], supportEfforts: ['high', 'max'], defaultEffort: 'max',
    }},
    'studio/text': {model: 'Text'},
    'hidden/builtin': {provider: 'managed:system', model: 'Hidden'},
  },
  thinking: {effort: 'high'},
}

function check(ok, reason) { if (!ok) throw Error(reason) }
function equal(actual, expected, reason) {
  check(JSON.stringify(actual) === JSON.stringify(expected), `${reason} / 实际值 ${JSON.stringify(actual)}`)
}
async function until(test, reason) {
  for (let attempt = 0; attempt < 150; attempt++) {
    if (test()) return
    await new Promise(resolve => setTimeout(resolve, 12))
  }
  throw Error(reason + ' / ' + (app.firstElementChild?.shadowRoot?.querySelector('output')?.textContent || ''))
}
function click(root, name) {
  const button = [...root.querySelectorAll('button')].find(b => b.textContent === name)
  check(button && !button.disabled && button.getClientRects().length, `找不到可用按钮 ${name}`)
  button.click()
}

function openPanel(activate, options = {}) {
  const state = {
    data: structuredClone(sample), storage: new Map(), events: [], confirmations: [],
    saves: [], calls: [], errors: [], accepted: true, version: '1.8.0', ...options,
  }
  const cleanup = []
  let unmount, panel, menu, theme
  const unexpected = message => { state.errors.push(message); throw Error(message) }
  window.confirm = text => { state.confirmations.push(text); return state.accepted }
  const ctx = {
    ui: {
      theme: () => ({scheme: 'light'}),
      onThemeChange(fn) { theme = fn; return {dispose() { theme = null }} },
    },
    rightPanel: {mount(opts) {
      panel = opts
      return {
        open() { unmount = panel.render(app) },
        dispose() { unmount(); panel = null },
      }
    }},
    entry: {add(opts) { menu = opts; return {dispose() { menu = null }} }},
    onDispose(fn) { cleanup.push(fn) },
    storage: {
      async get(key) {
        state.events.push('backup.get')
        if (state.failBackup) throw Error('模拟备份失败')
        return structuredClone(state.storage.get(key))
      },
      async set(key, value) {
        state.events.push('backup.set')
        state.storage.set(key, structuredClone(value))
      },
    },
    core: {async request(action, params) {
      state.events.push(action)
      if (action === 'credentials.list') return {items: [{name: 'models-local', stored: true, usable: !state.locked}]}
      if (action === 'config.get') {
        if (state.failRead) throw Error('模拟读取失败')
        if (state.waitRead) await state.waitRead.promise
        return structuredClone(state.data)
      }
      if (action === 'config.save') {
        state.saves.push(structuredClone(params))
        if (state.failWrite) throw Error('模拟写入失败')
        if (!state.ignoreWrite) {
          const model = state.data.models[id]
          model.overrides = {...model.overrides, ...params.patch.models[id].overrides}
        }
        return {}
      }
      unexpected('意外宿主请求 ' + action)
    }},
    net: {async fetch(url, options, {signal}) {
      state.signal = signal
      if (url !== 'http://127.0.0.1:48177/v1/models' || options.method !== 'POST' ||
          options.credential !== 'models-local' || options.headers['Content-Type'] !== 'application/json') {
        unexpected('模型管理本机接口契约变化')
      }
      const body = JSON.parse(options.body)
      state.calls.push(body)
      const reply = value => ({status: 200, body: JSON.stringify({value})})
      if (body.action === 'initialize') return reply(state.version)
      if (body.action === 'status') return reply({enabled: false, available: true,
        embedded: {requested: !!state.requested, service: 'unavailable'}})
      if (body.action === 'desktopCheck') return reply({state: state.comparison || 'baseline'})
      if (body.action === 'embeddedIntent') {
        if (state.intentError) return {status: 200, body: JSON.stringify({error: '模拟意向保存失败'})}
        state.requested = body.value
        return reply({enabled: false, available: true, embedded: {requested: body.value, service: 'unavailable'}})
      }
      unexpected('意外本机操作 ' + body.action)
    }},
  }
  activate(ctx)
  check(panel.title === '模型管理' && panel.width === 410 && menu.id === 'open' && menu.title === panel.title, '入口注册')
  menu.open()
  const host = app.querySelector('[data-ekdp-owned]')
  const root = host.shadowRoot
  check(host.lang === 'zh-CN' && host.style.colorScheme === 'light', '初始语言与主题')
  theme({scheme: 'dark'})
  check(host.style.colorScheme === 'dark', '暗色主题')
  theme({scheme: 'light'})
  const find = selector => root.querySelector(selector)
  const status = () => find('output').textContent
  function close() {
    cleanup.forEach(fn => fn())
    check(!panel && !menu && !theme && !host.isConnected && (!state.signal || state.signal.aborted), '停用后移除面板与订阅并终止请求')
    equal(state.errors, [], '未预期的宿主操作')
  }
  return {root, find, state, close, status, field: name => find(`[name="${name}"]`)}
}

async function checkEditor(activate) {
  const {root, find, state, status, field, close} = openPanel(activate)
  await until(() => find('article') && !field('embedded-intent').disabled, '等待初次加载')
  equal([...root.querySelectorAll('main summary')].map(node => node.textContent), ['studio · 2', 'lab · 1'], '按供应商分组且隐藏托管模型')
  check(find('article strong').textContent === 'low' && find('article').textContent.includes('Chat · 未接入'), '兼容旧格式档位与协议提示')
  const search = value => {
    field('query').value = value
    field('query').dispatchEvent(new Event('input'))
  }
  search('  ViSiOn ')
  check(root.querySelectorAll('article').length === 1 && find('article strong').textContent === 'max' &&
    find('article').textContent.includes('Responses · 两项能力未同时声明'), '大小写搜索和覆盖配置')
  search('hidden')
  check(find('main p').textContent === '没有匹配的模型。', '空搜索结果')
  search('示例')
  click(root, '编辑')
  check(!field('query').getClientRects().length && root.activeElement === field('image_in'), '进入编辑后隐藏查询并聚焦')
  const def = field('defaultEffort')
  check(field('future').checked && def.value === 'low' && def.required, '保留未知思考档位')
  field('thinking').click()
  check(!field('future').checked && !field('low').checked && def.disabled && !def.required, '关闭思考清空档位')
  field('always_thinking').click()
  check(field('thinking').checked, '始终思考联动')
  field('thinking').click()
  field('max').click()
  check(!field('always_thinking').checked && field('thinking').checked && !def.disabled && !def.validity.valid, '选档后须选择默认值')
  click(root, '保存修改')
  check(!find('form').inert && !state.confirmations.length, '表单阻止缺少默认值的提交')
  click(root, '取消')
  check(field('query').getClientRects().length && field('query').value === '示例' && !state.saves.length, '取消保留过滤条件')

  click(root, '编辑')
  click(root, '恢复首次配置')
  await until(() => status() === '尚无本插件保存的首次配置。', '无备份提示')
  click(root, '保存修改')
  await until(() => status() === '当前设置与目标一致。', '无差异不写入')
  check(!state.confirmations.length && !state.storage.size, '无差异不确认和备份')
  field('tool_use').click()
  field('image_in').click()
  state.accepted = false
  click(root, '保存修改')
  await until(() => state.confirmations.length === 1 && !find('form').inert, '取消保存')
  check(state.confirmations[0].includes('关闭工具调用可能影响编辑和命令执行。') &&
    !state.storage.size && !state.saves.length, '关闭工具调用须警示，拒绝后无写入')
  state.accepted = true
  state.events.length = 0
  click(root, '保存修改')
  check(find('form').inert, '请求进行中禁用表单')
  await until(() => status() === '已保存并核对。全局思考强度可能覆盖模型默认值。', '写入后提示全局覆盖')
  equal(state.events, ['backup.get', 'backup.set', 'config.get', 'config.save', 'config.get'], '备份、并发核对、保存和回读顺序')
  equal(state.storage.get(backup), original, '首次备份键和内容')
  const changed = ['dynamically_loaded_tools', 'thinking', 'custom_v1', 'image_in']
  equal(state.saves, [{patch: {models: {[id]: {overrides: {capabilities: changed}}}}}], '只写能力差异且保留未知项')
  click(root, '编辑')
  field('max').click()
  field('defaultEffort').value = 'max'
  click(root, '保存修改')
  await until(() => !find('form') && find('article strong').textContent === 'max', '再次修改默认档位')
  equal(state.saves[1], {patch: {models: {[id]: {overrides: {supportEfforts: ['low', 'max', 'future'], defaultEffort: 'max'}}}}}, '思考强度差量写入')
  click(root, '编辑')
  click(root, '恢复首次配置')
  await until(() => status().startsWith('已恢复并核对。'), '恢复并回读')
  equal(state.saves[2], {patch: {models: {[id]: {overrides: original}}}}, '恢复原始能力和档位')
  check(state.events.filter(e => e === 'backup.set').length === 1 && state.confirmations.at(-1).startsWith('恢复首次配置'), '备份不被后续保存覆盖')
  close()
}

async function checkConflicts(activate) {
  const {root, state, find, field, status, close} = openPanel(activate, {failRead: true, locked: true})
  await until(() => status().startsWith('读取失败') && find('.dynamic .error'), '配置与公共核心分别显示错误')
  check(find('.dynamic .error').textContent.includes('解锁') && !state.calls.length, '锁定时不调用公共核心')
  state.failRead = false
  click(root, '刷新')
  await until(() => find('article'), '核心离线仍能独立操作模型')
  click(root, '编辑')
  field('video_in').click()
  async function failure(message, expectedWrites) {
    click(root, '保存修改')
    await until(() => !find('form')?.inert && status().startsWith(message), message)
    check(find('output').className === 'error' && field('video_in').checked && state.saves.length === expectedWrites,
      '失败后保留编辑状态并核对写入次数')
  }
  state.failBackup = true
  await failure('无法核对配置或保留备份', 0)
  state.failBackup = false
  const model = state.data.models[id]
  model.displayName = '另一个窗口'
  await failure('配置有警告或已被其他窗口修改', 0)
  model.displayName = sample.models[id].displayName
  state.data.warnings = ['模拟警告']
  await failure('配置有警告或已被其他窗口修改', 0)
  state.data.warnings = []
  state.failWrite = true
  await failure('写入结果未确认', 1)
  state.failWrite = false
  state.ignoreWrite = true
  await failure('写入结果未确认', 2)
  state.waitRead = Promise.withResolvers()
  click(root, '保存修改')
  await until(() => status() === '正在核对模型配置…', '等待写入前检查')
  close()
  state.waitRead.resolve()
  await new Promise(resolve => setTimeout(resolve, 0))
  check(state.saves.length === 2, '面板已关闭时不继续写入')
}

async function checkStatus(activate) {
  const legacy = openPanel(activate, {version: '1.5.9', data: {models: {}}})
  await until(() => legacy.find('.dynamic .error') && legacy.find('main p'), '旧核心与空列表')
  check(legacy.find('.dynamic .error').textContent.includes('仍可独立编辑模型。') &&
    legacy.field('embedded-intent').disabled && legacy.find('main p').textContent.includes('添加自定义模型'), '旧版核心提示和空列表引导')
  equal(legacy.state.calls, [{action: 'initialize'}], '旧版不发送状态查询')
  legacy.close()

  const {root, state, find, field, close} = openPanel(activate, {comparison: 'changed'})
  const intent = field('embedded-intent')
  await until(() => !intent.disabled && !find('.version-check').hidden, '显示版本变动提醒')
  const help = find('[aria-label="模型能力说明"]'), tip = find('.explanation')
  check(help.dataset.tone === 'bad' && !tip.getClientRects().length, '版本变动标注在圆点，默认收起说明')
  const center = el => { const rect = el.getBoundingClientRect(); return rect.y + rect.height/2 }
  app.style.width = '640px'
  const height = find('header').offsetHeight
  check(height < 56 && [find('header b'),intent,find('.embedded-summary span'),find('header > button:last-child')].every(el =>
    Math.abs(center(el)-center(find('.health'))) < 2), '截图宽度下标题、开关、连接状态和操作同一行')
  help.click()
  check(tip.matches(':popover-open') && tip.innerText.includes('官方安装版有变化') && tip.innerText.includes('接入详情') &&
    tip.innerText.includes('使用官方内置后端') && height === find('header').offsetHeight, '说明浮层不挤占模型列表')
  find('.explanation summary').click()
  check(tip.innerText.includes('仅保存意向'), '接入详情仍可查看')
  help.click()
  check(!tip.matches(':popover-open'), '再次点击圆点关闭')
  app.style.width = '410px'
  check(find('header').offsetHeight < 92 && find('header').scrollWidth === find('header').clientWidth, '窄栏紧凑换行')
  equal(state.calls, [{action: 'initialize'}, {action: 'status'}, {action: 'desktopCheck', refresh: false}], '启动与面板共用初始化')
  check(find('.version-check').textContent.includes('未自动切换或更新') && find('.backup').hidden, '不自动切换')
  click(root, '官方内置 ▾')
  check(find('.health').getAttribute('aria-expanded') === 'true' && !find('.backup').hidden, '展开状态详情')
  state.intentError = true
  intent.click()
  await until(() => !intent.disabled && find('.dynamic .error')?.textContent === '模拟意向保存失败', '意向写入失败提示')
  check(!intent.checked, '失败后恢复勾选状态')
  state.intentError = false
  intent.click()
  await until(() => !intent.disabled && intent.checked, '模拟成功回包')
  equal(state.calls.slice(-2), [{action: 'initialize'}, {action: 'embeddedIntent', value: true}], '连接失效后重连并只提交意向')
  state.comparison = 'baseline'
  click(root, '刷新')
  await until(() => find('.version-check').textContent.includes('一致'), '刷新重新核对')
  equal(state.calls.at(-1), {action: 'desktopCheck', refresh: true}, '手动刷新强制核对')
  check(!state.saves.length, '状态操作不写模型配置')
  close()
}

export default async function run(activate) {
  app.style.cssText = 'width:410px;height:700px;border:1px solid #ddd'
  sessionStorage.setItem('kimi-desktop-embedded-server', '1')
  const data = structuredClone(sample)
  data.models[id] = {model:'demo',displayName:'子代理 · studio/demo · medium',supportEfforts:['low'],defaultEffort:'low',
    overrides:{display_name:'我的新名称',capabilities:['image_in'],support_efforts:['high'],default_effort:'high'}}
  const panel = openPanel(activate, {data})
  await until(() => panel.find('article'), '读取生效模型配置')
  equal(panel.find('article b').textContent, '我的新名称', '显示覆盖后的名称')
  panel.field('query').value = '新名称'
  panel.field('query').dispatchEvent(new Event('input'))
  check(panel.find('article strong')?.textContent === 'high' && panel.find('article').textContent.includes('图片输入'), '按生效名称搜索并读取覆盖能力')
  const sync = () => window.dispatchEvent(new CustomEvent('ekd:config-saved', {detail:{source:'kimicode-plus.agent-config'}}))
  data.models[id].overrides.default_effort = 'max'
  data.models[id].overrides.support_efforts = ['high', 'max']
  sync()
  await until(() => panel.find('article strong')?.textContent === 'max', '同步子代理模型池保存的强度')
  click(panel.root, '编辑')
  panel.field('video_in').click()
  delete data.models[id]
  window.dispatchEvent(new Event('ekd:official-config-changed'))
  await new Promise(requestAnimationFrame)
  check(panel.field('video_in')?.checked, '外部变更不能丢掉未保存的编辑')
  click(panel.root, '取消')
  await until(() => panel.find('main p')?.textContent.includes('没有匹配'), '退出编辑后刷新已删除模型')
  data.models[id] = sample.models[id]
  panel.field('query').value = ''
  window.dispatchEvent(new Event('ekd:official-config-changed'))
  const rebuilt = () => [...panel.root.querySelectorAll('article b')].filter(el => el.title === id)
  await until(() => rebuilt().length === 1 && rebuilt()[0].textContent === '示例模型', '刷新重建后的模型')
  check(!panel.root.textContent.includes('我的新名称'), '删除后重建不能残留旧模型名称')
  panel.close()
  const calls = panel.state.events.length
  sync()
  await new Promise(requestAnimationFrame)
  equal(panel.state.events.length, calls, '关闭后停止配置订阅')
  const notifications = []
  const onSave = e => notifications.push(e.detail.source)
  window.addEventListener('ekd:config-saved', onSave)
  await checkEditor(activate)
  window.removeEventListener('ekd:config-saved', onSave)
  equal(notifications, Array(3).fill('kimipp.models'), '仅在真实保存并核对后通知模型池')
  await checkConflicts(activate)
  await checkStatus(activate)
  app.style.width = '640px'
  const {find, field, state} = openPanel(activate, {comparison: 'changed'})
  await until(() => !field('embedded-intent').disabled && find('article'), '重新打开面板')
  check(find('main').getBoundingClientRect().height > 300 && find('article').getBoundingClientRect().width > 350, '列表可见')
  equal(state.errors, [], '未预期的宿主操作')
}
