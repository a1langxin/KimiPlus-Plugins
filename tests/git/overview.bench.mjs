import assert from 'node:assert/strict'
import {execFile,execFileSync} from 'node:child_process'
import {promisify} from 'node:util'
import {createHash} from 'node:crypto'
import {existsSync,mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join,resolve} from 'node:path'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {fileFixture} from './file-fixture.mjs'

const here=dirname(fileURLToPath(import.meta.url))
const args=process.argv.slice(2)
const flagValue=(flag)=>args.includes(flag)?args[args.indexOf(flag)+1]:undefined
const rendererPath=resolve(flagValue('--renderer')||join(here,'../../Git/renderer.js'))
const iterations=Math.max(20,Number(flagValue('--iterations')||process.env.GIT_BENCH_ITERATIONS||30)||30)
const browserTimeoutMs=Number(process.env.GIT_BENCH_TIMEOUT_MS||180000)
const workloadFilter=process.env.GIT_BENCH_WORKLOAD||''

function browser() {
  const dirs=[process.env.ProgramFiles,process.env['ProgramFiles(x86)']].filter(Boolean)
  const names=['Google/Chrome/Application/chrome.exe','Microsoft/Edge/Application/msedge.exe']
  const found=process.env.GIT_PANEL_BROWSER||dirs.flatMap(d=>names.map(n=>join(d,n))).find(existsSync)
  assert.ok(found && existsSync(found),'未找到 Chrome/Edge，可设 GIT_PANEL_BROWSER')
  return found
}

function summarize(samples) {
  const sorted=[...samples].sort((a,b)=>a-b), n=sorted.length
  if (!n) return null
  const at=p=>sorted[Math.min(n-1,Math.ceil(p*n)-1)]
  const round=v=>Math.round(v*10)/10
  return {n,median:round(at(.5)),p95:round(at(.95)),min:round(sorted[0]),max:round(sorted[n-1]),
    mean:round(sorted.reduce((a,b)=>a+b,0)/n)}
}

