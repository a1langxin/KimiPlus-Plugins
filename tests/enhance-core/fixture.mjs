import assert from 'node:assert/strict'
import {EventEmitter, once} from 'node:events'
import {createHash, randomBytes} from 'node:crypto'
import {createRequire} from 'node:module'
import {setTimeout as pause} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import {mock} from 'node:test'
import childProcess from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url)
const coreRoot = fileURLToPath(new URL('../../公共增强核心/', import.meta.url))
const host = '127.0.0.1'
const productPort = 48177
const listen = http.Server.prototype.listen
const setTimer = globalThis.setTimeout, clearTimer = globalThis.clearTimeout
const {parse} = require('../../公共增强核心/vendor/smol-toml/dist/index.cjs')
let running
mock.method(childProcess, 'execFile', (...args) => running.windows(...args))
for (const name of ['exec','execSync','execFileSync','spawn','spawnSync','fork']) {
  mock.method(childProcess, name, () => running.deny(`测试禁止调用 child_process.${name}`))
}

export const key = () => randomBytes(32).toString('hex')
export const digest = value => createHash('sha256').update(value).digest('hex')
export const original = [
  '# 临时用户配置', 'theme = "dark"', '', '[services.moonshot_search] # 保留搜索注释',
  'base_url = "https://search.example.org/"', 'api_key = "fixture-search"', '',
  '[services.moonshot_fetch]', 'base_url = "https://reader.example.org/"', 'api_key = "fixture-reader"', '',
  '[services.unrelated]', 'enabled = true', '',
].join('\r\n')

export async function until(read, description) {
  const end = performance.now() + 4000
  do {
    const ready = await read()
    if (ready) return ready
    await pause(12)
  } while (performance.now() < end)
  assert.fail(description)
}

