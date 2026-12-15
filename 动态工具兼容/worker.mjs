import { join } from 'node:path'
import core from '../公共增强核心/core.cjs'
import dynamic from '../公共增强核心/dynamic.cjs'
import { startBackend, BackendCheckError } from './backend.mjs'

// A private IPC child of the launcher. No configuration or KAP credentials cross the channel.
if (!process.connected) throw Error('请使用动态工具启动入口。')
const store = core.profile(join(process.env.LOCALAPPDATA, 'KimiPlusCore'))
const port = Number(process.argv[2])
let backend, closing = false, timer
function enabled() {
  try { return dynamic.options(store).enabled } catch { return false }
}
async function stop(code) {
  if (closing) return
  closing = true
  clearTimeout(timer)
  setTimeout(() => process.exit(code), 6000).unref()
  try { await backend?.close() } finally { process.exit(code) }
}
process.once('disconnect', () => stop(0))
async function heartbeat() {
  if (closing) return
  try {
    await backend.check()
    if (!closing) process.send({ state: 'ready', port: backend.server.port })
  } catch {
    if (!closing) process.send({ state: 'offline' })
    if (!backend.server.app.server.listening) return stop(1)
  }
  if (!closing) timer = setTimeout(heartbeat, 5000)
}
try {
  backend = await startBackend({ port, enabled })
  if (port && backend.server.port !== port) throw Error('port')
  await heartbeat()
} catch (error) {
  if (process.connected) process.send({ state: 'failed', code: error instanceof BackendCheckError ? 'META' : error?.code })
  await stop(1)
}