async function pageBench(config) {
  const {sources,cwd,sid,selectedRepo,expectedBranch,expectedCount,repoCount,iterations,workload}=config
  const slot=document.querySelector('#slot'), errors=[]
  addEventListener('error',e=>errors.push(e.message))
  addEventListener('unhandledrejection',e=>errors.push(String(e.reason?.stack||e.reason)))
  const calls=[], prefs=new Map([['repo-group',selectedRepo],['files-'+('group'),{show:false,caches:false}]])
  let dispose, tActivate=0
  const sleepFrame=()=>new Promise(resolve=>requestAnimationFrame(()=>resolve(performance.now())))
  const root=()=>slot.firstElementChild?.shadowRoot
  const get=s=>root()?.querySelector(s)
  const isOpen=()=>{const pop=get('#overview');return !!pop&&(typeof pop.matches==='function'?pop.matches(':popover-open'):!pop.hidden)}
  const visible=el=>{if (!el) return false;const r=el.getBoundingClientRect();return el.getClientRects().length>0 && r.bottom>0 && r.top<innerHeight && r.width>0}
  function fullOverview() {
    if (!isOpen() || get('.trigger')?.getAttribute('aria-expanded')!=='true') return false
    const content=get('.content')
    if (!content || content.querySelector('.bar strong')?.textContent==='正在读取仓库…') return false
    const pathEl=content.querySelector('.repo-toggle .path')
    if (!pathEl || pathEl.textContent!==selectedRepo || !visible(pathEl)) return false
    if (content.querySelectorAll('.repos input[name=repository]').length!==repoCount) return false
    const branchBtn=[...content.querySelectorAll('button')].find(b=>b.querySelector('span.grow > small.sub'))
    if (!branchBtn || !branchBtn.textContent.startsWith(expectedBranch) || !visible(branchBtn)) return false
    const changeBtn=[...content.querySelectorAll('button')].find(b=>b.querySelector('span.grow')?.textContent.startsWith('待提交'))
    if (!changeBtn || !changeBtn.textContent.includes(`待提交 · ${expectedCount} 个文件`)) return false
    const stats=changeBtn.querySelector('.stats')
    if (!stats || !/^\+\d+$/.test(stats.querySelector('.add')?.textContent||'') || !/^[−-]\d+$/.test(stats.querySelector('.del')?.textContent||'')) return false
    return visible(content.querySelector('.file')) || expectedCount===0
  }
  const wholeLoading=()=>isOpen() && !get('.content .file')
  async function until(fn,ms,label) {
    const start=performance.now()
    while (performance.now()-start<ms) {
      if (fn()) return performance.now()
      await sleepFrame()
    }
    throw Error('超时: '+label+' / open='+isOpen()+' / '+(get('.content')?.innerText||'').slice(0,240)+' / '+errors.join(' | '))
  }
  function countActions(list) {
    const out={}
    for (const c of list) out[c.action]=(out[c.action]||0)+1
    return out
  }
  async function measureOpen() {
    const since=calls.length
    let loadingFrames=0, frames=0, readyAt=0
    const clickAt=performance.now()
    get('.trigger').click()
    while (performance.now()-clickAt<45000) {
      await sleepFrame()
      frames++
      if (wholeLoading()) loadingFrames++
      if (fullOverview()) {readyAt=performance.now();break}
    }
    if (!readyAt) throw Error('打开未出现完整概览 / '+(get('.content')?.innerText||'').slice(0,240)+' / '+errors.join(' | '))
    const reqs=calls.slice(since), overviews=reqs.filter(c=>c.action==='overview')
    return {fromClickMs:+(readyAt-clickAt).toFixed(2),
      frames,loadingSeen:loadingFrames>0,loadingFrames,
      requests:countActions(reqs),overviewRpcMs:overviews.map(c=>+(c.end-c.start).toFixed(1))}
  }
  async function closeRealFrame() {
    const since=calls.length, t0=performance.now()
    get('.trigger').click()
    const closedAt=await until(()=>!isOpen() && get('.trigger')?.getAttribute('aria-expanded')==='false',10000,'按帧关闭')
    await sleepFrame()
    if (isOpen()) throw Error('关闭后下一帧浮层仍打开')
    return {closeMs:+(closedAt-t0).toFixed(1),requests:countActions(calls.slice(since))}
  }
  const ctx={
    activeSessionId:()=>sid,
    onDispose(fn){dispose=fn},
    ui:{mount(name,fn){if (name!=='composer-toolbar') throw Error('意外挂载位置 '+name);return {dispose:fn(slot)}}},
    storage:{async get(k){return structuredClone(prefs.get(k))},async set(k,v){prefs.set(k,structuredClone(v))}},
    core:{async request(name,params){
      if (name==='credentials.list') return {items:[{name:'git-local',usable:true}]}
      if (name==='sessions.view' && params.id===sid) return {session:{id:sid,cwd,workspaceId:'group'}}
      throw Error('禁止的 core 请求 '+name)
    }},
    net:{async fetch(url,init,{signal}={}) {
      if (url!=='http://127.0.0.1:48177/v1/git' || init?.method!=='POST') throw Error('禁止访问非本夹具服务 '+url)
      const input=JSON.parse(init.body), start=performance.now(), record={action:input.action,start,end:0}
      calls.push(record)
      try {
        const response=await fetch('/git',{method:'POST',headers:{'content-type':'application/json','x-fixture':'local'},body:init.body,signal})
        const text=await response.text()
        record.end=performance.now();record.status=response.status
        return {status:response.status,body:text}
      } catch (e) {record.end=performance.now();throw e}
    }}
  }
  const url=URL.createObjectURL(new Blob([Uint8Array.from(atob(sources[0]),c=>c.charCodeAt(0))],{type:'text/javascript'}))
  const {activate}=await import(url)
  URL.revokeObjectURL(url)

  tActivate=performance.now()
  activate(ctx)
  await until(()=>!!get('.trigger'),10000,'工具栏挂载')
  const coldAtTriggerReady=performance.now(), summaryDoneBeforeClick=calls.some(c=>c.action==='summary' && c.end>0)
  const cold=await measureOpen()
  cold.fromActivateMs=+(coldAtTriggerReady-tActivate+cold.fromClickMs).toFixed(2)
  cold.summaryDoneBeforeClick=summaryDoneBeforeClick
  cold.clickToTriggerReadyMs=+(coldAtTriggerReady-tActivate).toFixed(2)
  await closeRealFrame()

  dispose()
  activate(ctx)
  await until(()=>/^\S+\(\d+\)$/.test(get('.trigger')?.textContent||''),15000,'工具栏摘要就绪')
  await new Promise(resolve=>setTimeout(resolve,1500))
  if (isOpen()) throw Error('工具栏就绪等待期间浮层意外打开')
  const warmFirst=await measureOpen()

  const cycleOpens=[], cycleCloses=[], frameIntervals=[]
  for (let i=0;i<iterations;i++) {
    if (!isOpen()) throw Error('第 '+i+' 轮关闭前浮层未打开')
    cycleCloses.push(await closeRealFrame())
    const f0=performance.now();await sleepFrame();frameIntervals.push(performance.now()-f0)
    if (isOpen()) throw Error('第 '+i+' 轮打开前浮层意外弹出')
    cycleOpens.push(await measureOpen())
  }
  await closeRealFrame()
  dispose?.()
  await sleepFrame()
  if (errors.length) throw Error('页面错误: '+errors.join(' | '))
  return {workload,selectedRepo,expectedBranch,expectedCount,repoCount,sid,iterations,
    cold,warmFirst,cycleOpens,cycleCloses,frameIntervals,totalRequests:countActions(calls),totalRpc:calls.length}
}

