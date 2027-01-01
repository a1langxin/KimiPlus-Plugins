import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {createRequire} from 'node:module'

const require = createRequire(import.meta.url)
const createSessionTitle = require('../../公共增强核心/session-title.cjs')

const OPENAI_KEY = 'sk-fake-openai-KEY-111111'
const RESP_KEY = 'sk-fake-responses-KEY-222222'
const KIMI_KEY = 'sk-fake-kimi-KEY-999999'
const ENV_KEY = 'sk-fake-env-KEY-333333'
const ALL_KEYS = [OPENAI_KEY, RESP_KEY, KIMI_KEY, ENV_KEY, 'sk-fake-bad-KEY-888888']
const PARSE_ERROR = 'config.toml 解析失败，请先在 Kimi Code 修复配置。'
const ENV_NAME = 'SESSION_TITLE_TEST_API_KEY'

const baseToml = `
default_model = "chat/flash"

[providers.chat]
type = "openai"
base_url = "https://chat.example.test/v1/"
api_key = "${OPENAI_KEY}"

[providers.resp]
type = "openai_responses"
base_url = "https://resp.example.test/v1"
api_key = "${RESP_KEY}"

[providers.kimi]
type = "kimi"
base_url = "https://api.kimi.com/coding/v1"
api_key = "${KIMI_KEY}"

[providers.nokey]
type = "openai"
base_url = "https://nokey.example.test/v1"
api_key = ""

[providers.badurl]
type = "openai"
base_url = "ftp://bad.example.test/v1"
api_key = "sk-fake-bad-KEY-888888"

[providers.envprov]
type = "openai"
base_url = "https://env.example.test/v1/"
api_key_env = "${ENV_NAME}"

[models."chat/flash"]
provider = "chat"
model = "flash-v2"

[models."chat/pro"]
provider = "chat"
model = "pro-v2"
display_name = "Pro 旗舰"

[models."resp/gpt"]
provider = "resp"
model = "gpt-x"

[models."kimi/k2"]
provider = "kimi"
model = "k2"

[models."nokey/m"]
provider = "nokey"
model = "m"

[models."badurl/m"]
provider = "badurl"
model = "m"

[models."envprov/m"]
provider = "envprov"
model = "env-x"

[models."ghost/m"]
provider = "ghost"
model = "m"
`

function fixture(t, tomlText = baseToml, env = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'session-title-test-'))
  const home = path.join(root, 'kimi-home')
  const local = path.join(root, 'local-appdata')
  fs.mkdirSync(home, {recursive: true})
  fs.mkdirSync(local, {recursive: true})
  const configFile = path.join(home, 'config.toml')
  if (tomlText !== null) fs.writeFileSync(configFile, tomlText, 'utf8')
  const savedEnv = new Map()
  for (const [name, value] of Object.entries({KIMI_CODE_HOME: home, LOCALAPPDATA: local, [ENV_NAME]: undefined, ...env})) {
    savedEnv.set(name, process.env[name])
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
  const originalFetch = globalThis.fetch
  const originalLog = console.log, originalError = console.error
  const logs = []
  console.log = (...args) => logs.push(['log', args.join(' ')])
  console.error = (...args) => logs.push(['error', args.join(' ')])
  t.after(() => {
    globalThis.fetch = originalFetch
    console.log = originalLog
    console.error = originalError
    for (const [name, value] of savedEnv) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    fs.rmSync(root, {recursive: true, force: true})
  })
  const call = (input, signal) => createSessionTitle(home).handle(input, null, signal)
  const rewrite = text => fs.writeFileSync(configFile, text, 'utf8')
  return {root, home, configFile, logs, call, rewrite}
}

function stubFetch(t, impl) {
  const calls = []
  globalThis.fetch = async (url, options) => {
    calls.push({url: String(url), options, body: options?.body ? JSON.parse(options.body) : undefined})
    return impl(url, options)
  }
  t.after(() => {})
  return calls
}

