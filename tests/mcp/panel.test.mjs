import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
import {existsSync, readFileSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fixture, renderer} from './fixture.mjs'

function chromium() {
  const roots=[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean)
  const browsers=roots.flatMap(dir=>['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe'].map(p=>join(dir,p)))
  const path=process.env.MCP_TEST_BROWSER || browsers.find(existsSync)
  assert.ok(path && existsSync(path),'请将 MCP_TEST_BROWSER 指向本机 Chrome 或 Edge 可执行文件')
  return path
}

async function serve(t,store) {
  const page=`<!doctype html><meta charset="utf-8"><style>body{margin:0;display:flex;height:100vh}</style>
    <div id="app"></div><output id="result" hidden></output><script type="module" src="/panel.mjs"></script>`
  const assets=new Map([
    ['/', ['text/html',page]],
    ['/panel.mjs',['text/javascript',readFileSync(new URL('./panel.mjs',import.meta.url))]],
    ['/renderer.js',['text/javascript',renderer]],
    ['/assets/renamed-desktop.js',['text/javascript',readFileSync(new URL('../desktop.mjs',import.meta.url))]],
    ['/project',['application/json',JSON.stringify({cwd:store.cwd,sessionId:store.sessionId})]]
  ])
  const server=createServer(async(req,res)=>{
    const asset=assets.get(req.url)
    if (req.method==='GET' && asset) {
      res.writeHead(200,{'Content-Type':asset[0]+'; charset=utf-8','Content-Security-Policy':"default-src 'self'; script-src 'self' blob:; style-src 'unsafe-inline'"})
      return res.end(asset[1])
    }
    if (req.method!=='POST' || req.url!=='/mcp' || req.headers.origin!==origin || req.headers['content-type']!=='application/json') {
      return res.writeHead(404).end()
    }
    try {
      let text=''
      for await (const chunk of req.setEncoding('utf8')) text+=chunk
      const input=JSON.parse(text)
      const result=input.action==='initialize'?{value:'1.9.1'}:store.handle(input)
      res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(result))
    } catch(error) { res.writeHead(500).end(error.message) }
  })
  t.after(()=>server.close())
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const origin='http://127.0.0.1:'+server.address().port
  return origin
}

test('安装入口在真实浏览器执行：搜索、编辑、持久化、冲突、探测、换会话和卸载',async t=>{
  const store=fixture(t), url='https://example.invalid/mcp'
  writeFileSync(store.user,JSON.stringify({meta:13,mcpServers:{alpha:{url,headers:{x:'sample'},custom:7},same:{url}}}))
  const project={scope:'project',sessionId:store.sessionId,cwd:store.cwd}
  const {revision}=store.handle({...project,action:'list'}).value
  assert.ok(store.handle({...project,action:'save',revision,entries:{same:{command:'demo'}}}).value)
  const origin=await serve(t,store)
  const image=join(store.root,'panel.png')
  const {stdout}=await promisify(execFile)(chromium(),[
    '--headless','--disable-background-networking','--disable-component-update','--no-first-run','--no-default-browser-check',
    '--user-data-dir='+join(store.root,'browser'),'--virtual-time-budget=30000','--window-size=1060,840',
    '--force-device-scale-factor=1','--dump-dom','--screenshot='+image,origin+'/'
  ],{timeout:35000,windowsHide:true,cwd:store.root})
  const result=stdout.match(/<output id="result"[^>]*>(.*?)<\/output>/s)?.[1]
  assert.equal(result,'PASS',result || stdout.slice(0,650))
  const {meta,mcpServers}=store.read()
  assert.equal(meta,13)
  assert.deepEqual(mcpServers.alpha,{url,headers:{x:'sample'},custom:7,enabled:true})
  assert.deepEqual(mcpServers.beta,{url,transport:'sse',startupTimeoutMs:2000,custom:{nested:42}})
  assert.deepEqual(mcpServers.external,{command:'external'})
  assert.deepEqual(store.read(store.project),{mcpServers:{same:{command:'demo'},one:{url},two:{url},three:{url},four:{command:'local'}}})
  const screenshot=readFileSync(image)
  assert.equal(screenshot.readUInt32BE(16),1060)
  assert.equal(screenshot.readUInt32BE(20),840)
  t.diagnostic('面板截图 SHA-256: '+createHash('sha256').update(screenshot).digest('hex'))
  if (process.env.MCP_TEST_SCREENSHOT) writeFileSync(process.env.MCP_TEST_SCREENSHOT,screenshot,{flag:'wx'})
})