function statsFromReport(r,frameMedian) {
  return {
    workload:r.workload,sid:r.sid,selectedRepo:r.selectedRepo,expectedBranch:r.expectedBranch,
    expectedFileCount:r.expectedCount,repoCount:r.repoCount,iterations:r.iterations,
    coldOpen:{fromClickMs:r.cold.fromClickMs,fromActivateMs:r.cold.fromActivateMs,frames:r.cold.frames,
      wholePanelLoadingSeen:r.cold.loadingSeen,summaryDoneBeforeClick:r.cold.summaryDoneBeforeClick,requests:r.cold.requests},
    toolbarReadyFirstOpen:{fromClickMs:r.warmFirst.fromClickMs,frames:r.warmFirst.frames,
      wholePanelLoadingSeen:r.warmFirst.loadingSeen,requests:r.warmFirst.requests},
    reopenCycles:{
      fromClickMs:summarize(r.cycleOpens.map(o=>o.fromClickMs)),
      frames:summarize(r.cycleOpens.map(o=>o.frames)),
      closeMs:summarize(r.cycleCloses.slice(0,r.iterations).map(c=>c.closeMs)),
      wholePanelLoadingRate:+(r.cycleOpens.filter(o=>o.loadingSeen).length/r.cycleOpens.length).toFixed(3),
      wholePanelLoadingCount:r.cycleOpens.filter(o=>o.loadingSeen).length,
      avgRequestsPerCycle:Object.fromEntries([...new Set(r.cycleOpens.flatMap(o=>Object.keys(o.requests)))].map(k=>
        [k,+(r.cycleOpens.reduce((s,o)=>s+(o.requests[k]||0),0)/r.cycleOpens.length).toFixed(2)])),
      overviewRpcMs:summarize(r.cycleOpens.flatMap(o=>o.overviewRpcMs)),
      rawOpenMs:r.cycleOpens.map(o=>o.fromClickMs),
      rawFrames:r.cycleOpens.map(o=>o.frames)
    },
    totalRequests:r.totalRequests,totalRpc:r.totalRpc,
    precision:{rafIntervalMs:Math.round(frameMedian*10)/10,quantization:'所有采样在 requestAnimationFrame 回调完成，时间戳取 performance.now()；1 帧抖动约等于当前 rAF 间隔（见 rafIntervalMs），分位数采用 nearest-rank ceil(p*n)-1'}
  }
}

