const fs = require('node:fs')
const path = require('node:path')
const toml = require('./vendor/smol-toml/dist/index.cjs')

const MAX_TEXT = 24000
const MAX_CONFIG = 16 * 1024 * 1024
const TIMEOUT_MS = 45000
const SYSTEM_PROMPT = '你是会话标题生成器。请根据用户提供的对话摘要起一条精炼准确的标题（8–16 个汉字左右，最长不超过 20 字），用简短的名词短语或动作短语概括核心任务或对象（例如「修复侧边栏标题冲突」「优化表格预览样式」）。只输出标题本身，不要引号、书名号、Markdown、末尾标点或解释，不要复述完整句子。'
const QUOTE_PAIRS = [['"', '"'], ["'", "'"], ['“', '”'], ['‘', '’'], ['《', '》'], ['`', '`'], ['*', '*']]

class TitleError extends Error {}

function parseConfig(home) {
  const file = path.join(home, 'config.toml')
  let stat
  try { stat = fs.lstatSync(file) }
  catch (e) {
    if (e.code === 'ENOENT') throw new TitleError('未找到 config.toml，请先配置 Kimi Code 模型。')
    throw e
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_CONFIG) throw new TitleError('请检查 Kimi Code 配置文件类型和大小。')
  const text = fs.readFileSync(file, 'utf8')
  if (text.includes('\uFFFD')) throw new TitleError('请检查 config.toml 的 UTF-8 编码。')
  try { return toml.parse(text.replace(/^\uFEFF/, ''), {integersAsBigInt: true}) }
  catch { throw new TitleError('config.toml 解析失败，请先在 Kimi Code 修复配置。') }
}

