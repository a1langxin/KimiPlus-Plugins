// Read-only local installation check. The recorded build is a comparison point, not a signature or a test pass.
const { open, stat } = require('node:fs/promises')
const { join } = require('node:path')
const { createHash } = require('node:crypto')

const baseline = Object.freeze({
  desktop: '1.7.0', server: '2.10.0', protocol: '1.0.0',
  controller: '29e62282df41855a34d4912261ae115d1b2080145235acc1e790e7e5b0a9b23c',
})

// Read only package.json and the bundled controller. Never load code from the archive.
async function inspect(file, size) {
  const archive = await open(file, 'r')
  try {
    async function read(position, count, limit) {
      if (!Number.isSafeInteger(position) || position < 0 || !Number.isSafeInteger(count) || count < 1 ||
          count > limit || position > size - count) throw Error('invalid range')
      const data = Buffer.alloc(count)
      const result = await archive.read(data, 0, count, position)
      if (result.bytesRead !== count) throw Error('short read')
      return data
    }
    const prefix = await read(0, 16, 16)
    const base = 8 + prefix.readUInt32LE(4), length = prefix.readUInt32LE(12)
    if (prefix.readUInt32LE(0) !== 4 || base < 16 + length || base > size) throw Error('header')
    const { files } = JSON.parse((await read(16, length, 8 * 1024 * 1024)).toString('utf8'))
    const entry = (item, limit) => {
      if (!item || item.unpacked || item.link || typeof item.offset !== 'string' || !/^\d{1,16}$/.test(item.offset)) throw Error('unknown layout')
      return read(base + Number(item.offset), item.size, limit)
    }
    const pkg = JSON.parse((await entry(files['package.json'], 256 * 1024)).toString('utf8'))
    const desktop = typeof pkg.version === 'string' && /^\d+\.\d+\.\d+([-+][\w.-]+)?$/.test(pkg.version) ? pkg.version : null
    const parts = Object.entries(files.out?.files || {}).filter(([key]) => /^controller-[\w-]+\.cjs$/.test(key))
    if (parts.length !== 1) return { desktop }
    const data = await entry(parts[0][1], 32 * 1024 * 1024)
    const js = data.toString('utf8')
    const version = pattern => {
      const hits = [...js.matchAll(pattern)]
      return hits.length === 1 ? hits[0][1] : null
    }
    return { desktop,
      server: version(/serverVersion:\s*[`"'](\d+\.\d+\.\d+)[`"'],\s*clientKind:/g),
      protocol: version(/kimi_agent_protocol_version:\s*[`"'](\d+\.\d+\.\d+)[`"']/g),
      controller: createHash('sha256').update(data).digest('hex'),
    }
  } finally { await archive.close() }
}

function createChecker(roots = [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles].filter(Boolean)) {
  let cache, pending
  async function check(force) {
    const found = []
    for (const root of new Set(roots)) {
      const file = join(root, 'Kimi Code', 'resources', 'app.asar')
      try {
        const info = await stat(file)
        if (info.isFile()) found.push({ file, info })
      } catch (e) { if (e.code !== 'ENOENT') throw e }
    }
    if (found.length !== 1) return { state: 'unknown', baseline, reason: found.length ? 'multiple' : 'missing' }
    const { file, info } = found[0]
    const key = [file, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('|')
    if (!force && cache?.key === key) return cache.value
    const installed = await inspect(file, info.size)
    const changed = Object.keys(baseline).filter(k => installed[k] && installed[k] !== baseline[k])
    const state = changed.length ? 'changed' : Object.keys(baseline).every(k => installed[k]) ? 'baseline' : 'unknown'
    const value = { state, baseline, installed, changed }
    cache = { key, value }
    return value
  }
  return (force = false) => pending ??= check(force).catch(() => ({ state: 'unknown', baseline, reason: 'unreadable' }))
    .finally(() => { pending = null })
}
module.exports = { createChecker, baseline }
