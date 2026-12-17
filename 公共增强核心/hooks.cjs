const fs = require('node:fs')
const path = require('node:path')
const utf8 = new TextDecoder('utf-8',{fatal:true})

function json(base,relative) {
  const file = path.join(base,relative)
  const stat = fs.lstatSync(file,{throwIfNoEntry:false})
  if (!stat) return undefined
  if (!stat.isFile() || stat.size>16*1024*1024 || path.relative(fs.realpathSync(base),fs.realpathSync(file))!==relative) throw Error('文件路径或大小异常')
  return JSON.parse(utf8.decode(fs.readFileSync(file)))
}

function catalog(home) {
  const plugins = path.join(home,'plugins')
  const index = json(plugins,'installed.json')
  const groups = [], warnings = []
  if (index===undefined) return {groups,warnings}
  if (!Array.isArray(index?.plugins)) throw Error('插件索引格式异常')
  for (const item of index.plugins) {
    const id = item?.id
    if (typeof id!=='string' || !/^[\w-]+(?:\.[\w-]+)*(?:@[\w-]+)?$/.test(id)) {
      warnings.push('安装记录中有无效的插件标识。')
      continue
    }
    try {
      const folder = path.join('managed',id)
      if (!path.isAbsolute(item.root) || path.relative(path.join(plugins,folder),item.root)!=='' || typeof item.enabled!=='boolean') throw Error('安装记录异常')
      let manifest = json(plugins,path.join(folder,'kimi.plugin.json'))
      if (manifest===undefined) manifest = json(plugins,path.join(folder,'.kimi-plugin','plugin.json'))
      if (manifest?.name?.toLowerCase()!==id.toLowerCase()) throw Error('清单与安装记录不一致')
      if (manifest.hooks===undefined) continue
      const hooks = manifest.hooks.map(({event,command,matcher,timeout})=>{
        if (typeof event!=='string' || typeof command!=='string' || (matcher!==undefined && typeof matcher!=='string') || (timeout!==undefined && !Number.isInteger(timeout))) throw Error('钩子格式异常')
        return {event,command,matcher,timeout}
      })
      const name = manifest.interface?.displayName
      if (hooks.length) groups.push({id,name:typeof name==='string' && name.trim() || id,enabled:item.enabled,hooks})
    } catch { warnings.push(`无法读取 ${id} 的钩子，请检查已安装的插件清单。`) }
  }
  return {groups,warnings}
}

// KAP may omit rejected hook tables without returning a warning. Never expose other domains.
function checkDisk(home) {
  const file=path.join(home,'config.toml')
  const stat=fs.lstatSync(file,{throwIfNoEntry:false})
  if (!stat) return []
  if (!stat.isFile() || stat.size>16*1024*1024) throw Error('配置文件异常')
  const {hooks=[]}=require('./vendor/smol-toml/dist/index.cjs').parse(utf8.decode(fs.readFileSync(file)))
  if (!Array.isArray(hooks)) throw Error('钩子格式异常')
  for (const h of hooks) {
    if (typeof h?.event!=='string' || typeof h.command!=='string' ||
      (h.matcher!==undefined && typeof h.matcher!=='string') ||
      (h.timeout!==undefined && !Number.isInteger(h.timeout)) ||
      Object.keys(h).some(k=>!['event','matcher','command','timeout'].includes(k))) throw Error('钩子字段异常')
  }
  return hooks
}

module.exports = home=>({
  handle({action}) {
    if (action==='check') {
      try { return {value:checkDisk(home)} }
      catch { return {error:'config.toml 格式异常或含有不支持的钩子字段，已暂停写入。'} }
    }
    if (action!=='catalog') return {error:'插件钩子仅供查看。'}
    try { return {value:catalog(home)} }
    catch { return {error:'无法读取 Kimi Code 插件安装记录，请检查 plugins/installed.json。'} }
  }
})
