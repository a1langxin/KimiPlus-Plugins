const budgetId='kimipp.token-budget-reminder'
const groupKey='manual-hook-groups-v1'

function budgetOwner(rule) {
  const match=/^"%LOCALAPPDATA%\\KimiPlusCore\\budget-hook\.exe" kimi-token-budget-reminder ([1-9]\d*) (\d+) ([01]) ([01])$/.exec(rule.command)
  if (!match || !Number.isSafeInteger(+match[1]) || !Number.isSafeInteger(+match[2])) return
  const allowed=['UserPromptSubmit']
  if (match[3]==='1') allowed.push('PostToolUse','PreCompact','PostCompact')
  if (match[4]==='1') allowed.push('SessionStart')
  if (!allowed.includes(rule.event)) return
  const amount=+match[1]
  const label=amount%10000 ? amount.toLocaleString('zh-CN') : `${amount/10000} 万`
  return {id:budgetId,name:'Token 预算提醒',summary:`每轮 ${label} Token`}
}

function pluginOwner(rule,commands) {
  const budget=budgetOwner(rule)
  if (budget) return budget
  const cmd=rule.command.trim().replaceAll('\\','/')
  if (/[&|<>\r\n;]/.test(cmd)) return
  const declared=/\s--kimipp-plugin=(\S+)$/.exec(cmd)?.[1]
  if (cmd.split('--kimipp-plugin=').length!==(declared?2:1)) return
  const script=/^(?:(?:node|python3?|py|pwsh|powershell|cscript)(?:\.exe)?\s+(?:-file\s+)?)?(?:"([^"]+)"|([^\s"]+))(?:\s|$)/i.exec(cmd)
  const file=script?.[1] || script?.[2] || ''
  const segments=file.split('/')
  if (segments.some((part,index)=>part==='.' || part==='..' || (index>0 && (!part || /[:]|[ .]$/.test(part))))) return
  const roaming=/^(?:%APPDATA%|[a-z]:\/(?:[^/]+\/)+AppData\/Roaming)\/EnhancedKimiDesktop\/plugins\/([^/]+)\/.+/i
  const local=/^(?:%LOCALAPPDATA%|[a-z]:\/(?:[^/]+\/)+AppData\/Local)\/KimiPlusSuite\/kimicode-plus\/data\/plugins\/([^/]+)\/.+/i
  const pathId=(roaming.exec(file) || local.exec(file))?.[1].toLowerCase()
  if (declared && pathId && declared!==pathId) return
  const id=pathId || declared
  if (!id || id===budgetId || !/^[a-z0-9][a-z0-9-]{0,31}\.[a-z0-9][a-z0-9-]{0,31}$/.test(id)) return
  const plugin=commands.find(c=>c.pluginId===id)
  return {id,name:plugin?.pluginName || id,summary:plugin?.pluginName?id:'KimiCode+ 插件'}
}

export function groupRules(rows,labels=new Map(),commands=[]) {
  const items=[], managed=new Map()
  for (const row of rows) {
    const name=labels.get(signature(row.rule))
    const plugin=pluginOwner(row.rule,commands) || (name && {id:'manual:'+name,name,manual:true,summary:'自定义分组'})
    if (!plugin) { items.push({members:[row]});continue }
    if (!managed.has(plugin.id)) {
      const group={...plugin,members:[],superseded:new Set()}
      managed.set(plugin.id,group)
      items.push(group)
    }
    managed.get(plugin.id).members.push(row)
  }
  for (const group of managed.values()) {
    if (group.manual) continue
    const live=active(group.members)
    const current=live[0] || group.members[0].rule
    const budget=group.id===budgetId
    if (budget) group.summary=budgetOwner(current).summary
    const registered=new Set(live.map(signature))
    for (const row of group.members) {
      if (row.enabled || !live.length) continue
      if (registered.has(signature(row.rule)) || (budget && (row.rule.command!==current.command || live.some(r=>r.event===row.rule.event)))) {
        group.superseded.add(row)
      }
    }
    group.members=group.members.filter(row=>!group.superseded.has(row))
    if (budget) {
      const unique=new Set(group.members.map(row=>row.rule.event))
      group.conflict=unique.size!==group.members.length || group.members.some(row=>row.rule.command!==current.command)
    }
  }
  return items
}

export function toggleGroup(rows,group) {
  ensure(!group.conflict,'预算规则存在多个版本，请在「管理设置」中保存设置后刷新。')
  const enabled=group.members.some(row=>!row.enabled)
  const target=new Set(group.members)
  return rows.filter(row=>!group.superseded.has(row)).map(row=>target.has(row)?{...row,enabled}:row)
}

function editedLabels(labels,rows,next,index) {
  if (!labels.size || index<0) return labels
  const oldKey=rows[index] && signature(rows[index].rule)
  const replacement=next.length>=rows.length && next[index].rule
  const key=replacement && signature(replacement)
  if (key===oldKey) return labels
  const name=labels.get(oldKey)
  if (key && (name || labels.has(key))) {
    ensure(!rows.some(row=>signature(row.rule)===key),'相同规则已存在，请避免把不同分组的规则改成完全相同。')
  }
  if (!name) return labels
  const updated=new Map(labels)
  if (!next.some(row=>signature(row.rule)===oldKey)) updated.delete(oldKey)
  if (replacement && !pluginOwner(replacement,[])) updated.set(key,name)
  return updated
}

async function readLabels(ctx,rows) {
  const saved=await ctx.storage.get(groupKey) ?? {}
  ensure(saved && typeof saved==='object' && !Array.isArray(saved) && Object.values(saved).every(n=>typeof n==='string'),'自定义分组记录异常，请检查插件存储。')
  const labels=new Map()
  if (Object.keys(saved).length) await Promise.all(rows.map(async ({rule})=>{
    const name=saved[await fingerprint(rule)]
    if (name) labels.set(signature(rule),name)
  }))
  return labels
}

async function checkLabels(ctx,rows,previous) {
  const current=await readLabels(ctx,rows)
  ensure(current.size===previous.size && [...current].every(([key,value])=>previous.get(key)===value),changed)
}

async function saveLabels(ctx,rows,previous,next,after=rows) {
  const data={}
  for (const {rule} of after) {
    const name=next.get(signature(rule))
    if (name) data[await fingerprint(rule)]=name
  }
  await checkLabels(ctx,rows,previous)
  await ctx.storage.set(groupKey,data)
  await checkLabels(ctx,after,next)
  return next
}
