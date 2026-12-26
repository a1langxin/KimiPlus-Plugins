const defaults = {budget: 15_000_000, minReminderDelta: 5000, midTurn: true, sessionStartHint: true, systemPromptBudget: true}
const storageKey = 'config-v1'
const digest = 'ada209e68a498b96632c48795f0f48d519aa30dcf52789d763611c4be5bb80ea'
const prefix = String.raw`"%LOCALAPPDATA%\KimiPlusCore\budget-hook.exe" kimi-token-budget-reminder `
const legacy = `node -e "import('data:text/javascript;base64,'+require('node:zlib').gunzipSync(Buffer.from(process.argv[6],'base64')).toString('base64'))" -- kimi-token-budget-reminder `
const events = ['SessionStart', 'UserPromptSubmit', 'PostToolUse', 'PreCompact', 'PostCompact']

function options(raw) {
  const {budget, minReminderDelta, midTurn, sessionStartHint, systemPromptBudget} = {...defaults, ...raw}
  if (!Number.isSafeInteger(budget) || budget < 1 || !Number.isSafeInteger(minReminderDelta) || minReminderDelta < 0 ||
      typeof midTurn !== 'boolean' || typeof sessionStartHint !== 'boolean' || typeof systemPromptBudget !== 'boolean') throw Error('预算和提醒间隔须填写有效整数。')
  return {budget, minReminderDelta, midTurn, sessionStartHint, systemPromptBudget}
}

export function buildHookCommand(value) {
  const config = options(value)
  return prefix + [config.budget, config.minReminderDelta, Number(config.midTurn), Number(config.sessionStartHint)].join(' ')
}

export function isManagedHook(rule) {
  if (!events.includes(rule?.event) || typeof rule.command !== 'string') return false
  const cmd = rule.command
  return (cmd.startsWith(prefix) && /^\d+ \d+ [01] [01]$/.test(cmd.slice(prefix.length))) ||
    (cmd.startsWith(legacy) && /^\d+ \d+ [01] [01] [A-Za-z0-9+/]+=*$/.test(cmd.slice(legacy.length)))
}

function storedOptions(rule) {
  const mark = rule.command.startsWith(legacy) ? legacy : prefix
  const [budget, minReminderDelta, midTurn, sessionStartHint] = rule.command.slice(mark.length).split(' ')
  return options({budget: Number(budget), minReminderDelta: Number(minReminderDelta), midTurn: midTurn === '1', sessionStartHint: sessionStartHint === '1'})
}

export function updateHookRules(rules, value, enabled) {
  const others = rules.filter(rule => !isManagedHook(rule))
  if (!enabled) return others
  const config = options(value)
  const command = buildHookCommand(config)
  const own = events.filter(event => {
    if (event === 'SessionStart') return config.sessionStartHint
    return event === 'UserPromptSubmit' || config.midTurn
  }).map(event => ({event, command, timeout: 5}))
  return [...own, ...others]
}

const signature = rules => JSON.stringify(rules.map(rule => Object.entries(rule).sort(([a], [b]) => a.localeCompare(b))))
async function readRules(ctx) {
  const config = await ctx.core.request('config.get', {})
  const rules = config?.hooks === undefined ? [] : config.hooks
  if (!config || typeof config !== 'object' || Array.isArray(config) || config.warnings?.length || !Array.isArray(rules) ||
      rules.some(rule => !rule || typeof rule.event !== 'string' || typeof rule.command !== 'string' ||
        Object.keys(rule).some(key => !['event', 'command', 'timeout', 'matcher'].includes(key)))) {
    throw Error('配置有警告或钩子格式异常，请核对 config.toml 后刷新。')
  }
  return rules
}

