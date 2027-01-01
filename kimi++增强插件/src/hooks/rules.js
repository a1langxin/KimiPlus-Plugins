const events = {
  PreToolUse:['工具调用前','工具名','^(Write|Edit|Bash)$'],
  PostToolUse:['工具执行成功后','工具名','^Write$'],
  PostToolUseFailure:['工具执行失败或被阻止后','工具名','^Bash$'],
  PermissionRequest:['等待用户授权前','工具名','^Edit$'],
  PermissionResult:['用户完成授权选择后','工具名','^Bash$'],
  UserPromptSubmit:['用户发送消息时','消息正文','^检查'],
  UserPromptQueued:['消息进入等待队列时','消息正文','^继续'],
  TurnStarted:['新一轮对话开始时','触发来源','^(user|task)$'],
  Stop:['本轮对话完成后'],
  StopFailure:['本轮对话出错后','错误类型','timeout'],
  Interrupt:['用户中断本轮对话时'],
  SessionStart:['新建或恢复会话时','启动方式','^(startup|resume)$'],
  SessionEnd:['退出或归档会话时','结束方式','^(exit|archive)$'],
  SessionHeartbeat:['会话运行期间每 60 秒'],
  SubagentStart:['子智能体开始工作前','子智能体名称','^explore$'],
  SubagentStop:['子智能体成功完成后','子智能体名称','^coder$'],
  TaskStarted:['后台任务开始时','任务类型','^(agent|process|question)$'],
  PreCompact:['压缩上下文前','压缩方式','^(manual|auto)$'],
  PostCompact:['压缩上下文后','压缩方式','^auto$'],
  Notification:['后台任务状态变化时','通知类型','^task\\.completed$']
}

class Issue extends Error {}
function ensure(ok,message) { if (!ok) throw new Issue(message) }
function validate(rule) {
  ensure(rule && Object.hasOwn(events,rule.event),'请选择当前版本支持的事件。')
  ensure(typeof rule.command==='string' && rule.command.trim(),'请输入命令。')
  if (rule.matcher!==undefined) {
    ensure(typeof rule.matcher==='string','匹配条件应为文本。')
    try { new RegExp(rule.matcher) } catch { throw new Issue('匹配条件的正则表达式无效，请检查括号和转义。') }
  }
  const n=rule.timeout
  ensure(n===undefined || (Number.isInteger(n) && n>=1 && n<=600),'超时时间应为 1 到 600 之间的整数。')
}

const signature = rows=>JSON.stringify(rows,(_,value)=>value && typeof value==='object' && !Array.isArray(value)
  ? Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])) : value)
async function fingerprint(rules) {
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(signature(rules)))
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('')
}
const active = rows=>rows.filter(row=>row.enabled).map(row=>row.rule)
const paused = rows=>rows.flatMap(({enabled,rule},index)=>enabled?[]:[{index,rule}])
const changed='钩子已被其他窗口修改，请刷新后重试。'

export function hookStore(ctx,checkDisk) {
  const key='paused-hooks-v1'
  async function read() {
    const [config,state]=await Promise.all([ctx.core.request('config.get',{}),ctx.storage.get(key)])
    ensure(config && !config.warnings?.length,'Kimi Code 配置有警告，请先检查 config.toml，再刷新。')
    const rules=config.hooks===undefined?[]:config.hooks
    ensure(Array.isArray(rules),'钩子配置格式异常，已暂停写入。')
    const rows=rules.map(rule=>({rule,enabled:true}))
    ensure(state==null || Array.isArray(state.paused),'停用记录异常，已暂停写入。')
    let saved=state?.paused ?? []
    if (state?.pending) {
      const hash=await fingerprint(rules)
      if (hash===state.pending.after) saved=state.pending.paused
      else ensure(hash===state.pending.before,'上次切换尚未确认，且配置已有其他修改。已保留停用记录，请先核对配置。')
    }
    ensure(Array.isArray(saved),'无法读取停用记录。')
    for (const {index,rule} of saved) {
      ensure(Number.isSafeInteger(index) && index>=0 && rule,'停用记录异常。')
      rows.splice(index,0,{rule,enabled:false})
    }
    return rows
  }
  async function save(previous,next) {
    for (const row of next) validate(row.rule)
    const before=active(previous), after=active(next)
    const oldPaused=paused(previous), newPaused=paused(next)
    const writeConfig=signature(before)!==signature(after)
    const writeStorage=signature(oldPaused)!==signature(newPaused)
    ensure(signature(await read())===signature(previous),changed)
    if (writeConfig) ensure(signature(await checkDisk())===signature(before),'磁盘钩子与会话配置不一致，请核对配置文件并刷新。')
    if (writeConfig && writeStorage) {
      const pending={before:await fingerprint(before),after:await fingerprint(after),paused:newPaused}
      await ctx.storage.set(key,{paused:oldPaused,pending})
    }
    if (writeConfig) {
      // Keep the recovery record until the backend and the file agree.
      try {
        await ctx.core.request('config.save',{patch:{hooks:after}})
      } catch (error) {
        if (writeStorage && signature(await checkDisk())===signature(before) && signature(await read())===signature(previous)) {
          await ctx.storage.set(key,{paused:oldPaused})
        }
        throw error
      }
      let verified=false
      try { verified=signature(await checkDisk())===signature(after) } catch {}
      ensure(verified,'已提交，但无法确认磁盘配置。请刷新并核对 config.toml。')
      if (writeStorage) ensure(signature(await read())===signature(next),changed)
    }
    if (writeStorage) await ctx.storage.set(key,{paused:newPaused})
    const actual=await read()
    ensure(signature(actual)===signature(next),'保存后读取的规则与预期不一致，请刷新核对。')
    return actual
  }
  return {read,save}
}

async function coreRequest(ctx,signal,action) {
  const name='hooks-local'
  const entry=async()=> (await ctx.core.request('credentials.list',{})).items.find(x=>x.name===name)
  const current=await entry()
  if (!current?.usable) {
    ensure(!current?.stored,'请解锁 KimiCode+ 凭据库后刷新插件列表。')
    signal.throwIfAborted()
    const value=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('')
    await ctx.core.request('credentials.save',{name,value})
    ensure((await entry())?.usable,'请检查钩子插件的凭据权限。')
  }
  async function send(action) {
    signal.throwIfAborted()
    const response=await ctx.net.fetch('http://127.0.0.1:48177/v1/hooks',{
      method:'POST',credential:name,headers:{'Content-Type':'application/json'},body:JSON.stringify({action})
    },{signal})
    const data=JSON.parse(response.body)
    ensure(response.status===200 && !data.error,data.error || '请更新公共增强核心至 1.9 后刷新。')
    return data.value
  }
  await send('initialize')
  return send(action)
}
