import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
import {fileFixture} from './file-fixture.mjs'

function browser() {
  const paths=[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean)
  const names=['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
  const path=process.env.GIT_PANEL_BROWSER || paths.flatMap(dir=>names.map(n=>join(dir,n))).find(existsSync)
  assert.ok(path && existsSync(path),'请设置 GIT_PANEL_BROWSER 指向 Chrome 或 Edge')
  return path
}

test('实际工具栏、图谱、提交确认、切换会话、设置和卸载',t=>run(t,'panel'))
test('设置右栏与设置页共用 Git 偏好，并释放隐藏和停用期间的异步表单',t=>run(t,'settings-panel'))
test('Git 清单声明共享设置入口、最低核心版本与侧栏权限',()=>{
  const read=name=>readFileSync(new URL('../../Git/'+name,import.meta.url),'utf8')
  const manifest=JSON.parse(read('plugin.json'))
  assert.equal(manifest.version,'2.6.0')
  assert.equal(manifest.minCoreVersion,'0.2.31')
  assert.deepEqual(manifest.entry,{renderer:'renderer.js',settings:'settings.js'})
  assert.deepEqual(manifest.capabilities,['ui:composer-toolbar','ui:settings','sessions:read','net:127.0.0.1','credentials:git-local','storage','ui:entry','ui:right-panel'])
  assert.match(read('assets/settings.mjs'),/export async function renderSettings/)
})
test('新版 Git 插件、临时仓库、桌面文件页联动和恢复',t=>run(t,'files'))
test('Git 文件页首批显示、预热和同项目跨会话复用',t=>run(t,'files',true))
test('无会话首次自动显示 Git 分支和变更数',t=>run(t,'files',false,'overview'))
test('无会话未打开 Git 浮层即显示侧栏忽略项',t=>run(t,'files',false,'sidebar'))
test('无会话冷启动没有历史选择时跟随宿主默认工作区',t=>run(t,'files',false,'cold'))
test('无会话冷启动已隐藏旧项目时跟随宿主可见工作区',t=>run(t,'files',false,'hidden'))
test('无会话关闭忽略项后文件页刷新仍重新发现仓库',t=>run(t,'files',false,'off-refresh'))

async function run(t,scenario,timing=false,workspace='') {
  const dir=mkdtempSync(join(tmpdir(),'git-ui-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100}))
  const image=join(dir,'git.png')
  const fixture=scenario==='files'?await fileFixture(dir):null
  const read=path=>readFileSync(new URL(path,import.meta.url))
  const assets=['renderer.js','settings.js'].map(name=>read('../../Git/'+name).toString('base64'))
  const shared=read('../../Git/assets/settings.mjs').toString('utf8')
  const page=`<!doctype html><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline' blob:">
    <style>body{margin:32px;background:#f4f5f6;color:#202124;font:14px system-ui}.toolbar,.toolbar-left,.toolbar-right{display:flex;align-items:center;gap:8px}.toolbar{justify-content:space-between;width:850px}aside{position:absolute;top:36px;right:48px;width:310px}</style>
    <div class="toolbar"><div class="toolbar-left"><button class="composer-attach">+</button><span class="ui-tip"><span class="perm-pill">完全自动</span></span><div class="mode-chips" hidden></div></div><div class="toolbar-right"><button class="model-pill">模型</button><button class="send">发送</button></div><div id="slot"></div></div>
    <aside></aside><output id="result" hidden></output>
    <img src="/hold" hidden><script type="module">const sources=${JSON.stringify(assets)}, settingsAsset=${JSON.stringify(shared)}, fixture=${JSON.stringify(fixture?.data)}, measureTiming=${timing}, workspaceMode=${JSON.stringify(workspace)};\n${read('./'+scenario+'.mjs')}</script>`
  // Hold the load event until native dialog and popover events have run on real frames.
  const finished=Promise.withResolvers()
  const server=createServer(async(req,res)=>{
    if (req.url==='/') return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(page)
    if (req.url==='/hold') {await finished.promise; return res.writeHead(204).end()}
    if (req.url==='/done') {finished.resolve();return res.writeHead(204).end()}
    if (fixture && req.url==='/assets/desktop.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end('export const pinia=window.filePinia,api=window.fileApi;')
    if (fixture && req.url==='/git' && req.method==='POST' && req.headers['x-fixture']==='local') {
      const parts=[]
      for await (const part of req) parts.push(part)
      const result=await fixture.request(JSON.parse(Buffer.concat(parts)))
      return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result))
    }
    res.writeHead(404).end()
  })
  t.after(()=>{finished.resolve();server.close()})
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const {stdout}=await promisify(execFile)(browser(),[
    '--headless','--disable-background-networking','--disable-component-update','--no-first-run','--no-default-browser-check',
    '--user-data-dir='+join(dir,'profile'),'--window-size=980,760','--force-device-scale-factor=1',
    '--dump-dom','--screenshot='+image,'http://127.0.0.1:'+server.address().port+'/'
  ],{timeout:35000,windowsHide:true,cwd:dir,maxBuffer:2*1024*1024})
  const result=stdout.match(/<output id="result"[^>]*>(.*?)<\/output>/s)?.[1]
  if (timing) t.diagnostic(stdout.match(/<output id="timings"[^>]*>(.*?)<\/output>/s)?.[1] || '未获得加载时序样本')
  assert.equal(result,'PASS',result || stdout.slice(0,450))
  const pixels=readFileSync(image)
  assert.equal(pixels.readUInt32BE(16),980)
  assert.equal(pixels.readUInt32BE(20),760)
  t.diagnostic('Git 面板截图 SHA-256: '+createHash('sha256').update(pixels).digest('hex'))
  const output=fixture?process.env.GIT_FILES_SCREENSHOT:process.env.GIT_PANEL_SCREENSHOT
  if (output) writeFileSync(output,pixels,{flag:'wx'})
  fixture?.verify()
}