function jsonResponse(data, status = 200) {
  return {ok: status >= 200 && status < 300, status, json: async () => data, text: async () => JSON.stringify(data)}
}

function assertNoLeak(result, logs = []) {
  const raw = JSON.stringify(result) + '\n' + JSON.stringify(logs)
  for (const key of ALL_KEYS) assert.ok(!raw.includes(key), `泄露了密钥: ${key}`)
  assert.notEqual(result.code, 'CONNECT')
  assert.notEqual(result.code, 'HOST')
}

test('models 仅列出可用 openai 与 openai_responses，label 正确回退且绝不泄露 api_key', async t => {
  const f = fixture(t)
  const res = await f.call({action: 'models'})
  assert.equal(res.error, undefined)
  assert.deepEqual(res.value.models, [
    {id: 'chat/flash', label: 'chat/flash', provider: 'chat', model: 'flash-v2', type: 'openai'},
    {id: 'chat/pro', label: 'Pro 旗舰', provider: 'chat', model: 'pro-v2', type: 'openai'},
    {id: 'resp/gpt', label: 'resp/gpt', provider: 'resp', model: 'gpt-x', type: 'openai_responses'},
  ])
  assertNoLeak(res, f.logs)
})

test('models 支持 api_key_env 环境变量存在时可用且不返回变量值，变量移除后不再列出', async t => {
  const f = fixture(t, baseToml, {[ENV_NAME]: ENV_KEY})
  const listed = await f.call({action: 'models'})
  assert.ok(listed.value.models.some(item => item.id === 'envprov/m'))
  assert.ok(!JSON.stringify(listed).includes(ENV_KEY))
  delete process.env[ENV_NAME]
  const after = await f.call({action: 'models'})
  assert.ok(!after.value.models.some(item => item.id === 'envprov/m'))
  assertNoLeak(listed, f.logs)
  assertNoLeak(after, f.logs)
})

test('models 兼容 BOM 配置；config.toml 缺失时返回中文 error', async t => {
  const f = fixture(t, '﻿' + baseToml)
  const res = await f.call({action: 'models'})
  assert.equal(res.value.models.length, 3)
  fs.rmSync(f.configFile)
  const missing = await f.call({action: 'models'})
  assert.match(missing.error, /config\.toml/)
  assertNoLeak(missing, f.logs)
})

test('openai generate 拼接 /chat/completions、Bearer 头、messages 结构并清洗引号与书名号', async t => {
  const f = fixture(t)
  const calls = stubFetch(t, async () => jsonResponse({choices: [{message: {content: '\n\n《智能重构与性能优化方案》。\n忽略第二行'}}]}))
  const text = '用户讨论了代码重构和性能优化'
  const res = await f.call({action: 'generate', model: 'chat/flash', text})
  assert.deepEqual(res, {value: {title: '智能重构与性能优化方案'}})
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://chat.example.test/v1/chat/completions')
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + OPENAI_KEY)
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json')
  const body = calls[0].body
  assert.equal(body.model, 'flash-v2')
  assert.equal(body.stream, false)
  assert.equal(body.temperature, undefined)
  assert.equal(body.max_tokens, undefined)
  assert.equal(body.messages.length, 2)
  assert.equal(body.messages[0].role, 'system')
  assert.match(body.messages[0].content, /标题/)
  assert.deepEqual(body.messages[1], {role: 'user', content: text})
  assert.ok(f.logs.some(([level, line]) => level === 'log' && line.startsWith('[session-title]') && line.includes('chat/flash') && line.includes('ok')))
  assert.ok(!JSON.stringify(f.logs).includes(text))
  assertNoLeak(res, f.logs)
})

