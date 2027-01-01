let settingsPromise

async function importSettings(source) {
  const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}))
  try { return await import(url) } catch (error) {
    try { return await import('data:text/javascript;charset=utf-8,' + encodeURIComponent(source)) } catch { throw error }
  } finally { URL.revokeObjectURL(url) }
}

export async function renderSettings(ctx, element) {
  if (typeof ctx.assets?.readText !== 'function') throw Error('请升级 KimiCode+ 至 0.2.31 或更高版本后打开自定义模型标题设置。')
  const settings = await (settingsPromise ??= Promise.resolve().then(() => ctx.assets.readText('assets/settings.mjs'))
    .then(importSettings).catch(error => { settingsPromise = null; throw error }))
  return settings.renderSettings(ctx, element)
}
