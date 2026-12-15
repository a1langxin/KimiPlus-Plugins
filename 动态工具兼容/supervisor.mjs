import { fork } from 'node:child_process'
import { join } from 'node:path'
import { once } from 'node:events'
import dynamic from '../公共增强核心/dynamic.cjs'

// Keep a desktop's origin stable. A crash may restart the server, never a conversation or tool call.
export async function supervise(store, env = process.env, notify = () => {}) {
  const retries = [1000, 3000, 8000]
  let worker, port = 0, closing = false, retry, attempts = 0, healthySince = 0, watchdog
  function armWatchdog() {
    clearTimeout(watchdog)
    watchdog = setTimeout(() => {
      if (closing) return
      try { publish('offline') } catch {}
      notify('动态工具后端已超过 30 秒未通过健康检查。请在模型管理查看状态，确认任务结果前不要重复提交。')
    }, 30000)
    watchdog.unref()
  }
  function publish(state) {
    if (closing || !port) return
    store.set(dynamic.runtime, { owner: process.pid, worker: worker?.pid, port, state, time: Date.now() })
  }
  function lost() {
    if (closing) return
    clearTimeout(watchdog)
    try { publish(attempts < retries.length ? 'recovering' : 'offline') } catch {}
    if (attempts >= retries.length) {
      notify('动态工具后端已断开，自动恢复失败。请完全退出 Kimi Code 后重新打开动态工具入口。')
      return
    }
    retry = setTimeout(() => start().catch(lost), retries[attempts++])
  }
  function start() {
    return new Promise((resolve, reject) => {
      const child = worker = fork(join(import.meta.dirname, 'worker.mjs'), [String(port)], {
        env, execArgv: [], windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      })
      let ready = false, code = 'KAP_START'
      const startup = setTimeout(() => { code = 'TIMEOUT'; child.kill() }, 35000)
      child.on('error', error => {
        code = error.code || 'IPC'
        if (!child.pid) {
          clearTimeout(startup)
          if (worker === child) worker = undefined
          reject(error)
        }
      })
      child.on('message', msg => {
        if (closing || worker !== child) return
        if (msg.state === 'failed') { code = msg.code || 'KAP_START'; return }
        if (msg.state === 'ready' && Number.isInteger(msg.port) && msg.port > 0 && msg.port <= 65535 && (!port || msg.port === port)) {
          port = msg.port
          armWatchdog()
          if (!ready) {
            clearTimeout(startup)
            healthySince = Date.now()
            ready = true
            resolve()
          }
          if (Date.now() - healthySince > 60000) attempts = 0
        }
        if (ready) {
          try { publish(msg.state === 'ready' ? 'ready' : 'offline') } catch { /* stale status is shown as offline */ }
        }
      })
      // Windows may emit exit without a subsequent stdio close for an IPC-only child.
      child.once('exit', () => {
        clearTimeout(startup)
        if (worker === child) worker = undefined
        if (!ready) reject(Object.assign(Error('KAP startup failed'), { code }))
        else lost()
      })
    })
  }
  await start()
  return {
    origin: `http://127.0.0.1:${port}`,
    async close() {
      closing = true
      clearTimeout(retry)
      clearTimeout(watchdog)
      const child = worker
      if (child) {
        const done = once(child, 'exit').catch(() => {})
        if (child.connected) child.disconnect()
        const timeout = setTimeout(() => child.kill(), 8500)
        try { await done } finally { clearTimeout(timeout) }
      }
      if (store.get(dynamic.runtime)?.owner === process.pid) store.set(dynamic.runtime, null)
    },
  }
}