export function coreFixture(t) {
  assert.equal(running, undefined)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kimipp-oi06-'))
  const owned = new Set(), ports = new Set(), active = new Map(), violations = [], lease = new Map()
  const startup = path.join(root, 'startup'), base = path.join(root, 'local'), home = path.join(root, 'kimi')
  const config = path.join(home, 'config.toml'), systemRoot = path.resolve(coreRoot, 'test-system-root')
  const win = {calls:[], shortcut:false, executable:'', shortcutResult:'ok'}
  const saved = new Map()
  let port
  t.after(async () => {
    try {
      await Promise.all([...owned].filter(server => server.listening).map(server => new Promise((resolve,reject) => {
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })))
      assert.deepEqual(violations, [])
    } finally {
      for (const timer of lease.keys()) clearTimer(timer)
      for (const [name,value] of saved) {
        if (value === undefined) delete process.env[name]
        else process.env[name] = value
      }
      running = undefined
      fs.rmSync(root, {recursive:true,force:true,maxRetries:4})
    }
  })
  const setEnv = (name,value) => {
    if (!saved.has(name)) saved.set(name, process.env[name])
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  fs.mkdirSync(home)
  fs.writeFileSync(config, original)
  for (const [name,value] of Object.entries({KIMI_CODE_HOME:home,LOCALAPPDATA:base,APPDATA:root,HOME:root,
    USERPROFILE:root,ProgramFiles:root,SystemRoot:systemRoot})) setEnv(name,value)
  for (const kind of ['SEARCH','FETCH']) {
    for (const name of ['BASE_URL','API_KEY']) setEnv(`KIMI_WEB_${kind}_${name}`,undefined)
  }
  function deny(message) {
    violations.push(message)
    throw Error(message)
  }
  running = {deny,windows(executable,args,options,callback) {
    if (executable !== path.join(systemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe')) deny('意外的系统程序')
    const script = args.at(-1), stdin = new EventEmitter()
    stdin.end = raw => queueMicrotask(() => {
      try {
        const input = JSON.parse(raw)
        if (script.includes('Get-NetTCPConnection') && script.includes('Get-Process -Id $tcp.OwningProcess')) {
          if (!active.has(input.server) || !Number.isInteger(input.client) || input.client <= 0) deny('验身不在临时回环连接上')
          win.calls.push({type:'identity',...input})
          callback(null,win.executable)
        } else if (script.includes("$marker='KimiPlusCore - current user login'")) {
          if (input.startup !== startup || typeof input.enable !== 'boolean') deny('启动项参数未指向隔离目录')
          win.calls.push({type:'shortcut',enable:input.enable})
          if (win.shortcutResult === 'ok') win.shortcut = input.enable
          callback(null,win.shortcutResult)
        } else deny('未预期的 PowerShell 操作')
      } catch (error) { callback(error) }
    })
    return {stdin}
  }}
  t.mock.method(os, 'homedir', () => root)
  t.mock.method(http.Server.prototype,'listen',function(number,address,...args) {
    if (address !== host || number === productPort || (number !== 0 && !ports.has(number))) deny('监听端口未隔离')
    owned.add(this)
    this.prependOnceListener('listening', () => {
      const assigned = this.address().port
      if (assigned === productPort) { this.close(); deny('系统分配了禁止使用的端口') }
      ports.add(assigned)
      active.set(assigned,this)
      this.once('close',() => { if (active.get(assigned) === this) active.delete(assigned) })
    })
    return listen.call(this,number,address,...args)
  })
  t.mock.method(globalThis,'setTimeout',(fn,delay,...args) => {
    const timer = setTimer(fn,delay,...args)
    if (delay === 45000) lease.set(timer,() => fn(...args))
    return timer
  })
  t.mock.method(globalThis,'clearTimeout',timer => {
    lease.delete(timer)
    return clearTimer(timer)
  })
  function wire(route,input,{number=port,key:token,signal}={}) {
    if (!ports.has(number) || number === productPort || !route.startsWith('/')) deny('HTTP 请求未指向隔离端口')
    if (!active.get(number)?.listening) {
      return Promise.reject(Error('隔离服务已离线', {cause:Object.assign(Error('offline'),{code:'ECONNREFUSED'})}))
    }
    const headers = {'Content-Type':'application/json'}
    if (token) headers.Authorization = `Bearer ${token}`
    return new Promise((resolve,reject) => {
      const req = http.request({host,port:number,path:route,agent:false,method:'POST',headers,
        signal:signal || AbortSignal.timeout(3500)},res => {
        res.setEncoding('utf8')
        let body = ''
        res.on('data',chunk => { body += chunk })
        res.on('error',reject)
        res.on('end',() => resolve({status:res.statusCode,headers:res.headers,body,json:() => JSON.parse(body)}))
      })
      req.on('error',reject)
      req.end(JSON.stringify(input))
    })
  }
  t.mock.method(globalThis,'fetch',async (url,options) => {
    const {hostname,port:target,pathname,search,hash} = new URL(url)
    if (hostname !== host || pathname !== '/control' || search || hash || options.method !== 'POST' ||
      options.redirect !== 'error' || options.headers['Content-Type'] !== 'application/json') deny('意外的核心控制请求')
    return wire(pathname,JSON.parse(options.body),{number:Number(target),signal:options.signal})
  })
  const core = require('../../公共增强核心/core.cjs')
  const store = core.profile(path.join(base,'KimiPlusCore'))
  return {startup,base,home,config,store,win,wire,setEnv,
    get port() { return port },
    url: route => `http://${host}:${port}${route}`,
    disk: () => fs.readFileSync(config,'utf8'),
    configured: () => parse(fs.readFileSync(config,'utf8')),
    backups: () => fs.readdirSync(home).filter(name => name.endsWith('.bak')).map(name => path.join(home,name)),
    trustHost: () => { win.executable = path.resolve(coreRoot,'../../Kimi code+修改版/发行/enhanced-kimi-windows-amd64.exe') },
    expireLease() {
      assert.equal(lease.size,1)
      const [[timer,expire]] = lease
      globalThis.clearTimeout(timer)
      expire()
    },
    async launch(action,number=port ?? 0) {
      const server = await core.launch(action,{base,number,startup})
      if (server) port = server.address().port
      return server
    },
    async occupy(handler) {
      const server = http.createServer(handler).listen(0,host)
      await once(server,'listening')
      return server.address().port
    }
  }
}

export async function metasoFixture(t) {
  const f = coreFixture(t), token = key()
  f.store.set('metaso.json',{digest:digest(token)})
  const server = await f.launch('login')
  assert.ok(server.listening)
  return Object.assign(f,{token,
    rpc: (action,params={},signal) => f.wire('/v1/metaso',{action,...params},{key:token,signal}),
    read: async () => {
      const res = await f.wire('/v1/metaso',{action:'read'},{key:token})
      assert.equal(res.status,200)
      const result = res.json()
      assert.ok(result.value,result.error)
      return result.value
    }})
}

export async function save(f,type,options) {
  const current = await f.read()
  const res = await f.rpc('save',{type,revision:current.revision,values:{...current.settings[type],enabled:true,...options}})
  assert.equal(res.status,200)
  const result = res.json()
  assert.ok(result.value,result.error)
  return result.value
}
