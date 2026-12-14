const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {isDeepStrictEqual:equal} = require('node:util')
const toml = require('./vendor/smol-toml/dist/index.cjs')

const services = {search:'moonshot_search',reader:'moonshot_fetch'}
const defaults = {
  search:{enabled:false,size:10,includeSummary:true,conciseSnippet:false,includeRawContent:false},
  reader:{enabled:false,reuse:true,fallback:true}
}
const digest = value=>crypto.createHash('sha256').update(value).digest('hex')
class ConfigError extends Error {}
function check(value,message) { if (!value) throw new ConfigError(message) }
function settings(type,values) {
  check(Object.hasOwn(services,type),'未知的联网服务。')
  const result = {}
  for (const [k,v] of Object.entries(defaults[type])) {
    check(typeof values?.[k]===typeof v && (k!=='size' || [5,10,20].includes(values[k])),'联网设置无效，请刷新后重试。')
    result[k] = values[k]
  }
  return result
}
function parse(text) {
  try { return toml.parse(text.replace(/^\uFEFF/,''),{integersAsBigInt:true}) }
  catch { throw new ConfigError('config.toml 解析失败，请先在 Kimi Code 修复配置。') }
}
function read(file) {
  const stat = fs.lstatSync(file)
  check(stat.isFile() && !stat.isSymbolicLink() && stat.size<=16*1024*1024,'请检查 Kimi Code 配置文件类型和大小。')
  const text = fs.readFileSync(file,'utf8')
  check(!text.includes('\uFFFD'),'请检查 config.toml 的 UTF-8 编码。')
  return text
}
function section(text,name) {
  const header = /(?:^|(?<=^\uFEFF))[ \t]*\[\[?[ \t]*[\w'"-][^\r\n]*?\]\]?[ \t]*(?:#[^\r\n]*)?\r?$/gm
  const target = new RegExp(`^\\[\\s*["']?services["']?\\s*\\.\\s*["']?${name}["']?\\s*(?:\\.|\\])`)
  const parts = [...text.matchAll(header)]
  let remaining='', source='', start=0
  for (const [i,part] of parts.entries()) {
    if (!target.test(part[0].trim())) continue
    remaining += text.slice(start,part.index)
    start = parts[i+1]?.index ?? text.length
    source += text.slice(part.index,start)
  }
  return {remaining:remaining+text.slice(start),source}
}
function replace(text,name,source,expected) {
  const {remaining} = section(text,name)
  const nl = text.includes('\r\n')?'\r\n':'\n'
  const next = remaining + (source && remaining && !remaining.endsWith('\n')?nl:'') + source
  const before = parse(text), after = parse(next)
  check(equal(after.services?.[name],expected),'无法单独切换该联网配置，请检查 services 的表结构。')
  for (const data of [before,after]) {
    if (data.services) {
      delete data.services[name]
      if (!Object.keys(data.services).length) delete data.services
    }
  }
  check(equal(before,after),'无法无损更新联网配置，请核对 config.toml。')
  return next
}
function fingerprint(value) {
  return digest(value===undefined?'absent':toml.stringify({service:value}))
}
function backup(file,text) {
  const suffix = Date.now()+'-'+crypto.randomUUID()
  fs.writeFileSync(file+'.'+suffix+'.bak',text,{flag:'wx',mode:0o600})
  return suffix
}
function commit(file,original,next) {
  if (next===original) return
  const temp = file+'.'+crypto.randomUUID()+'.tmp'
  try {
    fs.writeFileSync(temp,next,{flag:'wx',mode:0o600})
    check(read(temp)===next && read(file)===original,'配置已发生变化，请刷新后重试。')
    fs.renameSync(temp,file)
    check(read(file)===next,'配置写入后发生变化，请重新检查联网设置。')
  } finally { fs.rmSync(temp,{force:true}) }
}

module.exports = function webConfig(store,home,port) {
  const file = path.join(home,'config.toml')
  const record = 'web-routes.json'
  let state
  try { state = store.get(record) || {revision:'',settings:defaults,routes:{}} }
  catch { throw new ConfigError('无法读取 web-routes.json，请检查公共核心的联网设置。') }
  const endpoint = type=>`http://127.0.0.1:${port()}/v1/web/${type==='search'?'search':'fetch'}`
  function owned(type,entry,route) {
    return !!route && typeof entry?.api_key==='string' && digest(entry.api_key)===route.digest &&
      equal(entry,Object.assign(Object.create(null),{base_url:endpoint(type),api_key:entry.api_key}))
  }
  function view() {
    const current = parse(read(file)).services
    const active = {},conflict = {}
    for (const [type,name] of Object.entries(services)) {
      const route = state.routes[type], entry = current?.[name]
      active[type] = owned(type,entry,route)
      conflict[type] = !active[type] && (route ? fingerprint(entry)!==route.previous : entry?.base_url===endpoint(type))
    }
    return {revision:state.revision,settings:state.settings,defaults,active,conflict}
  }
  function change(types,enabled,values) {
    const original = read(file)
    let text = original
    const next = structuredClone(state)
    if (values) {
      next.revision = crypto.randomUUID()
      next.settings[types[0]] = values
    }
    for (const type of types) {
      const name = services[type], entry = parse(text).services?.[name]
      let route = next.routes[type]
      const active = owned(type,entry,route)
      if (enabled) {
        const prefix = type==='search'?'KIMI_WEB_SEARCH_':'KIMI_WEB_FETCH_'
        check(!process.env[prefix+'BASE_URL']?.trim() && !process.env[prefix+'API_KEY']?.trim(),'环境变量覆盖了联网服务，请先清除 '+prefix+'BASE_URL / API_KEY。')
        if (active) continue
        check(entry?.base_url!==endpoint(type) && (!route || fingerprint(entry)===route.previous),'外部已修改联网配置，请先保存「Kimi Code 默认」再重新启用。')
        const key = crypto.randomBytes(32).toString('hex')
        const target = Object.assign(Object.create(null),{base_url:endpoint(type),api_key:key})
        const sectionText = toml.stringify({services:{[name]:target}}).replace(/\n/g,text.includes('\r\n')?'\r\n':'\n')
        text = replace(text,name,sectionText,target)
        if (!route) route = {backup:backup(file,original),previous:fingerprint(entry)}
        next.routes[type] = {...route,digest:digest(key)}
      } else {
        if (active) {
          check(/^\d+-[\da-f-]{36}$/.test(route.backup),'无法定位联网配置备份。')
          const prior = read(file+'.'+route.backup+'.bak'), previous = parse(prior).services?.[name]
          check(fingerprint(previous)===route.previous,'原联网配置备份已变更，请核对后再恢复。')
          text = replace(text,name,section(prior,name).source,previous)
        } else check(entry?.base_url!==endpoint(type),'本机联网配置已被修改，请核对 config.toml 与备份。')
        if (values) delete next.routes[type]
      }
    }
    if (text===original && !values) return
    if (text!==original && values && !enabled) backup(file,original)
    if (enabled) store.set(record,next)
    try { commit(file,original,text) }
    catch (error) {
      if (enabled && read(file)!==text) store.set(record,state)
      else if (enabled) state=next
      throw error
    }
    if (!enabled) store.set(record,next)
    state = next
  }
  return {
    view,
    get settings(){return state.settings},
    authorize(type,key){return !!key && state.settings[type].enabled && digest(key)===state.routes[type]?.digest},
    save({type,values,revision}) {
      check(revision===state.revision,'设置已被其他面板更新，请刷新后再保存。')
      const clean = settings(type,values)
      change([type],clean.enabled,clean)
      return view()
    },
    sync(enabled) {
      let failure
      for (const type of Object.keys(services)) {
        if (!state.settings[type].enabled) continue
        try { change([type],enabled) } catch (e) { failure=e }
      }
      if (failure && !enabled) throw failure
    }
  }
}
module.exports.ConfigError = ConfigError
