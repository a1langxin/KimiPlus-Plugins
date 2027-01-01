const app = document.querySelector('#app')
const errors = []
addEventListener('error', e => errors.push(e.message))
addEventListener('unhandledrejection', e => errors.push(String(e.reason)))
function check(ok, why) { if (!ok) throw Error(why) }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const labels = () => [...document.querySelectorAll('[data-kipp-gallery] figcaption span')].map(el => el.textContent).join(' | ')
async function until(test, why, limit = 220) {
  for (let i = 0; i < limit; i++) {
    if (test()) return
    await sleep(15)
  }
  throw Error(`${why} / 标签: ${labels()} / 错误: ${errors.join('; ')}`)
}
const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

function paint(w, h, draw) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  draw(canvas.getContext('2d'), w, h)
  return canvas.toDataURL('image/png')
}
const red = paint(3, 2, (g, w, h) => { g.fillStyle = '#d9534f'; g.fillRect(0, 0, w, h) })
const blue = paint(5, 4, (g, w, h) => { g.fillStyle = '#3f7fd6'; g.fillRect(0, 0, w, h) })
function scene(w, h, stops, seed) {
  return paint(w, h, g => {
    const gradient = g.createLinearGradient(0, 0, w, h)
    for (const [at, color] of stops) gradient.addColorStop(at, color)
    g.fillStyle = gradient
    g.fillRect(0, 0, w, h)
    let x = seed
    for (let i = 0; i < 24; i++) {
      x = (x * 1664525 + 1013904223) >>> 0
      g.fillStyle = `rgba(255,255,255,${((x >>> 24) % 46 + 16) / 255})`
      g.beginPath()
      g.arc((x >>> 8) % w, (x >>> 16) % h, 8 + (x % 38), 0, Math.PI * 2)
      g.fill()
    }
  })
}
const art = scene(360, 220, [[0, '#ff9a62'], [0.52, '#b552c9'], [1, '#3d6df2']], 11)
const soft = scene(240, 160, [[0, '#184d47'], [0.55, '#2f9e8f'], [1, '#f2c14e']], 29)
check(art.length > 1200 && soft.length > 600, '本地图片样本大小')

const files = {
  'images/wide.png': { data: art },
  'images/final.png': { data: art },
  'images/detail.png': { data: soft },
  'images/one.png': { data: red },
  'images/two.png': { data: blue },
  'images/map.png': { data: red },
  'images/solo.png': { data: red },
  'images/raw.png': { utf8: 'not an image' },
  'images/logo.svg': { utf8: '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="8"><rect width="12" height="8" fill="#5796ed"/></svg>' },
}
let active = 'session-1'
const sessions = {
  sessions: [{ id: 'session-1', cwd: 'C:/work/demo' }, { id: 'session-2', cwd: 'C:/work/other' }],
  activeSessionId: 'session-1',
}
const workspaces = { activeWorkspaceId: 'ws-1', isLocalWorkspace: true, trustByWorkspaceId: { 'ws-1': true } }
const pinia = { _s: new Map([['kimi.workspaces', workspaces], ['kimi.sessions', sessions]]) }
app.__vue_app__ = { config: { globalProperties: { $pinia: pinia } } }

const rows = { value: [] }
const calls = []
let gate = null
const fail = new Set()
const truncated = new Set()
const media = { 'file-7': blue, 'file-final': red }
const api = {
  async readFile(id, opts) {
    calls.push({ type: 'read', id, opts, session: sessions.activeSessionId })
    if (gate && gate.path === opts.path) await gate.promise
    if (fail.has(opts.path)) throw Error('模拟读取失败')
    if (truncated.has(opts.path)) return { truncated: true, encoding: 'base64', content: '' }
    const file = files[opts.path]
    if (!file) throw Error('缺少测试文件 ' + opts.path)
    if (file.utf8 !== undefined) return { encoding: 'utf8', content: file.utf8 }
    return { encoding: 'base64', content: file.data.split(',')[1] }
  },
  getSessionMediaUrl(id, file) {
    calls.push({ type: 'media', id, file })
    return media[file]
  },
  revealFile(id, opts) {
    calls.push({ type: 'reveal', id, opts })
    return true
  },
}

globalThis.testHost = { pinia, turns: rows, api, resolveImageUrl: url => url }
const link = document.createElement('link')
link.rel = 'modulepreload'
link.href = '/assets/renamed-desktop.js'
document.head.append(link)

