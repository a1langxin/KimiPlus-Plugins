import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {createHash} from 'node:crypto'
import {once} from 'node:events'
import {existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {promisify} from 'node:util'

function browser() {
  const roots = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
  const names = ['Google/Chrome/Application/chrome.exe', 'Microsoft/Edge/Application/msedge.exe']
  const exe = process.env.SUITE_PANEL_BROWSER || roots.flatMap(root => names.map(f => join(root, f))).find(existsSync)
  assert.ok(exe && existsSync(exe), '请设置 SUITE_PANEL_BROWSER 指向 Chrome 或 Edge')
  return exe
}

// Keep the load event pending until the browser has rendered native popovers and dialogs.
const page = `<!doctype html><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; connect-src 'self'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'self' blob:">
  <style>body { margin: 24px; color: #202124; font: 14px system-ui }</style>
  <main id="app"></main><output id="result" hidden></output><img src="/hold" hidden>
  <script type="module" src="/run.mjs"></script>`

const harness = `
  const output = document.querySelector('#result')
  const errors = []
  window.addEventListener('error', e => errors.push(e.message))
  window.addEventListener('unhandledrejection', e => errors.push(String(e.reason)))
  try {
    const {default: run} = await import('/panel.mjs')
    const response = await fetch('/renderer.js')
    const url = URL.createObjectURL(await response.blob())
    let plugin
    try { plugin = await import(url) } finally { URL.revokeObjectURL(url) }
    await run(plugin.activate, plugin)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    if (errors.length) throw Error(errors.join(' / '))
    output.textContent = 'PASS'
  } catch (error) {
    output.textContent = error.stack || String(error)
  } finally {
    await fetch('/done')
  }`

export async function runPanel(t, id, renderer, scenario, modules = []) {
  const assets = new Map([
    ...modules,
    ['/run.mjs', harness],
    ['/panel.mjs', scenario],
    ['/renderer.js', renderer],
  ])
  const dir = mkdtempSync(join(tmpdir(), `${id}-`))
  t.after(() => rmSync(dir, {recursive: true, force: true, maxRetries: 5, retryDelay: 100}))
  const done = Promise.withResolvers()
  const server = createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, {'Content-Type':'text/html;charset=utf-8'}).end(page)
    if (assets.has(req.url)) return res.writeHead(200, {'Content-Type':'text/javascript;charset=utf-8'}).end(assets.get(req.url))
    if (req.url === '/hold') await done.promise
    else if (req.url === '/done') done.resolve()
    else return res.writeHead(404).end()
    res.writeHead(204).end()
  })
  t.after(async () => {
    done.resolve()
    const closed = once(server, 'close')
    server.close()
    await closed
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const image = join(dir, 'panel.png')
  const {stdout} = await promisify(execFile)(browser(), [
    '--headless', '--disable-background-networking', '--disable-component-update', '--no-first-run',
    '--no-default-browser-check', '--user-data-dir='+join(dir,'profile'), '--window-size=980,760',
    '--force-device-scale-factor=1', '--dump-dom', '--screenshot='+image,
    'http://127.0.0.1:'+server.address().port+'/',
  ], {timeout: 35000, windowsHide: true, cwd: dir, maxBuffer: 4*1024*1024})
  const result = stdout.match(/<output id="result"[^>]*>(.*?)<\/output>/s)?.[1]
  assert.equal(result, 'PASS', result || stdout.slice(0, 450))
  const pixels = readFileSync(image)
  assert.equal(pixels.readUInt32BE(16), 980)
  assert.equal(pixels.readUInt32BE(20), 760)
  t.diagnostic(`${id} 截图 SHA-256: ${createHash('sha256').update(pixels).digest('hex')}`)
  if (process.env.SUITE_PANEL_SHOTS) {
    writeFileSync(join(process.env.SUITE_PANEL_SHOTS, id+'.png'), pixels, {flag: 'wx'})
  }
}
