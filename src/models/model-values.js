const flags = {image_in:'图片输入',video_in:'视频输入',audio_in:'音频输入',tool_use:'工具调用',dynamically_loaded_tools:'动态加载工具',thinking:'深度思考',always_thinking:'始终开启思考'}
const efforts = ['low','medium','high','xhigh','max']
function modelField(raw, key, alternate = key) {
  const local = raw.overrides
  return local?.[key] ?? local?.[alternate] ?? raw[key] ?? raw[alternate]
}
function snapshot(raw) {
  return {
    capabilities: modelField(raw, 'capabilities') ?? [],
    supportEfforts: modelField(raw, 'supportEfforts', 'support_efforts') ?? [],
    defaultEffort: modelField(raw, 'defaultEffort', 'default_effort') ?? '',
  }
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b)
async function backupKey(id, raw) {
  const identity = JSON.stringify([id,raw.provider ?? raw.providerId,raw.model])
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(identity))
  return 'model-' + Array.from(new Uint8Array(hash),b => b.toString(16).padStart(2,'0')).join('')
}

function groupModels(models, q) {
  const byProvider = new Map()
  for (const [id,m] of Object.entries(models || {})) {
    const p = m.provider || m.providerId || id.split('/')[0]
    if (p.startsWith('managed:') || ![p,id,m.model,modelTitle(id,m)].join(' ').toLowerCase().includes(q)) continue
    if (!byProvider.has(p)) byProvider.set(p,[])
    byProvider.get(p).push([id,m])
  }
  return byProvider
}
function modelTitle(id, model) {
  return modelField(model, 'displayName', 'display_name') || model.model || id
}
function capabilityNames(capabilities, separator) {
  return capabilities.map(key => flags[key] || key).join(separator)
}
function selectedCapabilities(original, boxes) {
  // Keep unrecognized capabilities and preserve their position when a model is edited.
  const result = original.filter(key => !Object.hasOwn(boxes, key) || boxes[key].checked)
  for (const [key, box] of Object.entries(boxes)) {
    if (box.checked && !result.includes(key)) result.push(key)
  }
  return result
}