const hex = bytes => Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join('')
async function connect(ctx,signal) {
  const name = 'token-budget-local'
  const entry = async () => (await ctx.core.request('credentials.list',{})).items.find(item=>item.name===name)
  const current = await entry()
  if (!current?.usable) {
    if (current?.stored) throw Error('请解锁 KimiCode+ 凭据库后刷新。')
    signal?.throwIfAborted()
    await ctx.core.request('credentials.save',{name,value:hex(crypto.getRandomValues(new Uint8Array(32)))})
    if (!(await entry())?.usable) throw Error('请检查预算提醒插件的凭据权限。')
  }
  async function send(input) {
    signal?.throwIfAborted()
    const help = '请双击「公共增强核心 → 更新公共核心.vbs」，在 10 分钟内刷新面板。'
    let response, data
    try {
      response = await ctx.net.fetch('http://127.0.0.1:48177/v1/token-budget',{
        method:'POST', credential:name, headers:{'Content-Type':'application/json'}, body:JSON.stringify(input)
      },{signal})
      data = JSON.parse(response.body)
    } catch { throw Error('未连接公共增强核心。'+help) }
    if (response.status===401) throw Error(help)
    if (response.status!==200 || data?.error || !data?.value) throw Error(data?.error || help)
    return data.value
  }
  await send({action:'initialize'})
  const check = async (rules,prepare=false) => {
    const expected = hex(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature(rules)))))
    const result = await send({action:prepare?'prepare':'check',expected,digest})
    if (typeof result.ready!=='boolean' || (prepare && !result.ready)) throw Error('计数程序未就绪，请更新公共增强核心后刷新。')
    return result
  }
  check.syncAgents = (systemPromptBudget,budget) => send({action:'sync-agents',systemPromptBudget,budget})
  return check
}

export async function saveRules(ctx, previous, config, enabled, signal) {
  const latest = await readRules(ctx)
  if (signature(latest) !== signature(previous)) throw Error('钩子已被其他窗口修改，请刷新后重试。')
  const value = options(config)
  const next = updateHookRules(latest, value, enabled)
  signal?.throwIfAborted()
  const check = await connect(ctx,signal)
  await check(latest,enabled)
  await check.syncAgents(enabled && value.systemPromptBudget, value.budget)
  signal?.throwIfAborted()
  if (signature(next) === signature(latest)) return latest
  await ctx.core.request('config.save', {patch: {hooks: next}})
  const verified = await readRules(ctx)
  if (signature(verified) !== signature(next)) throw Error('保存后读到的钩子与预期不同，请刷新核对。')
  try { await check(verified) }
  catch (error) { throw Error('已提交，磁盘回读未确认。请刷新。'+error.message) }
  return verified
}

const styles = `
:host{display:block;height:100%;width:100%;min-width:0;overflow:auto;font:13px/1.55 var(--font-ui,system-ui,sans-serif);color:inherit;--ink:light-dark(#145cbc,#92c1ff);--muted:light-dark(#555e69,#b7bfcc);--line:color-mix(in srgb,currentColor 18%,transparent);--bad:light-dark(#aa3327,#ffaaa1)}
*{box-sizing:border-box;min-width:0;overflow-wrap:anywhere}header,footer,.option{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
header{padding:12px 16px;border-bottom:1px solid var(--line)}h2{flex:1;font-size:15px;margin:0}main{padding:0 16px 18px}p,small,output{display:block;font-size:12px;color:var(--muted)}
#recent{margin:16px 0;font-variant-numeric:tabular-nums}progress{display:block;width:100%;accent-color:var(--ink);margin-top:6px}form[inert]{opacity:.55}
form{padding:16px;border-radius:12px;background:color-mix(in srgb,currentColor 5%,transparent)}label{display:block;font-weight:550}
input,button{color:inherit;font:inherit;border-radius:7px;border:1px solid var(--line);padding:7px 10px;background:transparent}
input[type=number]{width:100%;margin:6px 0 0;background:light-dark(white,#22252a);font-variant-numeric:tabular-nums;border-color:color-mix(in srgb,currentColor 40%,transparent)}
button,.option label,input[type=checkbox]{cursor:pointer}button:hover{border-color:var(--ink)}button.primary{background:var(--ink);color:light-dark(white,#142842);border-color:transparent}
.option,.interval,footer{margin-top:16px}input[type=checkbox]{accent-color:var(--ink);margin:0;width:16px;height:16px}.option label{flex:1}footer{justify-content:flex-end}
small{margin-top:4px}output{margin-top:12px}.error,input:user-invalid,.invalid{color:var(--bad);border-color:var(--bad)}.invalid{display:none}input:user-invalid+.invalid{display:block}
:focus-visible{outline:2px solid var(--ink);outline-offset:2px}[hidden]{display:none!important}
`

