const path = require('node:path')
const fs = require('node:fs')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const windows = require('./windows.cjs')

const folder = path.resolve(__dirname, '../动态工具兼容')
const launcher = path.join(folder, 'launch.mjs')
const preferences = 'dynamic-options.json'
const runtime = 'dynamic-runtime.json'

function options(store) {
  const value = store.get(preferences)
  if (value === undefined) return { enabled: true, openAtLogin: false }
  if (typeof value?.enabled !== 'boolean' || typeof value.openAtLogin !== 'boolean') throw Error('动态兼容设置无效')
  return { enabled: value.enabled, openAtLogin: value.openAtLogin }
}

function running(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false
  try { process.kill(pid, 0); return true } catch { return false }
}

// Read only status written by our launcher. Never connect to an address supplied by the renderer.
function current(store) {
  const item = store.get(runtime)
  if (!item || !running(item.owner) || !Number.isInteger(item.port) || item.port < 1 || item.port > 65535) return null
  const fresh = Number.isFinite(item.time) && Math.abs(Date.now() - item.time) < 18000
  const ready = fresh && item.state === 'ready' && running(item.worker)
  const state = ready ? 'ready' : fresh && item.state === 'recovering' ? 'recovering' : 'offline'
  return { port: item.port, state }
}

async function openDesktop(mode) {
  const child = spawn(process.execPath, [launcher, mode], { cwd: folder, windowsHide: true, stdio: 'ignore' })
  await once(child, 'spawn')
  child.unref()
}

function createDynamic(store, system = {
  open: openDesktop, wait: windows.waitForDesktopExit, shortcut: windows.dynamicShortcut,
  available: () => fs.existsSync(launcher) && fs.existsSync(path.join(folder, 'runtime/kap.mjs')),
}) {
  const checkDesktop = require('./desktop-check.cjs').createChecker()
  let handoff, problem = '', closed = false
  function cancel() {
    handoff?.abort()
    handoff = undefined
  }
  function status() {
    const requested = store.get('embedded-intent.json')?.requested === true
    return { ...options(store), runtime: current(store), waiting: !!handoff, problem, available: system.available(),
      embedded: { requested, service:'unavailable', reason:'NO_REQUEST_AUTHORITY' } }
  }
  function schedule() {
    if (handoff) return
    const ticket = handoff = new AbortController()
    problem = ''
    // A one-shot handoff. Never terminate a desktop or persist a pending restart across logins.
    Promise.resolve().then(() => system.wait(ticket.signal)).then(async exited => {
      if (ticket.signal.aborted || closed || !options(store).enabled) return
      if (!exited) problem = '等待已超时，请重新选择退出后接入。'
      else await system.open('--handoff')
    }).catch(() => {
      if (!ticket.signal.aborted) problem = '无法等待桌面退出或打开兼容入口，请使用桌面快捷方式。'
    }).finally(() => { if (handoff === ticket) handoff = undefined })
  }
  return {
    close() { closed = true; cancel() },
    async login() {
      const pref = options(store)
      if (!closed && pref.enabled && pref.openAtLogin && system.available()) await system.open('--login')
    },
    async handle(input, jobs) {
      try {
        if (closed) return { error: '公共增强核心正在退出。' }
        switch (input.action) {
          case 'desktopCheck': return { value: await checkDesktop(input.refresh === true) }
          case 'status': break
          case 'embeddedIntent': {
            if (typeof input.value !== 'boolean') return {error:'内置兼容意向无效。'}
            store.set('embedded-intent.json', {requested:input.value})
            if (store.get('embedded-intent.json')?.requested !== input.value) throw Error()
            break
          }
          case 'set': {
            const { key, value } = input
            if (!['enabled', 'openAtLogin'].includes(key) || typeof value !== 'boolean') return { error: '动态兼容选项无效。' }
            const pref = options(store)
            if (!pref.enabled && key === 'openAtLogin' && value) return { error: '请先开启动态兼容。' }
            store.set(preferences, { ...pref, [key]: value })
            if (options(store)[key] !== value) throw Error()
            if (key === 'enabled' && !value) { cancel(); problem = '' }
            break
          }
          case 'handoff':
            if (!options(store).enabled || !system.available()) return { error: '请先开启动态兼容并检查运行包。' }
            schedule()
            break
          case 'cancel': cancel(); problem = ''; break
          case 'shortcut':
            if (!system.available()) return { error: '未找到动态工具启动入口。' }
            try { await system.shortcut() }
            catch { return { error: '未创建快捷方式。请检查桌面权限或同名文件。' } }
            break
          default: return { error: '不支持此操作。' }
        }
        return { value: status() }
      } catch { return { error: '无法核对动态兼容设置，请检查公共核心数据目录。' } }
    },
  }
}
module.exports = { createDynamic, options, current, runtime }
