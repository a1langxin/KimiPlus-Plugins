const readLimit = 10 * 1024 * 1024
function scope(ctx) {
  const id = ctx.activeSessionId()
  const {pinia,wid,session,trusted} = desktop(id)
  const cwd = id && trusted && session ? session.cwd : ''
  return {pinia,id,cwd,key:JSON.stringify([id,wid,cwd])}
}
async function resolve(item,state) {
  if (item.url) return item.url
  const {api} = state.host || {}
  if (!api) throw Error('当前客户端接口不可用')
  if (item.file) {
    const url = api.getSessionMediaUrl(state.id,item.file)
    if (!url) throw Error('找不到会话图片')
    return url
  }
  if (!state.cwd) throw Error('仅预览受信任的本机项目')
  const result = await api.readFile(state.id,{path:item.path,length:readLimit,allowExternalSymlinks:false})
  if (result.truncated) throw Error('图片超过 10 MiB')
  const ext = item.path.split('.').pop().toLowerCase().replace(/^jpg$/,'jpeg').replace(/^svg$/,'svg+xml')
  if (result.encoding === 'base64') return `data:image/${ext};base64,${result.content}`
  if (ext === 'svg+xml' && typeof result.content === 'string') return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(result.content)
  throw Error('图片格式不可用')
}
