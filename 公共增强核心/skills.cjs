const fs = require('node:fs')
const path = require('node:path')
const {createHash,randomUUID} = require('node:crypto')
const yaml = require('./vendor/js-yaml/dist/js-yaml.min.js')
const windows = require('./windows.cjs')
const limit = 1024*1024
const hash = data => createHash('sha256').update(data).digest('hex')
const key = file => path.resolve(file).toLowerCase()
const stat = file => fs.lstatSync(file,{throwIfNoEntry:false})
class Problem extends Error {}
function check(ok,message) { if (!ok) throw new Problem(message) }
function parse(source,fallback) {
  check(typeof source==='string' && Buffer.byteLength(source)<=limit && !source.includes('\0'),'技能须为 1 MB 以内的 UTF-8 文本。')
  const lines=source.split(/\r?\n/), header=lines[0].trim()==='---'
  let data={}
  if (header) {
    const end=lines.findIndex((line,i)=>i>0 && line.trim()==='---')
    check(end>0,'请用单独一行 --- 结束 YAML。')
    try { data=yaml.load(lines.splice(0,end+1).slice(1,-1).join('\n'))??{} }
    catch { throw new Problem('请检查 SKILL.md 顶部的 YAML 格式和重复字段。') }
  }
  check(data && typeof data==='object' && !Array.isArray(data),'技能头须为 YAML 字段。')
  const text=value=>typeof value==='string'?value.trim():''
  const name=text(data.name)||fallback, description=text(data.description)||(fallback && lines.find(x=>x.trim())?.trim().slice(0,240))
  check(name && description,'请在两行 --- 之间填写 name 和 description。')
  check(data.type===undefined || ['prompt','inline','flow','reference'].includes(text(data.type)),'Kimi 不支持此技能类型。')
  const children=meta=>meta?.['has-sub-skill']===true || meta?.hasSubSkill===true
  return {name,description:description.slice(0,4096),children:children(data)||children(data.metadata)}
}
function ensureDir(base,dir) {
  const relative=path.relative(base,dir)
  check(!path.isAbsolute(relative) && !relative.split(path.sep).includes('..'),'目录位置无效。')
  let current=base
  for (const part of ['',...relative.split(path.sep).filter(Boolean)]) {
    current=path.join(current,part)
    if (!stat(current)) fs.mkdirSync(current)
    check(stat(current).isDirectory() && !stat(current).isSymbolicLink(),'不能写入链接目录。')
  }
}
function write(file,source,revision) {
  const temp=file+'.'+randomUUID()+'.tmp'
  try {
    fs.writeFileSync(temp,source,{flag:'wx',mode:0o600})
    check(!stat(file).isSymbolicLink() && hash(fs.readFileSync(file))===revision,'文件已在其他地方修改，请重新打开。')
    fs.renameSync(temp,file)
    check(hash(fs.readFileSync(file))===hash(source),'写入后校验失败，请刷新。')
  } finally { fs.rmSync(temp,{force:true}) }
}
module.exports = function skills(home,userHome) {
  const roots=[path.join(userHome,'.agents','skills'),path.join(home,'skills')]
  const prefix='.kimipp-off-'
  const maskDir=name=>path.join(roots[1],prefix+hash(name.toLowerCase()))
  const maskText=name=>`---\nname: ${JSON.stringify(name)}\ndescription: "Kimi++ · 已停用"\ntype: reference\ndisable-model-invocation: true\n---\n`
  function readMask(dir) {
    const file=path.join(dir,'SKILL.md')
    check(stat(dir)?.isDirectory() && !stat(dir).isSymbolicLink() && stat(file)?.isFile() && stat(file).size<=limit,'停用标记目录异常。')
    const source=fs.readFileSync(file,'utf8'), {name}=parse(source)
    check(key(maskDir(name))===key(dir) && source===maskText(name),'停用标记已被外部修改。')
    return name
  }
  function setEnabled(name,enabled) {
    const dir=maskDir(name), file=path.join(dir,'SKILL.md')
    ensureDir(home,roots[1])
    if (enabled) {
      check(readMask(dir).toLowerCase()===name.toLowerCase(),'停用标记已变化，请刷新。')
      fs.unlinkSync(file)
      try { fs.rmdirSync(dir) } catch {}
      check(!stat(file),'清除停用标记失败。')
    } else {
      check(!stat(dir),'停用标记位置已被占用，请先检查 Kimi 技能目录。')
      fs.mkdirSync(dir)
      try { fs.writeFileSync(file,maskText(name),{flag:'wx',mode:0o600}) }
      catch(e) { try { fs.rmdirSync(dir) } catch {} throw e }
      check(readMask(dir)===name,'写入停用标记失败。')
    }
  }
  function scan() {
    const items=[], warnings=[], masks=new Map()
    let legacy=new Set()
    try { legacy=new Set(JSON.parse(fs.readFileSync(path.join(home,'enhanced-skills.json'),'utf8')).map(key)) }
    catch(e) { if (e.code!=='ENOENT') warnings.push('无法读取旧版停用记录。') }
    function walk(root,dir,depth=0,parent='',locked=false) {
      if (depth>8 || !stat(dir)) return
      const entries=fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)
      for (const entry of entries) {
        const unit=path.join(dir,entry.name), link=entry.isSymbolicLink()
        if (!depth && root===roots[1] && /^\.kimipp-off-[0-9a-f]{64}$/i.test(entry.name)) {
          try {
            const name=readMask(unit)
            masks.set(name.toLowerCase(),name)
          } catch { warnings.push('停用标记异常，请检查 '+unit) }
          continue
        }
        const flat=depth===0 && entry.name.endsWith('.md') && entry.name!=='SKILL.md' && entry.isFile()
        if (!flat && !entry.isDirectory() && !link) continue
        const file=flat?unit:path.join(unit,'SKILL.md')
        try {
          if (link && !fs.statSync(unit).isDirectory()) continue
          const info=stat(file)
          if (!info) {
            if (!link && !entry.name.startsWith('.') && entry.name!=='node_modules') walk(root,unit,depth+1,parent,locked)
            continue
          }
          if (!info.isFile() && !info.isSymbolicLink()) continue
          const id=hash(key(unit))
          const size=fs.statSync(file).size, source=size<=limit?fs.readFileSync(file):null
          let meta, issue=''
          try { meta=parse(source?.toString('utf8'),flat?entry.name.slice(0,-3):undefined) }
          catch(e) { issue=e.message }
          let name=meta?.name||entry.name
          if (parent && name!==parent && !name.startsWith(parent+'.')) name=parent+'.'+name
          const revision=source?hash(source):null
          const editable=!!revision && !depth && !flat && !link && !info.isSymbolicLink() && !locked
          const precedesMask=root===roots[1] && !depth && !flat && entry.name<path.basename(maskDir(name))
          items.push({id,name,description:meta?.description||'',issue,revision,editable,link,flat,precedesMask,
            path:file,original:file,legacy:legacy.has(key(file)),group:root===roots[0]?'我的技能 · .agents':'我的技能 · Kimi Code',unit})
          if (meta?.children && !link) walk(root,unit,depth+1,name,locked)
        } catch { warnings.push('无法读取 '+unit) }
      }
    }
    for (const root of roots) {
      try { walk(root,root,0,'',!!(stat(root)?.isSymbolicLink()||stat(path.dirname(root))?.isSymbolicLink())) }
      catch { warnings.push('无法扫描 '+root) }
    }
    const groups=new Map()
    for (const item of items) {
      const name=item.name.toLowerCase()
      if (!groups.has(name)) groups.set(name,[])
      groups.get(name).push(item)
    }
    for (const [name,group] of groups) for (const item of group) {
      item.enabled=!masks.has(name)
      item.legacy &&= item.enabled
      item.duplicate=group.length>1
      item.reason=group.some(x=>x.precedesMask)?'该目录优先级高于 Kimi 停用标记，无法停用。':''
      item.canToggle=!!item.revision && (!item.enabled || (!item.issue && !item.reason))
    }
    for (const [normalized,name] of masks) if (!groups.has(normalized)) {
      const dir=maskDir(name)
      items.push({id:hash(key(dir)),name,description:'原技能已改名或移除，开启可清除停用记录。',enabled:false,orphan:true,
        path:dir,original:dir,group:'我的技能 · 失效记录',revision:hash(maskText(name)),canToggle:true})
    }
    return {items,warnings}
  }
  async function handle(input) {
    const {items,warnings}=scan(), {action,id,revision}=input
    if (action==='list') return {items:items.map(({unit,precedesMask,...row})=>row),warnings}
    const unique=name=>check(!items.some(x=>x.id!==id && x.name.toLowerCase()===name.toLowerCase()),'已有同名技能，请换一个名称。')
    if (action==='create') {
      const {name,description,body}=input
      check(!id && typeof name==='string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name) && name.length<=64 && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(name),'名称须为 1–64 个小写字母、数字或短横线，并避开系统保留名称。')
      check(typeof description==='string' && description.trim() && description.length<=1024 && typeof body==='string' && body.trim() && Buffer.byteLength(body)<=900000,'请填写说明和正文，正文最多 900 KB。')
      unique(name)
      const source=`---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description.trim())}\n---\n\n${body}\n`
      parse(source)
      const root=roots[0], dir=path.join(root,name), file=path.join(dir,'SKILL.md')
      ensureDir(path.dirname(root),root)
      check(!stat(dir),'同名目录已存在。')
      fs.mkdirSync(dir)
      try { fs.writeFileSync(file,source,{flag:'wx'}) }
      catch(e) { try { fs.rmdirSync(dir) } catch {} throw e }
      check(hash(fs.readFileSync(file))===hash(source),'新建后校验失败，请刷新。')
      return {name}
    }
    const item=items.find(x=>x.id===id)
    check(item && item.revision===revision && revision,'技能已发生变化，请刷新后重试。')
    const {path:file,unit,name,enabled}=item
    if (action==='toggle') throw new Problem('请更新技能管理插件到 2.1 或更高版本。')
    if (action==='setEnabled') {
      check(input.enabled===!enabled && item.canToggle,item.reason||'技能状态已变化，请刷新。')
      setEnabled(name,input.enabled)
      return {name,enabled:input.enabled}
    }
    check(item.editable,'仅支持编辑用户目录下的普通技能文件夹。')
    if (action==='read') return {source:fs.readFileSync(file,'utf8'),revision}
    if (action==='save') {
      const next=parse(input.source)
      if (name!==next.name) unique(next.name)
      write(file,input.source,revision)
      return {name:next.name}
    }
    check(action==='remove' && input.confirm===name,'请确认要移到回收站的技能。')
    await windows.recycleDirectory(unit)
    check(!stat(unit),'未能将技能移到回收站。')
    return {name}
  }
  let busy=false
  return {get busy() { return busy },async handle(input,jobs) {
    if (busy || jobs.busy) return {error:'请等待上一次操作完成。'}
    busy=true
    try { return {value:await handle(input)} }
    catch(e) { return {error:e instanceof Problem?e.message:'无法读写本机技能，请检查文件占用及目录权限后刷新。'} }
    finally { busy=false }
  }}
}