async function runWorkload({name,extraUntracked,rendererB64,iterations}) {
  const dir=mkdtempSync(join(tmpdir(),'git-bench-'))
  let server, finished
  try {
    const fixture=await fileFixture(dir)
    const {cwd,extra}=fixture.data, sid='session_group'
    if (extraUntracked) {
      const loadDir=join(extra,'性能负载')
      mkdirSync(loadDir,{recursive:true})
      for (let i=0;i<extraUntracked;i++) {
        writeFileSync(join(loadDir,`未跟踪-${String(i).padStart(4,'0')}.txt`),`性能负载 ${i}\n第二行\n第三行\n第四行\n`)
      }
    }
    const gitOut=(path,...a)=>execFileSync('git',a,{cwd:path,encoding:'utf8',windowsHide:true})
    const expectedCount=gitOut(extra,'ls-files','--others','--exclude-standard','-z').split('\0').filter(Boolean).length
    const expectedBranch=gitOut(extra,'symbolic-ref','--short','HEAD').trim()
    assert.equal(expectedBranch,'stable')
    assert.ok(expectedCount>=(extraUntracked||0))
    const tStart=Date.now()
    finished=Promise.withResolvers()
    let result
    const page=`<!doctype html><meta charset="utf-8">
      <meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline' blob:; connect-src 'self'">
      <style>body{margin:32px;background:#f4f5f6;color:#202124;font:14px system-ui}.toolbar,.toolbar-left{display:flex;align-items:center;gap:8px}.toolbar{width:850px}aside{position:absolute;top:36px;right:48px;width:310px}</style>
      <div class="toolbar"><div class="toolbar-left"><span class="xtools-prompt-trigger">提示词</span><span class="perm-pill">权限</span></div><div id="slot"></div></div>
      <aside></aside><img src="/hold" hidden><script type="module">
      const config=${JSON.stringify({sources:[rendererB64],cwd,sid,selectedRepo:extra,expectedBranch,expectedCount,repoCount:3,iterations,workload:name})};
      (${pageBench.toString()})(config).then(data=>fetch('/result',{method:'POST',body:JSON.stringify({data})})).catch(e=>fetch('/result',{method:'POST',body:JSON.stringify({error:e.stack||String(e)})})).then(()=>fetch('/done'));
      </script>`
    const reqLog=[]
    server=createServer(async(req,res)=>{
      try {
        if (req.url==='/') return res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'}).end(page)
        if (req.url==='/hold') {await finished.promise;return res.writeHead(204).end()}
        if (req.url==='/done') {finished.resolve();return res.writeHead(204).end()}
        if (req.url==='/result' && req.method==='POST') {
          const parts=[];for await (const p of req) parts.push(p)
          result=JSON.parse(Buffer.concat(parts).toString('utf8'))
          return res.writeHead(200).end('ok')
        }
        if (req.url==='/git' && req.method==='POST' && req.headers['x-fixture']==='local') {
          const parts=[];for await (const p of req) parts.push(p)
          const body=JSON.parse(Buffer.concat(parts).toString('utf8')), t0=Date.now()
          const value=await fixture.request(body)
          reqLog.push({action:body.action,serverMs:Date.now()-t0})
          return res.writeHead(200,{'Content-Type':'application/json'}).end(JSON.stringify(value))
        }
        res.writeHead(404).end()
      } catch (e) {res.writeHead(500,{'Content-Type':'application/json'}).end(JSON.stringify({error:e.message}))}
    })
    server.listen(0,'127.0.0.1')
    await once(server,'listening')
    await promisify(execFile)(browser(),[
      '--headless','--disable-background-networking','--disable-component-update','--no-first-run','--no-default-browser-check',
      '--disable-renderer-backgrounding','--disable-background-timer-throttling','--user-data-dir='+join(dir,'profile'),'--window-size=980,760','--force-device-scale-factor=1',
      '--dump-dom','http://127.0.0.1:'+server.address().port+'/'
    ],{timeout:browserTimeoutMs,windowsHide:true,cwd:dir,maxBuffer:8*1024*1024})
    assert.ok(result,'浏览器未返回结果 '+name)
    if (result.error) throw Error(name+' 测量失败: '+result.error)
    if (extraUntracked) rmSync(join(extra,'性能负载'),{recursive:true,force:true})
    fixture.verify()
    return {...statsFromReport(result.data,[...result.data.frameIntervals].sort((a,b)=>a-b)[Math.floor(result.data.frameIntervals.length/2)]),durationMs:Date.now()-tStart,serverOverviewMs:summarize(reqLog.filter(r=>r.action==='overview').map(r=>r.serverMs)),serverRequests:reqLog.length}
  } finally {
    finished?.resolve()
    if (server) server.close()
    rmSync(dir,{recursive:true,force:true,maxRetries:5,retryDelay:100})
  }
}

async function main() {
  const bytes=readFileSync(rendererPath), rendererB64=bytes.toString('base64')
  const commit=existsSync(join(here,'../../.git'))?execFileSync('git',['rev-parse','HEAD'],{cwd:here,encoding:'utf8',windowsHide:true}).trim():null
  const report={script:'tests/git/overview.bench.mjs',rendererPath,rendererSha256:createHash('sha256').update(bytes).digest('hex'),
    rendererBytes:bytes.length,repoCommitAtRun:commit,iterations,workloads:[]}
  const jobs=[{name:'三仓基线（fileFixture 原生非忽略文件）',extraUntracked:0},{name:'三仓 + 500 个非忽略未跟踪文件',extraUntracked:500}]
    .filter(j=>!workloadFilter||j.name.includes(workloadFilter))
  assert.ok(jobs.length,'未匹配到测试负载')
  for (const job of jobs) report.workloads.push(await runWorkload({...job,rendererB64,iterations}))
  console.log(JSON.stringify(report,null,2))
  if (!args.includes('--baseline')) for (const {reopenCycles:cycles} of report.workloads) {
    assert.ok(cycles.fromClickMs.p95<=50,'完整概览重开 P95 超过 50 ms')
    assert.ok(cycles.wholePanelLoadingRate<=.05,'重开时占位帧超过 5%')
  }
}
main().catch(e=>{console.error(e.stack||String(e));process.exitCode=1})