function panel(ctx, target) {
  const host = document.createElement('section')
  host.dataset.ekdpOwned = ''
  host.lang = 'zh-CN'
  target.append(host)
  const root = host.attachShadow({mode:'open'})
  const theme = value => { host.style.colorScheme = value?.scheme === 'dark' ? 'dark' : 'light' }
  theme(ctx.ui.theme())
  const watch = ctx.ui.onThemeChange?.(theme)
  const controller = new AbortController()
  const {signal} = controller
  root.innerHTML = `<style>${styles}</style>
    <header><h2>Token 预算提醒</h2><span id="state">读取中</span><button type="button" id="refresh">刷新</button></header>
    <main><p>每发一条消息，AI 都会收到一份新的虚拟预算。用完后仍可继续工作。</p>
    <section id="recent" hidden>
      <strong></strong><progress aria-label="最近一轮主对话已用预算"></progress><small></small>
    </section>
    <form hidden>
      <label for="budget">每轮预算（Token）</label>
      <input type="number" required min="1" max="9007199254740991" step="1" name="budget" id="budget">
      <small class="invalid" id="budget-error">请输入大于 0 的整数。</small>
      <div class="option"><input type="checkbox" id="sys" name="sys"><label for="sys">在系统提示词中常驻满额预算标签（写入全局 AGENTS.md 的独立标记块）</label></div>
      <small>开启后每次模型请求都能在系统提示看到满额虚拟预算；停用提醒时自动清除。</small>
      <div class="option"><input type="checkbox" id="mid" name="mid"><label for="mid">工具调用后更新提醒</label></div>
      <small>提醒会出现在所有工具的非纯 JSON 短文本结果末尾（纯 JSON 不贴标签以保持格式干净；达到 2000 字的结果只记账不改写，防止截断）。关闭后仅在发消息时提示预算。</small>
      <div class="interval"><label for="delta">最少消耗多少 Token 再提醒</label>
      <small id="delta-hint">默认 5000，填 0 表示每个合适的步骤都提醒一次；同一步的并行工具合并提示。</small>
      <input type="number" required min="0" max="9007199254740991" step="1" name="delta" id="delta">
      <small class="invalid" id="delta-error">请输入 0 或正整数。</small></div>
      <div class="option"><input type="checkbox" id="hint" name="hint"><label for="hint">新建或恢复会话时向 AI 解释预算</label></div>
      <footer><button type="button" id="stop">停用提醒</button><button type="submit" class="primary"></button></footer>
    </form>
    <output role="status"></output>
    <p>设置需连接公共核心，提醒对所有项目生效。停用或卸载插件前，请先点「停用提醒」。</p></main>`
  const $ = selector => root.querySelector(selector)
  const form = $('form'), status = $('output'), stop = $('#stop'), refresh = $('#refresh')
  const {budget, delta, mid, hint, sys} = form.elements
  const syncInterval = () => { $('.interval').hidden = delta.disabled = !mid.checked }
  mid.onchange = syncInterval
  for (const input of [budget, delta]) {
    const sync = () => {
      const invalid = input.matches(':user-invalid')
      input.setAttribute('aria-invalid', String(invalid))
      const ids = input === delta ? ['delta-hint'] : []
      if (invalid) ids.push(`${input.id}-error`)
      input.setAttribute('aria-describedby', ids.join(' '))
    }
    input.onblur = input.oninput = input.oninvalid = sync
    sync()
  }
  let rules
  function recent(data) {
    $('#recent').hidden = !data
    if (!data) return
    const {remaining,budget,updated,agents} = data
    const bar = $('progress')
    bar.max = budget
    bar.value = budget - remaining
    $('#recent strong').textContent = `最近主对话剩余 ${remaining.toLocaleString('zh-CN')} / ${budget.toLocaleString('zh-CN')}`
    $('#recent small').textContent = `全局最近记录 · ${new Date(updated).toLocaleString('zh-CN')} · ${agents} 个子代理独立计数`
  }
  function show(value,ready=true) {
    const managed = rules.filter(isManagedHook)
    const active = managed.length > 0
    if (!active) recent(null)
    const complete = ready && signature(managed) === signature(updateHookRules([], value, true))
    $('#state').textContent = !active ? '已停用' : complete ? '已启用' : '规则待更新'
    stop.hidden = !active
    $('.primary').textContent = active ? '保存设置' : '保存并启用'
    budget.value = value.budget
    delta.value = value.minReminderDelta
    mid.checked = value.midTurn
    hint.checked = value.sessionStartHint
    sys.checked = value.systemPromptBudget
    syncInterval()
    form.hidden = false
  }
  async function run(action) {
    if (refresh.disabled || signal.aborted) return
    form.inert = refresh.disabled = true
    status.className = ''
    status.textContent = '正在核对钩子…'
    try { status.textContent = await action() }
    catch (error) {
      status.className = 'error'
      status.textContent = error.message || String(error)
    } finally { form.inert = refresh.disabled = false }
  }
  const load = () => run(async () => {
    form.hidden = true
    $('#state').textContent = '待核对'
    recent(null)
    rules = await readRules(ctx)
    const check = await connect(ctx,signal)
    const {ready,latest,warning} = await check(rules)
    const own = rules.find(isManagedHook)
    const stored = await ctx.storage.get(storageKey)
    const base = own ? storedOptions(own) : options(stored)
    show({...base, systemPromptBudget: typeof stored?.systemPromptBudget === 'boolean' ? stored.systemPromptBudget : true},ready)
    if (own) recent(latest)
    if ($('#state').textContent === '规则待更新') return '点击「保存设置」即可更新计数程序和本插件的钩子。'
    return warning || (own && !latest ? '等待下一条消息，发送后点「刷新」查看最近记录。' : '')
  })
  const save = enabled => run(async () => {
    const value = enabled ? options({budget:budget.valueAsNumber, minReminderDelta:delta.disabled && !Number.isSafeInteger(delta.valueAsNumber) ? defaults.minReminderDelta : delta.valueAsNumber, midTurn:mid.checked, sessionStartHint:hint.checked, systemPromptBudget:sys.checked}) : {...storedOptions(rules.find(isManagedHook)), systemPromptBudget:sys.checked}
    rules = await saveRules(ctx, rules, value, enabled, signal)
    show(value)
    const message = enabled ? '已保存，下条消息开始计算。' : '已移除预算提醒钩子。'
    try { await ctx.storage.set(storageKey, value) }
    catch { throw Error(message + '插件未能记住这组设置，请检查存储权限。') }
    return message
  })
  refresh.onclick = load
  form.onsubmit = event => { event.preventDefault(); save(true) }
  stop.onclick = () => save(false)
  load()
  return () => { controller.abort(); watch?.dispose(); host.remove() }
}

export function activate(ctx) {
  const title = 'Token 预算提醒'
  const view = ctx.rightPanel.mount({title, width:420, render:target => panel(ctx, target)})
  const entry = ctx.entry.add({id:'open', title, icon:'M9 2h6m-3 0v3m6 2 2-2M12 5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Zm0 4v5l3 2', open:() => view.open()})
  ctx.onDispose(() => { entry.dispose(); view.dispose() })
  if (ctx.commands) return ctx.commands.register('kimipp.token-budget-reminder.open', {
    title:'打开 Token 预算提醒', run:() => view.open()
  }).then(() => undefined, () => ({status:'跨插件入口注册失败，可从右侧「可打开」进入预算设置。'}))
}