function context() {
  const ctx = { activeSessionId: () => active, onDispose(fn) { ctx.dispose = fn } }
  return ctx
}
function makeTurn({ id, sessionId = 'session-1', user = false, html = '', text, tools }) {
  const el = document.createElement('div')
  el.className = user ? 'u-bub' : 'a-msg'
  el.dataset.turnId = id
  const md = document.createElement('div')
  md.className = 'md'
  md.innerHTML = html
  el.append(md)
  if (!user) {
    const footer = document.createElement('div')
    footer.className = 'a-msg-ft'
    el.append(footer)
  }
  rows.value.push({ id, sessionId, text, tools })
  app.append(el)
  return el
}
const figures = scope => [...scope.querySelectorAll('[data-kipp-gallery] figure')]
const label = fig => fig.querySelector('figcaption span')?.textContent
const captionButtons = fig => [...fig.querySelectorAll('figcaption button')].map(b => b.textContent)
const figureBy = (scope, text) => figures(scope).find(fig => label(fig) === text)
async function clearTurns() {
  app.replaceChildren()
  rows.value.length = 0
  await until(() => document.querySelectorAll('[data-kipp-gallery]').length === 0, '清理旧回合')
}
async function poke() {
  const marker = document.createElement('i')
  marker.hidden = true
  document.body.append(marker)
  marker.remove()
  await frames()
}
function splitMarkup(alt, dataUrl) {
  const comma = dataUrl.indexOf(',') + 1
  const lead = `![${alt}](${dataUrl.slice(0, comma)}${dataUrl.slice(comma, comma + 16)}`
  const rest = dataUrl.slice(comma + 16).match(/.{1,48}/g).join('\n    ')
  const markup = `<p class="split"><span class="image-node-container">${lead}</span><span>${rest})</span></p>`
  check(markup.replace(/<[^>]+>/g, '').length >= 1024, '拆分 Base64 长度')
  return markup
}

function click(scope, title) {
  const button = [...scope.querySelectorAll('button')].find(el => el.textContent === title)
  check(button && !button.disabled, `缺少可用按钮 ${title}`)
  button.click()
}
const reads = () => calls.filter(c => c.type === 'read').map(c => c.opts.path)

async function checkGallery() {
  const turn = makeTurn({id: 'local', html: `
    <p><a href="file:///C:/work/demo/images/one.png">第一张</a></p>
    <p>./images/one.png</p><p data-file-path="images/two.png">第二张</p>
    <p>https://example.invalid/pic.jpg</p><p>../outside.png</p>
    <div class="md-code-wrap"><code>images/ignored.png</code></div>`})
  await until(() => figureBy(turn, '3 × 2 · one.png') && figureBy(turn, '5 × 4 · two.png'), '两张本地图片')
  const [first, second, remote] = figures(turn)
  check(figures(turn).length === 3 && reads().join() === 'images/one.png,images/two.png', '本地行去重和排除范围')
  check(captionButtons(remote).join() === '加载 example.invalid' && !remote.querySelector('img'), '远程图片须等待点击')
  check(first.querySelector('img').referrerPolicy === 'no-referrer', '图片来源策略')
  check(captionButtons(first).join() === '复制,保存,目录', '本地图片操作')
  click(first, '目录')
  await until(() => label(first) === 'one.png', '目录反馈')
  const revealed = calls.at(-1)
  check(revealed.type === 'reveal' && revealed.id === active && revealed.opts.path === 'images/one.png', '目录请求')
  click(first, '保存')
  await until(() => calls.at(-1)?.type === 'download', '保存请求')
  check(calls.at(-1).name === 'one.png' && calls.at(-1).url === red, '保存名称和内容')
  click(first, '复制')
  await until(() => label(first) === '已复制', '复制成功')
  check(calls.at(-1).png.type === 'image/png' && calls.at(-1).png.size > 0, '复制 PNG 内容')
  click(second, '复制')
  await until(() => label(second) === '复制失败，请使用原图', '复制失败反馈')

  first.querySelector('.kipp-picture').click()
  const dialog = document.querySelector('dialog.kipp-viewer[open]')
  check(dialog && dialog.getBoundingClientRect().width > 800, '放大查看对话框')
  const status = () => dialog.querySelector('output').textContent
  check(status() === '1 / 2 · one.png · 100%', '查看器只列已加载的图片')
  click(dialog, '放大')
  check(status().endsWith('125%'), '放大')
  click(dialog, '上一张')
  check(status() === '2 / 2 · two.png · 100%', '循环翻页并复位')
  dialog.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight'}))
  check(status() === '1 / 2 · one.png · 100%', '键盘翻页')
  dialog.querySelector('section').dispatchEvent(new WheelEvent('wheel', {deltaY: 1}))
  check(status().endsWith('88%'), '滚轮缩放')
  click(dialog, '复位')
  check(status().endsWith('100%'), '缩放复位')
  click(dialog, '关闭')
  await until(() => !dialog.isConnected, '关闭并移除对话框')
  turn.querySelector('[data-file-path]').remove()
  await until(() => !second.isConnected, '消息改写移除旧图')
  check(first.isConnected && reads().length === 2, '保留未变图片且不重复读取')
}