function resolveKey(provider) {
  if (typeof provider?.api_key === 'string' && provider.api_key.trim()) return provider.api_key.trim()
  if (typeof provider.api_key_env === 'string' && provider.api_key_env.trim()) {
    const value = process.env[provider.api_key_env.trim()]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function normalizeBaseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return ''
  const base = value.trim().replace(/\/+$/, '')
  try {
    const url = new URL(base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? base : ''
  } catch { return '' }
}

function supportedProvider(provider) {
  return !!provider && typeof provider === 'object' && (provider.type === 'openai' || provider.type === 'openai_responses')
}

function resolveTarget(entry, providers) {
  if (!entry || typeof entry !== 'object' || typeof entry.model !== 'string' || !entry.model) return null
  if (typeof entry.provider !== 'string') return null
  const provider = providers[entry.provider]
  if (!supportedProvider(provider)) return null
  const apiKey = resolveKey(provider)
  const baseUrl = normalizeBaseUrl(provider.base_url)
  if (!apiKey || !baseUrl) return null
  return {entry, provider, apiKey, baseUrl}
}

function findTarget(config, modelId) {
  if (typeof modelId !== 'string' || !modelId.trim()) throw new TitleError('请指定用于生成标题的模型。')
  const entry = config.models && typeof config.models === 'object' ? config.models[modelId] : undefined
  if (!entry || typeof entry !== 'object') throw new TitleError('未在 config.toml 中找到所选模型，请重新选择。')
  const target = resolveTarget(entry, config.providers && typeof config.providers === 'object' ? config.providers : {})
  if (!target) throw new TitleError('该模型不支持自动生成标题，请确认其为 OpenAI 兼容类型并配置了有效 API Key、模型名与接口地址。')
  return target
}

function listModels(home) {
  const config = parseConfig(home)
  const providers = config.providers && typeof config.providers === 'object' ? config.providers : {}
  const models = config.models && typeof config.models === 'object' ? config.models : {}
  const result = []
  for (const [id, entry] of Object.entries(models)) {
    const target = resolveTarget(entry, providers)
    if (!target) continue
    result.push({
      id,
      label: entry.display_name || id,
      provider: entry.provider,
      model: entry.model,
      type: target.provider.type,
    })
  }
  return result
}

function cleanTitle(raw) {
  if (typeof raw !== 'string') return ''
  let line = raw.trim().split(/\r?\n/).map(item => item.trim()).find(Boolean) || ''
  let changed = true
  while (changed && line.length) {
    changed = false
    for (const [open, close] of QUOTE_PAIRS) {
      if (line.length >= 2 && line.startsWith(open) && line.endsWith(close)) {
        line = line.slice(open.length, line.length - close.length).trim()
        changed = true
        break
      }
    }
    const stripped = line.replace(/[。.！!：:]+$/u, '').trim()
    if (stripped !== line) { line = stripped; changed = true }
  }
  if (line.length > 20) line = line.slice(0, 20)
  return line
}

function openaiText(json) {
  const content = json?.choices?.[0]?.message?.content
  let text = ''
  if (typeof content === 'string') text = content
  else if (Array.isArray(content)) text = content.map(part => typeof part?.text === 'string' ? part.text : '').join('')
  if (text.trim()) return text
  return typeof json?.choices?.[0]?.text === 'string' ? json.choices[0].text : ''
}

function responsesText(json) {
  if (typeof json?.output_text === 'string' && json.output_text.trim()) return json.output_text
  const chunks = []
  for (const item of (Array.isArray(json?.output) ? json.output : [])) {
    if (item?.type !== 'message' || !Array.isArray(item.content)) continue
    for (const part of item.content) {
      if (part?.type === 'output_text' && typeof part.text === 'string') chunks.push(part.text)
    }
  }
  return chunks.join('')
}

function scrub(text, apiKey) {
  let out = String(text || '')
  if (apiKey) out = out.split(apiKey).join('***')
  return out.replace(/(Bearer\s+)[^\s"']+/gi, '$1***').replace(/sk-[A-Za-z0-9_-]{6,}/g, '***')
}

function briefError(e, apiKey) {
  return scrub(e?.message || e, apiKey).replace(/\s+/g, ' ').slice(0, 120)
}

function errorResult(e, apiKey) {
  if (e instanceof TitleError) return {error: e.message}
  return {error: '生成会话标题失败：' + briefError(e, apiKey)}
}

async function runGenerate(home, input, signal, onKey) {
  const {model, text} = input || {}
  if (typeof text !== 'string' || !text.trim()) throw new TitleError('请提供用于生成标题的对话内容。')
  if (text.length > MAX_TEXT) throw new TitleError('对话摘要过长，请控制在 24000 字以内。')
  const {entry, provider, apiKey, baseUrl} = findTarget(parseConfig(home), model)
  onKey(apiKey)
  const headers = {}
  if (provider.custom_headers && typeof provider.custom_headers === 'object' && !Array.isArray(provider.custom_headers)) {
    for (const [k, v] of Object.entries(provider.custom_headers)) {
      if (typeof v !== 'string') continue
      const lower = k.toLowerCase()
      if (lower !== 'authorization' && lower !== 'content-type') headers[k] = v
    }
  }
  headers.Authorization = 'Bearer ' + apiKey
  headers['Content-Type'] = 'application/json'
  const body = provider.type === 'openai'
    ? {model: entry.model, messages: [{role: 'system', content: SYSTEM_PROMPT}, {role: 'user', content: text}], stream: false}
    : {model: entry.model, instructions: SYSTEM_PROMPT, input: text, stream: false, store: false}
  const url = baseUrl + (provider.type === 'openai' ? '/chat/completions' : '/responses')
  const timeout = AbortSignal.timeout(TIMEOUT_MS)
  const reqSignal = signal ? AbortSignal.any([signal, timeout]) : timeout
  let res
  try {
    res = await fetch(url, {method: 'POST', headers, body: JSON.stringify(body), signal: reqSignal})
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError' || reqSignal.aborted) {
      throw new TitleError(signal?.aborted ? '生成会话标题已取消。' : '生成会话标题超时（45 秒），请稍后重试。')
    }
    throw new TitleError('无法连接标题模型服务，请检查网络与接口地址配置。')
  }
  if (!res.ok) {
    let code = ''
    try {
      const errJson = await res.json()
      const rawCode = errJson?.error?.code
      if ((typeof rawCode === 'string' || typeof rawCode === 'number') && /^[\w.-]{1,64}$/.test(String(rawCode))) code = String(rawCode)
    } catch {}
    const err = new TitleError('标题模型请求失败（HTTP ' + res.status + '）')
    if (code) err.reason = '标题模型请求失败（HTTP ' + res.status + '，code=' + code + '）'
    throw err
  }
  let json
  try { json = await res.json() }
  catch { throw new TitleError('标题模型返回了无法解析的响应。') }
  const rawText = provider.type === 'openai' ? openaiText(json) : responsesText(json)
  const title = cleanTitle(rawText)
  if (!title) throw new TitleError('标题模型未返回有效标题，请重试或更换模型。')
  const leaks = value => (apiKey.length >= 4 && value.includes(apiKey)) || scrub(value, apiKey) !== value
  if (leaks(rawText) || leaks(title)) throw new TitleError('标题模型返回内容包含敏感信息，已拒绝写入。')
  return title
}

module.exports = function createSessionTitle(home) {
  return {
    async handle(input, jobs, signal) {
      const action = input?.action
      if (action === 'models') {
        try { return {value: {models: listModels(home)}} }
        catch (e) { return errorResult(e) }
      }
      if (action !== 'generate') return {error: '不支持的会话标题操作。'}
      const started = Date.now()
      const modelId = typeof input.model === 'string' ? input.model.replace(/[\r\n\t]/g, ' ').slice(0, 80) : ''
      let apiKey = ''
      try {
        const title = await runGenerate(home, input, signal, key => { apiKey = key })
        console.log(`[session-title] model=${modelId} ok ms=${Date.now() - started} len=${title.length}`)
        return {value: {title}}
      } catch (e) {
        console.error(`[session-title] model=${modelId} fail ms=${Date.now() - started} reason=${scrub(e?.reason || e?.message || e, apiKey).replace(/\s+/g, ' ').slice(0, 120)}`)
        return errorResult(e, apiKey)
      }
    },
  }
}
