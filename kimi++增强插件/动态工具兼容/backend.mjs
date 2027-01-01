import { resolve } from 'node:path'
import * as engine from './runtime/kap.mjs'
import { dynamicToolsFeature } from './agent-tools.mjs'

export const desktopVersion = '1.7.0'
const serverVersion = '2.10.0'

export class BackendCheckError extends Error {}

export function verifyBackendMeta(meta, host, homeDir) {
  if (meta.statusCode !== 200) throw new BackendCheckError(`本机后端状态检查失败（HTTP ${meta.statusCode}）。`)
  const { data } = meta.json()
  if (data?.server_version !== serverVersion || data.kimi_agent_protocol_version !== '1.0.0') {
    throw new BackendCheckError('本机后端版本或 KAP 协议不匹配，请核对动态工具运行包。')
  }
  if (data.dangerous_bypass_auth !== false || host !== '127.0.0.1') {
    throw new BackendCheckError('本机后端监听地址或身份验证设置异常，已停止启动。')
  }
  // KAP /meta uses node:path.resolve. The default Kimi home uses / even on Windows.
  if (data.home_dir !== resolve(homeDir)) {
    throw new BackendCheckError('本机后端返回了不同的用户目录，请核对 KIMI_CODE_HOME。')
  }
}

export async function startBackend({ port = 0, enabled, observe, features = [] } = {}) {
  const homeDir = engine.resolveKimiHome()
  const Feature = dynamicToolsFeature(engine, { homeDir, enabled, observe })
  engine.installGlobalProxyDispatcher(process.env)
  const server = await engine.startServer({
    features: [Feature, ...features], homeDir, host: '127.0.0.1', port,
    corsOrigins: ['app://renderer'], telemetry: false,
    clientKind: 'desktop', serverVersion, logLevel: 'silent',
    hostIdentity: {
      productName: engine.DESKTOP_PRODUCT_NAME, version: desktopVersion, platform: engine.DESKTOP_MSH_PLATFORM,
      displayName: engine.DESKTOP_DISPLAY_NAME, replyStyleGuide: engine.DESKTOP_REPLY_STYLE_GUIDE,
    },
  })
  const environments = server.core.accessor.get(engine.IEnvironmentService)
  async function close() {
    try { await server.close() } finally { environments.killTrackedProcessesSync() }
  }
  async function check() {
    if (!server.app.server.listening) throw new BackendCheckError('本机后端已停止监听。')
    const meta = await server.app.inject({ method: 'GET', url: '/api/v1/meta',
      headers: { authorization: 'Bearer ' + server.authTokenService.getToken() } })
    verifyBackendMeta(meta, server.host, homeDir)
  }
  try {
    await check()
    return { server, origin: `http://127.0.0.1:${server.port}`, check, close }
  } catch (error) {
    await close()
    throw error
  }
}
