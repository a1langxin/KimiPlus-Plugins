const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const hooks = require('./hooks.cjs')

const hash = data => crypto.createHash('sha256').update(data).digest('hex')
const name = 'budget-hook.exe'
const source = path.resolve(__dirname, '../Token 预算提醒', name)

function executable(file) {
  const stat = fs.lstatSync(file, {throwIfNoEntry:false})
  if (!stat) return
  if (!stat.isFile() || stat.size > 8*1024*1024) throw Error('程序文件异常')
  return fs.readFileSync(file)
}

function prepare(file, digest) {
  const bytes = executable(source)
  if (!bytes || hash(bytes) !== digest) return {error:'插件与套件内的计数程序不一致，请从同一套件更新插件。'}
  const temp = file+'.'+crypto.randomUUID()
  fs.writeFileSync(temp, bytes, {flag:'wx'})
  try { fs.renameSync(temp, file) } finally { fs.rmSync(temp, {force:true}) }
  if (hash(executable(file)) !== digest) throw Error('程序校验失败')
}

function latest(home) {
  const dir = path.join(home,'token-budget-reminder','state')
  if (!fs.existsSync(dir)) return null
  let newest = 0, file
  for (const item of fs.readdirSync(dir, {withFileTypes:true})) {
    if (!item.isFile() || !/^[\w-]{1,128}\.json$/.test(item.name)) continue
    const candidate = path.join(dir,item.name)
    const stat = fs.lstatSync(candidate, {throwIfNoEntry:false})
    if (!stat?.isFile() || stat.size > 1024*1024 || stat.mtimeMs <= newest) continue
    newest = stat.mtimeMs
    file = candidate
  }
  if (!file) return null
  const {updated,budget,maxUsed,children} = JSON.parse(fs.readFileSync(file,'utf8'))
  if (!updated) return null
  if (![updated,budget,maxUsed].every(Number.isSafeInteger) || budget<=0 || maxUsed<0) throw Error('计数异常')
  return {updated,budget,remaining:Math.max(0,budget-maxUsed),agents:Object.keys(children || {}).length}
}

const startMark = '<!-- token-budget-reminder:start -->'
const endMark = '<!-- token-budget-reminder:end -->'
const blockPattern = /<!-- token-budget-reminder:start -->[\s\S]*?<!-- token-budget-reminder:end -->/g

function renderBlock(budget) {
  return `${startMark}\n<total_tokens>${budget} tokens left</total_tokens>\n以上是虚拟工作预算提示，仅作工作节奏参考，不代表真实账户额度或上下文窗口。\n${endMark}`
}

function removeBlock(current) {
  let next = current.replace(/(?:\r?\n){2}<!-- token-budget-reminder:start -->[\s\S]*?<!-- token-budget-reminder:end -->/g, '')
  next = next.replace(blockPattern, '')
  return next.trim() === '' ? '' : next
}

function syncAgents(home, enabled, budget) {
  if (typeof home !== 'string' || !path.isAbsolute(home)) throw Error('用户目录异常')
  if (typeof enabled !== 'boolean' || !Number.isSafeInteger(budget) || budget < 1) throw Error('常驻开关或预算值异常')
  const file = path.join(home, 'AGENTS.md')
  const exists = fs.existsSync(file)
  if (!exists && !enabled) return
  const current = exists ? fs.readFileSync(file, 'utf8') : ''
  let next
  if (enabled) {
    const block = renderBlock(budget)
    if (current.includes(startMark)) {
      let used = false
      next = current.replace(blockPattern, () => {
        if (used) return ''
        used = true
        return block
      })
    } else {
      const sep = current === '' ? '' : '\n\n'
      next = current + sep + block
    }
  } else {
    next = removeBlock(current)
  }
  if (next !== current) fs.writeFileSync(file, next, 'utf8')
}

function trySyncAgents(home, enabled, budget) {
  try {
    syncAgents(home, enabled, budget === undefined ? 15000000 : budget)
    return null
  } catch (error) {
    return {error:'无法同步全局 AGENTS.md 的预算标签：' + (error?.code || error?.message || String(error))}
  }
}

module.exports = (home, folder) => ({
  handle({action,digest,expected,systemPromptBudget,budget}) {
    if (action === 'sync-agents') {
      const failure = trySyncAgents(home, systemPromptBudget, budget)
      return failure || {value:{synced:systemPromptBudget}}
    }
    if (!['check','prepare'].includes(action) || !/^[0-9a-f]{64}$/.test(digest)) return {error:'请更新预算提醒插件。'}
    const disk = hooks(home).handle({action:'check'})
    if (disk.error) return disk
    const fingerprint = hash(JSON.stringify(disk.value.map(rule=>Object.entries(rule).sort(([a],[b])=>a.localeCompare(b)))))
    if (fingerprint !== expected) return {error:'磁盘钩子与会话配置不一致，请核对配置文件并刷新。'}
    if (systemPromptBudget !== undefined) {
      const failure = trySyncAgents(home, systemPromptBudget, budget)
      if (failure) return failure
    }
    try {
      const file = path.join(folder,name)
      const current = executable(file)
      let ready = !!current && hash(current) === digest
      if (!ready && action === 'prepare') {
        const failure = prepare(file,digest)
        if (failure) return failure
        ready = true
      }
      try { return {value:{ready,latest:latest(home)}} }
      catch { return {value:{ready,warning:'最近的预算记录读取失败，请发送新消息后刷新。'}} }
    } catch { return {error:'无法核对或更新预算计数程序，请检查公共核心目录权限，等正在执行的工具结束后重试。'} }
  }
})