test('generate 清洗中英文引号、反引号、星号与末尾感叹号冒号', async t => {
  const f = fixture(t)
  const samples = [
    ['"修复登录超时问题。"', '修复登录超时问题'],
    ['“优化缓存命中率！”', '优化缓存命中率'],
    ["'排查内存泄漏'", '排查内存泄漏'],
    ['`修复构建脚本：`', '修复构建脚本'],
    ['**重构鉴权模块**', '重构鉴权模块'],
  ]
  for (const [raw, expected] of samples) {
    stubFetch(t, async () => jsonResponse({choices: [{message: {content: raw}}]}))
    const res = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
    assert.deepEqual(res, {value: {title: expected}}, `样例 ${raw}`)
  }
})

test('openai 响应兼容 parts 数组与 choices[0].text 兜底，超长标题硬截断到 20 字且提示词限定 8–16 字', async t => {
  const f = fixture(t)
  const calls = stubFetch(t, async () => jsonResponse({choices: [{message: {content: [{type: 'text', text: '前半段'}, {type: 'text', text: '后半段'}]}}]}))
  const parts = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.deepEqual(parts, {value: {title: '前半段后半段'}})
  assert.ok(calls[0].body.messages[0].content.includes('8–16'))
  assert.ok(calls[0].body.messages[0].content.includes('不超过 20 字'))

  stubFetch(t, async () => jsonResponse({choices: [{text: '"' + '长'.repeat(70) + '"'}]}))
  const long = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.equal(long.value.title, '长'.repeat(20))
})

test('openai_responses generate 请求 /responses 带 instructions/input 并解析 output_text', async t => {
  const f = fixture(t)
  const calls = stubFetch(t, async () => jsonResponse({output_text: '《用响应接口起的标题》'}))
  const text = '对话摘要内容'
  const res = await f.call({action: 'generate', model: 'resp/gpt', text})
  assert.deepEqual(res, {value: {title: '用响应接口起的标题'}})
  assert.equal(calls[0].url, 'https://resp.example.test/v1/responses')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + RESP_KEY)
  assert.equal(calls[0].body.model, 'gpt-x')
  assert.equal(calls[0].body.input, text)
  assert.match(calls[0].body.instructions, /标题/)
  assert.equal(calls[0].body.stream, false)
  assert.equal(calls[0].body.store, false)
  assert.equal(calls[0].body.messages, undefined)
})

test('generate 上游标题回显完整或短 api_key（长度>=4）时拒绝返回且提示不含 Key', async t => {
  const f = fixture(t)
  stubFetch(t, async () => jsonResponse({choices: [{message: {content: '标题 ' + OPENAI_KEY}}]}))
  const full = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.deepEqual(full, {error: '标题模型返回内容包含敏感信息，已拒绝写入。'})
  assertNoLeak(full, f.logs)

  f.rewrite(baseToml.replace(`api_key = "${OPENAI_KEY}"`, 'api_key = "abc1"'))
  stubFetch(t, async () => jsonResponse({choices: [{message: {content: '任务 abc1 总结'}}]}))
  const short = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.deepEqual(short, {error: '标题模型返回内容包含敏感信息，已拒绝写入。'})
  assert.ok(!JSON.stringify(short).includes('abc1'))
  assert.ok(!JSON.stringify(f.logs).includes('abc1'))

  stubFetch(t, async () => jsonResponse({choices: [{message: {content: '标题 Bearer tokensecret123 后缀'}}]}))
  const bearer = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.deepEqual(bearer, {error: '标题模型返回内容包含敏感信息，已拒绝写入。'})
})

