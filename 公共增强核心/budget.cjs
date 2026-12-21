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

module.exports = (home, folder) => ({
  handle({action,digest,expected}) {
    if (!['check','prepare'].includes(action) || !/^[0-9a-f]{64}$/.test(digest)) return {error:'请更新预算提醒插件。'}
    const disk = hooks(home).handle({action:'check'})
    if (disk.error) return disk
    const fingerprint = hash(JSON.stringify(disk.value.map(rule=>Object.entries(rule).sort(([a],[b])=>a.localeCompare(b)))))
    if (fingerprint !== expected) return {error:'磁盘钩子与会话配置不一致，请核对配置文件并刷新。'}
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