async function checkFallbacks() {
  fail.add('images/solo.png')
  truncated.add('images/map.png')
  const turn = makeTurn({id: 'fail', html: `
    <p>images/solo.png</p><p>images/map.png</p><p>images/raw.png</p><p>images/logo.svg</p>`})
  await until(() => figureBy(turn, '未能预览 · solo.png') && figureBy(turn, '图片超过 10 MiB') &&
    figureBy(turn, '图片格式不可用') && figureBy(turn, '12 × 8 · logo.svg'), '失败提示与 SVG')
  const broken = figureBy(turn, '未能预览 · solo.png')
  fail.delete('images/solo.png')
  click(broken, '重试')
  await until(() => label(broken) === '3 × 2 · solo.png', '原卡片重试')
  check(!captionButtons(broken).includes('重试') && figures(turn).length === 4, '重试后不重复挂载')
  truncated.clear()
  await clearTurns()

  fail.add('images/wide.png')
  const before = reads().length
  const mixed = makeTurn({id: 'mixed', text: '![图示](images/wide.png)',
    html: `<p>![图示](${art})</p>`, tools: [
      {status: 'ok', media: [{type: 'image', path: 'images/map.png', fileId: 'file-7'},
        {type: 'image', sessionId: 'session-2', fileId: 'file-final'}]},
      {status: 'ok', resultText: JSON.stringify({structuredContent: {outputFiles: ['images/detail.png']}})},
      {status: 'failed', media: {type: 'image', path: 'images/two.png'}},
    ]})
  await until(() => figureBy(mixed, '360 × 220 · wide.png'), '原图不可用时使用回答中的内嵌图')
  check(figures(mixed).length === 1 && mixed.querySelector('p').hasAttribute('data-kipp-folded'), '只展示正文内嵌图')
  check(reads().slice(before).join()==='images/wide.png' && !calls.some(c=>c.type==='media'), '工具图片和输出文件不触发读取')
  check(!mixed.querySelector(':scope > [data-kipp-gallery]'), '工具图不追加到回答尾部')
  fail.clear()
}

async function checkLifecycle(ctx) {
  workspaces.trustByWorkspaceId['ws-1'] = false
  const before = reads().length
  const turn = makeTurn({id: 'scope', html: '<p>images/one.png</p>'})
  await until(() => figureBy(turn, '仅预览受信任的本机项目'), '未信任项目提示')
  check(reads().length === before, '未信任项目不读取本地图片')
  sessions.sessions[0].host_id = 'remote'
  workspaces.trustByWorkspaceId['ws-1'] = true
  await poke()
  check(reads().length === before, '远程会话不读取本地图片')
  delete sessions.sessions[0].host_id
  gate = {path: 'images/one.png', ...Promise.withResolvers()}
  await poke()
  await until(() => reads().length > before && figureBy(turn, '加载图片中…'), '等待异步读取')
  const stale = figures(turn)[0]
  sessions.activeSessionId = active = 'session-2'
  await poke()
  await until(() => !stale.isConnected, '会话切换清空旧图')
  gate.resolve()
  gate = null
  const fresh = makeTurn({id: 'new', sessionId: active, html: `<p>${blue}</p>`})
  await until(() => figureBy(fresh, '5 × 4 · 内嵌图片'), '新会话内嵌图')
  check(!figures(turn).length && !stale.querySelector('img'), '旧读取结果不回填')
  fresh.querySelector('.kipp-picture').click()
  check(document.querySelector('dialog[open]') && fresh.querySelector('[data-kipp-folded]'), '停用前的展示状态')
  ctx.dispose()
  check(!document.querySelector('dialog,[data-kipp-gallery],[data-kipp-folded],[data-kipp-resolving]'), '停用清理并恢复文字')
  fresh.querySelector('p').textContent = 'images/one.png'
  await frames()
  check(!figures(fresh).length && reads().length === before + 1, '停用后不再监听消息')
  sessions.activeSessionId = active = 'session-1'
}