test('HTTP 400 错误 body 回显完整对话原文与 api_key 时，对外 error 和 console.error 日志均不泄露', async t => {
  const f = fixture(t)
  const secretText = '机密对话原文-不要外泄-唯一标识-7f9a2b'
  const originalError = console.error
  const captured = []
  console.error = (...args) => captured.push(args.map(String).join(' '))
  let res
  try {
    globalThis.fetch = async () => ({
      ok: false,
      status: 400,
      text: async () => `bad request: ${secretText} key=${OPENAI_KEY}`,
      json: async () => ({error: {code: 'invalid_request_error', message: `bad ${secretText} ${OPENAI_KEY}`}}),
    })
    res = await createSessionTitle(process.env.KIMI_CODE_HOME).handle({action: 'generate', model: 'chat/flash', text: secretText}, null, undefined)
  } finally {
    console.error = originalError
  }
  assert.equal(res.error, '标题模型请求失败（HTTP 400）')
  assert.ok(captured.some(line => line.includes('invalid_request_error')))
  assert.ok(!JSON.stringify(res).includes(secretText))
  assertNoLeak(res, captured)
  assert.ok(captured.length > 0)
  for (const line of captured) assert.ok(!line.includes(secretText), `日志泄露对话原文: ${line}`)
})

test('custom_headers 合并进请求头但不能覆盖 Authorization 与 Content-Type，且不写入日志', async t => {
  const customToml = baseToml.replace('type = "openai"\nbase_url = "https://chat.example.test/v1/"',
    'type = "openai"\nbase_url = "https://chat.example.test/v1/"\ncustom_headers = { "X-Trace-Org" = "team-alpha", Authorization = "Bearer wrong", "Content-Type" = "text/plain" }')
  const f = fixture(t, customToml)
  const calls = stubFetch(t, async () => jsonResponse({choices: [{message: {content: '自定义请求头测试标题'}}]}))
  const res = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.deepEqual(res, {value: {title: '自定义请求头测试标题'}})
  assert.equal(calls[0].options.headers['X-Trace-Org'], 'team-alpha')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer ' + OPENAI_KEY)
  assert.equal(calls[0].options.headers['Content-Type'], 'application/json')
  assert.ok(!JSON.stringify(f.logs).includes('team-alpha'))
})

test('listModels 过滤缺失 model 字段的条目，保证列出的模型均可用于 generate', async t => {
  const extra = baseToml + `
[models."chat/nomodel"]
provider = "chat"
[models."chat/emptymodel"]
provider = "chat"
model = ""
`
  const f = fixture(t, extra)
  const listed = await f.call({action: 'models'})
  const ids = listed.value.models.map(m => m.id)
  assert.ok(!ids.includes('chat/nomodel'))
  assert.ok(!ids.includes('chat/emptymodel'))
  for (const id of ids) {
    stubFetch(t, async () => jsonResponse({output_text: '可用模型验证', choices: [{message: {content: '可用模型验证'}}]}))
    const gen = await f.call({action: 'generate', model: id, text: '摘要'})
    assert.ok(gen.value?.title, `${id} 应可生成标题`)
  }
})

test('openai_responses generate 解析 output 嵌套 content 中的 output_text', async t => {
  const f = fixture(t)
  stubFetch(t, async () => jsonResponse({
    output: [
      {type: 'reasoning', content: [{type: 'output_text', text: '不应包含'}]},
      {type: 'message', content: [{type: 'output_text', text: '深入排查'}, {type: 'refusal', text: '忽略'}, {type: 'output_text', text: '网络抖动'}]},
    ],
  }))
  const res = await f.call({action: 'generate', model: 'resp/gpt', text: '摘要'})
  assert.deepEqual(res, {value: {title: '深入排查网络抖动'}})
})

test('失败路径：未传 model、模型不存在、kimi 类型与无 Key 模型均返回 error 且不请求外网', async t => {
  const f = fixture(t)
  const calls = stubFetch(t, async () => { throw new Error('不应发起请求') })
  for (const input of [
    {action: 'generate', text: '摘要'},
    {action: 'generate', model: 123, text: '摘要'},
    {action: 'generate', model: 'chat/unknown', text: '摘要'},
    {action: 'generate', model: 'kimi/k2', text: '摘要'},
    {action: 'generate', model: 'nokey/m', text: '摘要'},
    {action: 'generate', model: 'badurl/m', text: '摘要'},
    {action: 'generate', model: 'envprov/m', text: '摘要'},
  ]) {
    const res = await f.call(input)
    assert.equal(typeof res.error, 'string', JSON.stringify(input))
    assert.ok(res.error.length > 0)
    assertNoLeak(res, f.logs)
  }
  assert.equal(calls.length, 0)
})

