import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { dirname, join, resolve } from 'node:path'
import { existsSync } from 'node:fs'
import { inform } from '../公共增强核心/windows.cjs'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import core from '../公共增强核心/core.cjs'
import dynamic from '../公共增强核心/dynamic.cjs'
import { supervise } from './supervisor.mjs'

export async function checkDesktop(executable, version) {
  const powershell = join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe')
  const { stdout } = await promisify(execFile)(powershell, ['-NoProfile', '-NonInteractive', '-Command', `
    $ErrorActionPreference='Stop'
    $file=Get-Item -LiteralPath $env:KIMIPP_DESKTOP -ErrorAction Stop
    $running=[Diagnostics.Process]::GetProcessesByName('Kimi Code') | Where-Object SessionId -eq ([Diagnostics.Process]::GetCurrentProcess().SessionId)
    [pscustomobject]@{name=$file.Name; product=$file.VersionInfo.ProductName; version=$file.VersionInfo.FileVersion; busy=[bool]$running} | ConvertTo-Json -Compress
  `], { env: { ...process.env, KIMIPP_DESKTOP: executable }, windowsHide: true, timeout: 15000 })
  const info = JSON.parse(stdout)
  if (info.name !== 'Kimi Code.exe' || info.product !== 'Kimi Code' || info.version !== version) return 'version'
  return info.busy ? 'busy' : 'ready'
}

export async function runDesktop(backend, executable, args = [], env = process.env) {
  try {
    const desktop = spawn(executable, args, { cwd: dirname(executable), stdio: 'ignore',
      env: backend ? { ...env, KIMI_SERVER_URL: backend.origin } : env })
    const [code] = await once(desktop, 'exit')
    if (code !== 0) throw Error('桌面端未正常退出。')
  } finally { await backend?.close() }
}

async function launch() {
  const folder = join(process.env.LOCALAPPDATA, 'KimiPlusCore')
  const store = core.profile(folder)
  const mode = process.argv[2]
  const login = mode === '--login'
  const automatic = login || mode === '--handoff'
  const pref = dynamic.options(store)
  if (automatic && (!pref.enabled || (login && !pref.openAtLogin))) return
  // Win32 releases this named pipe automatically on exit, even after a crash.
  const lock = createServer(socket => socket.destroy())
  const id = createHash('sha256').update(folder.toLowerCase()).digest('hex')
  for (let n = 0; ; n++) {
    try {
      lock.listen('\\\\.\\pipe\\kimipp-desktop-' + id)
      await once(lock, 'listening')
      break
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err
      // On handoff the previous launcher may still be draining a KAP server.
      if (mode !== '--handoff' || n >= 20) return login ? undefined : '已有动态工具入口正在运行，请切回 Kimi Code。'
      await delay(500)
    }
  }
  try { return await open(store, pref, automatic ? undefined : mode, login) }
  finally { lock.close() }
}

async function open(store, pref, file, login) {
  const [major, minor] = process.versions.node.split('.').map(Number)
  if (major < 24 || major === 24 && minor < 16) return '请安装 Node.js 24.16 或更高版本。'
  if (process.env.KIMI_SERVER_URL) return '检测到已有外部服务地址。请先确认当前 Kimi Code 的连接设置。'
  const executable = file ? resolve(file) : [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles]
    .filter(Boolean).map(root => join(root, 'Kimi Code/Kimi Code.exe')).find(existsSync)
  if (!executable || !existsSync(executable)) return '找不到客户端。请将安装目录中的 Kimi Code.exe 拖到动态工具启动文件上。'
  let runtime, status, backend
  try { runtime = await import('./backend.mjs') }
  catch { return '加载动态工具运行包失败，请检查 backend.mjs、agent-tools.mjs 和 runtime\\kap.mjs 是否完整。' }
  try { status = await checkDesktop(executable, runtime.desktopVersion) }
  catch { return '无法读取客户端版本或进程状态，请检查 Windows PowerShell 和 Kimi Code.exe。' }
  if (status === 'busy') return login ? undefined : '请先从托盘完全退出 Kimi Code，再打开动态工具入口。'
  if (status === 'version') return `当前兼容包适用于 Kimi Code ${runtime.desktopVersion}。请使用原入口启动或更新兼容包。`
  if (!pref.enabled) return runDesktop(null, executable)
  try { backend = await supervise(store, process.env, text => inform(text).catch(() => {})) }
  catch (error) {
    if (error?.code === 'META') return '本机后端自检失败，请核对 Kimi 用户目录、后端版本和身份验证设置。'
    if (['EACCES', 'EPERM'].includes(error?.code)) return '启动本机后端时访问被拒绝，请检查用户目录及本机监听权限。'
    const code = /^[A-Z][A-Z0-9_]{1,40}$/.test(error?.code) ? error.code : 'KAP_START'
    return `本机 KAP 服务启动失败（${code}）。请保留提示并从原入口启动。`
  }
  try { await runDesktop(backend, executable) }
  catch { return '桌面端启动、运行或关闭异常。请完全退出后重试，或使用原入口启动。' }
}

if (import.meta.main === undefined) throw Error('请安装 Node.js 24.16 或更高版本。')
if (import.meta.main) {
  const problem = await launch().catch(() => '无法启动动态工具后端，请检查客户端版本、运行文件及用户目录权限。')
  if (problem) await inform(problem)
  process.exit(0)
}