async function checkAnswerOnly() {
  const before = reads().length
  const user = makeTurn({id:'user',user:true,html:'<p>images/one.png</p>'})
  const tool = {status:'ok',name:'Read',media:{kind:'image',path:'images/map.png',fileId:'file-7'}}
  const process = makeTurn({id:'process',tools:[tool],html:'<p>检查完成</p>'})
  process.insertAdjacentHTML('afterbegin',`<div class="gt-body"><pre>images/detail.png</pre>
    <a href="images/one.png">过程图</a><div class="md"><p>images/two.png</p></div></div>`)
  const text='![过程](images/map.png)'
  const answer='![成品](images/final.png)'
  const turn=makeTurn({id:'blocks',text:text+'\n'+answer,tools:[tool]})
  const row=rows.value.at(-1)
  row.blocks=[{kind:'text',text},{kind:'tool',tool},{kind:'text',text:answer,streaming:true}]
  row.daemonTurnState='running'
  turn.querySelector('.md').outerHTML=`<div class="block-list">
    <div data-history-key="text-0"><div class="msg" data-block-key="text-0"><div class="md"><p>images/map.png</p></div></div></div>
    <div data-history-key="tool-1"><div class="ekd-side-strip"><button class="st-thumb">缩略图</button></div></div>
    <div data-history-key="text-2"><div class="msg" data-block-key="text-2"><div class="md"><p>images/final.png</p></div></div></div></div>`
  const strip=turn.querySelector('.ekd-side-strip')
  await frames(); await frames()
  check(reads().length===before && !figures(app).length,'用户消息、工具行、进行中回复不预览')
  row.daemonTurnState='completed'
  row.blocks[2].streaming=false
  turn.querySelector('.a-msg-ft').textContent='完成'
  await until(()=>figureBy(turn,'360 × 220 · final.png'),'最后一段未标记 final 的正式回复')
  check(figures(turn).length===1 && reads().slice(before).join()==='images/final.png','折叠过程和未挂载的图片引用不进入画廊')
  check(!figures(user).length && !figures(process).length && strip.isConnected,'保留上游缩略图，不追加过程卡片')
  row.blocks[2].final=true
  row.blocks.push({kind:'notification'})
  turn.querySelector('.a-msg-ft').textContent='已完成'
  await frames()
  check(figureBy(turn,'360 × 220 · final.png') && reads().length===before+1,'显式 final 后有通知仍复用成品图')
  row.blocks[2]={kind:'tool',tool}
  turn.querySelector('[data-history-key="text-2"]').remove()
  await until(()=>!figures(turn).length,'只有过程说明和工具结果时不回退到过程图')
  check(reads().length===before+1 && !calls.some(c=>c.type==='media'),'过程图片零读取')
  const step = turn.querySelector('[data-block-key="text-0"] .md')
  rows.value.pop()
  step.innerHTML=splitMarkup('过程',art)
  await frames(); await frames()
  check(!figures(turn).length && !turn.innerText.includes('base64,'),'缺回合记录时，过程编码不展开、不生成失败卡')
  await clearTurns()
}