test('失败路径：空 text、非字符串 text 与超过 24000 字的 text 均拒绝', async t => {
  const f = fixture(t)
  const calls = stubFetch(t, async () => jsonResponse({choices: [{message: {content: '边界测试标题'}}]}))
  for (const text of ['', '   \n\t ', undefined, null, 42]) {
    const res = await f.call({action: 'generate', model: 'chat/flash', text})
    assert.equal(typeof res.error, 'string')
  }
  const tooLong = await f.call({action: 'generate', model: 'chat/flash', text: '字'.repeat(24001)})
  assert.match(tooLong.error, /24000/)
  assert.equal(calls.length, 0)
  const exact = await f.call({action: 'generate', model: 'chat/flash', text: '字'.repeat(24000)})
  assert.equal(exact.value.title, '边界测试标题')
  assert.equal(calls.length, 1)
})

test('失败路径：HTTP 500 返回指定格式错误且即使上游回显 Key 也不泄露', async t => {
  const f = fixture(t)
  stubFetch(t, async () => ({ok: false, status: 500, text: async () => `upstream failure key=${OPENAI_KEY}`}))
  const res = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.match(res.error, /^标题模型请求失败（HTTP 500）/)
  assertNoLeak(res, f.logs)
})

test('失败路径：返回 content 为空或纯标点时返回 error，不泄露 Key', async t => {
  const f = fixture(t)
  stubFetch(t, async () => jsonResponse({choices: [{message: {content: '  《》。。  '}}]}))
  const blank = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.equal(typeof blank.error, 'string')

  stubFetch(t, async () => jsonResponse({choices: [{message: {content: ''}}]}))
  const empty = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.equal(typeof empty.error, 'string')
  assertNoLeak(blank, f.logs)
  assertNoLeak(empty, f.logs)
})

test('失败路径：网络异常与超时返回中文友好 error 且不泄露 Key', async t => {
  const f = fixture(t)
  stubFetch(t, async () => { throw Object.assign(new Error('connect ECONNREFUSED ' + OPENAI_KEY), {code: 'ECONNREFUSED'}) })
  const offline = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.equal(typeof offline.error, 'string')
  assertNoLeak(offline, f.logs)

  stubFetch(t, async () => { throw Object.assign(new Error('The operation timed out'), {name: 'TimeoutError'}) })
  const timeout = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.match(timeout.error, /超时/)
  assertNoLeak(timeout, f.logs)
})

test('TOML 损坏时 models 与 generate 均返回明确的配置修复提示', async t => {
  const f = fixture(t, '[providers.broken\napi_key = ' + OPENAI_KEY)
  const listed = await f.call({action: 'models'})
  const gen = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'})
  assert.deepEqual(listed, {error: PARSE_ERROR})
  assert.deepEqual(gen, {error: PARSE_ERROR})
  assertNoLeak(listed, f.logs)
  assertNoLeak(gen, f.logs)
})

test('外部 signal 透传给 fetch 且错误兜底不暴露内部异常与 Key，未知 action 被拒绝', async t => {
  const f = fixture(t)
  const controller = new AbortController()
  let seenSignal
  globalThis.fetch = async (url, options) => {
    seenSignal = options.signal
    throw new Error('unexpected internal ' + OPENAI_KEY)
  }
  const res = await f.call({action: 'generate', model: 'chat/flash', text: '摘要'}, controller.signal)
  assert.ok(seenSignal instanceof AbortSignal)
  assert.equal(typeof res.error, 'string')
  assertNoLeak(res, f.logs)
  const unknown = await f.call({action: 'unknown'})
  assert.equal(typeof unknown.error, 'string')
})