async function checkDesktop19(activate) {
  link.href = '/assets/current-desktop.js'
  const ctx = context()
  const sample = document.createElement('canvas').toDataURL('image/webp')
  const file = 'images/cat.webp'
  files[file] = {data:sample}
  const local = {async readFile(id, opts) {
    return {content:(opts.path===file?sample:blue).split(',')[1],encoding:'base64',isBinary:true,mime:'application/octet-stream'}
  }}
  const read = local.readFile
  api.deviceApi = () => local
  globalThis.testHost.active = () => active
  let checks = 0
  ctx.activeSessionId = () => { checks++; return active }
  activate(ctx)
  const probe = makeTurn({id:'ready',html:'<p>images/one.png</p>'})
  await until(()=>figureBy(probe,'3 × 2 · one.png'),'新版接口挂载')
  await clearTurns()
  await checkAnswerOnly()
  const opts = {path:file,length:10*1024*1024,allowExternalSymlinks:true}
  const start = reads().length
  const result = await local.readFile(active,opts)
  check(result.mime==='image/webp' && result.content===sample.split(',')[1], '通用二进制图片须先恢复 MIME 再交给 Markdown')
  check((await local.readFile(active,{...opts,path:'images/other.webp'})).mime==='application/octet-stream','扩展名和内容不匹配不得改写')
  const native = URL.createObjectURL(new Blob([Uint8Array.from(atob(result.content),c=>c.charCodeAt(0))], {type:result.mime}))
  const text = `![小猫](${file})`
  const tool = {status:'ok',name:'mcp__plugin-kimi-oil-ui_oil__oil_ui_image',
    media:{kind:'image',fileId:'file-7',sessionId:active},resultText:JSON.stringify({outputFiles:['C:/work/demo/'+file]})}
  const turn = makeTurn({id:'cat',text,tools:[tool],html:`<p><span class="image-node-container"><img alt="小猫" src="${native}"></span></p><ul><li>保存路径：<code>${file}</code></li></ul>`})
  await until(()=>figureBy(turn, '300 × 150 · cat.webp'),'复用宿主已加载图片')
  check(figures(turn).length===1 && figures(turn)[0].querySelector('img').src===native && reads().length===start, '相同路径不重复读图')
  check(turn.querySelector('.image-node-container').getBoundingClientRect().height===0,'单图只显示一次')
  const count = checks
  for (let i=0;i<100;i++) {
    const el = document.createElement('i'); app.append(el); el.remove(); await Promise.resolve()
  }
  await sleep(800)
  check(checks===count, '无关 DOM 和闲置时不轮询会话')
  const reveals = calls.filter(c=>c.type==='reveal').length
  workspaces.trustByWorkspaceId['ws-1'] = false
  click(figures(turn)[0],'目录')
  check(calls.filter(c=>c.type==='reveal').length===reveals,'撤销信任后立即阻断操作')
  check((await local.readFile(active,opts)).mime==='application/octet-stream','未信任时保持宿主结果')
  workspaces.trustByWorkspaceId['ws-1'] = true
  await clearTurns()
  URL.revokeObjectURL(native)
  const split = makeTurn({id:'split',text,html: splitMarkup('小猫',art.replace('image/png','application/octet-stream'))})
  await until(()=>figureBy(split,'300 × 150 · cat.webp'),'恢复早于插件挂载的拆分标记')
  check(split.querySelector('p').hasAttribute('data-kipp-folded'),'恢复拆分时不显示编码')
  await clearTurns()
  const a = makeTurn({id:'same1',html:`<p>${file}</p>`})
  const b = makeTurn({id:'same2',html:`<p><code>${file}</code></p>`,tools:[tool]})
  await until(()=>figureBy(a,'300 × 150 · cat.webp') && figureBy(b,'300 × 150 · cat.webp'), '两条正式回复都能预览同一文件')
  check(reads().length===start+2,'同一批挂载中，同路径只读取一次')
  files[file] = {data:blue}
  const newer = makeTurn({id:'newer',html:`<p>${file}</p>`})
  await until(()=>figureBy(newer,'5 × 4 · cat.webp'),'覆盖同名图片后新消息重新读取')
  await clearTurns()
  fail.add(file)
  const broken = makeTurn({id:'old',text,html:splitMarkup('小猫',art)})
  await until(()=>figureBy(broken,'未能预览 · cat.webp'),'旧消息图片丢失')
  check(!broken.innerText.includes('base64,') && broken.innerText.includes('重试'),'失败时保留重试并收起编码')
  fail.clear()
  click(broken,'重试')
  await until(()=>figureBy(broken,'5 × 4 · cat.webp'),'旧消息原图重试')
  await clearTurns()
  const lost = makeTurn({id:'lost',html:splitMarkup('小猫',art)})
  await until(()=>figureBy(lost,'找不到原图 · 小猫'),'原始路径丢失时显示占位')
  check(!lost.innerText.includes('base64,'),'未取到原始路径时也不展开编码')
  rows.value.at(-1).text=text
  click(lost,'重试')
  await until(()=>figureBy(lost,'5 × 4 · cat.webp'),'原始路径恢复后重新取图')
  await clearTurns()
  const large = scene(1200,900,[[0,'#267'],[1,'#db9']],53)
  check(large.length>65536,'大尺寸图片测试样本')
  const raw = makeTurn({id:'big',html:`<p>${large}</p>`})
  await until(()=>figureBy(raw,'1200 × 900 · 内嵌图片'),'大图解码')
  const url = figures(raw)[0].querySelector('img').src
  if (Uint8Array.fromBase64) check(url.startsWith('blob:'),'大图使用短地址')
  await clearTurns()
  await frames()
  if (url.startsWith('blob:')) {
    const img = new Image(); img.src = url
    check(await img.decode().then(()=>false,()=>true),'回收消息时撤销短地址')
  }
  const orphan = makeTurn({id:'orphan',sessionId:'session-2',text,html:splitMarkup('小猫',art)})
  const beforeOrphan = reads().length
  await until(()=>figureBy(orphan,'找不到原图 · 小猫'),'没有当前会话记录时保留紧凑提示')
  const extra=context()
  activate(extra)
  await until(()=>figureBy(orphan,'找不到原图 · 小猫'),'热重载旧消息')
  ctx.dispose()
  check(figures(orphan).length===1 && !orphan.innerText.includes('base64,') && reads().length===beforeOrphan,'热重载保留折叠且不读取其他会话')
  check(local.readFile!==read, '第二个实例仍有图片类型适配')
  extra.dispose()
  check(local.readFile===read, '停用时还原本机实例')
  delete api.deviceApi
  link.href = '/assets/renamed-desktop.js'
  await clearTurns()
}

export default async function run(activate) {
  // Intercept native writes in this disposable page. Never use the system clipboard or download folder.
  HTMLAnchorElement.prototype.click = function () {
    calls.push({type: 'download', name: this.download, url: this.href})
  }
  Object.defineProperty(navigator, 'clipboard', {value: {async write([item]) {
    if (calls.some(c => c.type === 'copy')) throw Error('模拟剪贴板拒绝')
    calls.push({type: 'copy', png: await item.getType('image/png')})
  }}})
  const ctx = context()
  activate(ctx)
  await checkGallery()
  await clearTurns()
  await checkFallbacks()
  await clearTurns()
  await checkLifecycle(ctx)
  await clearTurns()

  link.remove()
  const fallback = context()
  activate(fallback)
  const pending = makeTurn({id:'pending-history'})
  pending.innerHTML='<div class="block-list"><div data-history-key="text-0"><div class="msg" data-block-key="text-0"><div class="md"><p>images/map.png</p></div></div></div><div data-history-key="tool-1">工具结果</div></div>'
  const embed = makeTurn({id:'embed', html:`<p>${blue}</p>`})
  await until(() => figureBy(embed, '5 × 4 · 内嵌图片'), '桌面入口缺失时仍可预览内嵌图')
  check(!figures(pending).length,'缺会话接口时不能将过程段当成正式回答')
  fallback.dispose()
  await clearTurns()
  document.head.append(link)
  await checkDesktop19(activate)
  delete workspaces.activeWorkspaceId
  delete workspaces.isLocalWorkspace
  workspaces.workspaces = [{id:'ws-1'}]
  sessions.sessions[0].workspaceId = 'ws-1'
  pinia._s = new Map([['projects', workspaces], ['chats', sessions]])
  activate(context())
  const final = makeTurn({id: 'final', text: '![全图](images/final.png)',
    html: `<h3>图片预览</h3>${splitMarkup('全图', art)}<p>images/detail.png</p>`})
  await until(() => figureBy(final, '360 × 220 · final.png') && figureBy(final, '240 × 160 · detail.png'), '重新启用与拆分的图片标记')
  check(final.querySelector('.split').hasAttribute('data-kipp-folded') && !final.querySelector('[data-kipp-resolving]'), '加载完成后折叠拆分文字')
  check(figures(final).length === 2 && figures(final).every(f => f.getBoundingClientRect().height > 100), '预览实际可见')
  // Check outside the mock so the plugin's normal read-error handling cannot swallow an assertion.
  for (const {id, opts, session} of calls.filter(c => c.type === 'read')) {
    check(id === session, 'readFile 会话标识')
    check(opts.length === 10 * 1024 * 1024 && opts.allowExternalSymlinks === false, 'readFile 参数')
    check(Object.hasOwn(files, opts.path), '意外读取 ' + opts.path)
  }
  check(!globalThis.testHost.unexpected, '不能试调用无关导出')
}
