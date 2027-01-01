const {win32:path} = require('node:path')
const fs = require('node:fs/promises')
const {realpath} = require('node:fs')
const {promisify} = require('node:util')
const {createHash} = require('node:crypto')

const nativePath = promisify(realpath.native)
const bigint = {bigint:true}
const lockLimit = 64n * 1024n
const sha256 = /^[a-f0-9]{64}$/
function samePath(first,second) {
  if (first.length !== second.length) return false
  for (let i=0; i<first.length; i++) {
    if (first[i] === second[i]) continue
    const upper = first[i].toUpperCase()
    if (upper.length !== 1 || upper !== second[i].toUpperCase()) return false
  }
  return true
}

function absolute(value) {
  if (typeof value !== 'string' || /[\x00-\x1f\x7f-\x9f]/.test(value)) return null
  const name = value.replace(/\//g,'\\')
  if (!/^[A-Za-z]:\\/.test(name) || name.slice(2).includes(':')) return null
  if (name.slice(3).split('\\').some(part=>!part || /[ .]$/.test(part))) return null
  return name
}

function resolveHostLayout(root,candidate) {
  const base = absolute(root), requested = absolute(candidate)
  if (!base || !requested) return null
  const dir = path.join(base,'第三方上游','kimicode-plus')
  const runtime = path.join(dir,'runtime')
  const exe = path.join(runtime,'enhanced-kimi-windows-amd64.exe')
  if (!samePath(requested,exe)) return null
  const lock = path.join(dir,'release.lock.json')
  const parents = []
  for (let parent=runtime; ; parent=path.dirname(parent)) {
    parents.unshift(parent)
    if (parent === path.dirname(parent)) break
  }
  return {root:base,exe,lock,parents}
}

function validLock(lock) {
  return !!lock && typeof lock === 'object' && !Array.isArray(lock) && lock.schema === 1 &&
    lock.repository === 'wssz527/kimicode-plus' && lock.target === 'windows-amd64' &&
    ['github','cnb'].includes(lock.source) && ['SHA256SUMS','manifest','recorded'].includes(lock.verification) &&
    typeof lock.version === 'string' && /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(lock.version) &&
    Number.isSafeInteger(lock.archiveBytes) && lock.archiveBytes > 0 &&
    [lock.archiveSha256,lock.exeSha256].every(value=>typeof value === 'string' && sha256.test(value))
}

const sameIdentity = (a,b) => a.dev === b.dev && a.ino === b.ino
const sameFile = (a,b) => b.isFile() && sameIdentity(a,b) && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs

async function verifyHostFiles(layout,checkAttributes,{io=fs,resolvePath=nativePath}={}) {
  if (!layout) return false
  const {root,exe,lock,parents} = layout
  const leaves = [lock,exe], files = [...parents,...leaves], handles = []
  let verified, closed
  async function snapshot() {
    const stats = new Map()
    for (const file of files) {
      const stat = await io.lstat(file,bigint)
      if (stat.isSymbolicLink() || !(leaves.includes(file) ? stat.isFile() : stat.isDirectory())) throw Error('Invalid host path')
      stats.set(file,stat)
    }
    for (const file of [root,...leaves]) if (!samePath(file,await resolvePath(file))) throw Error('Invalid host location')
    return stats
  }
  try {
    if (await checkAttributes(files) !== true) return false
    const initial = await snapshot()
    const lockSize = initial.get(lock).size, exeSize = initial.get(exe).size
    if (lockSize < 1n || lockSize > lockLimit || exeSize < 1n) return false
    for (const file of leaves) {
      const handle = await io.open(file,'r')
      handles.push(handle)
      if (!sameFile(initial.get(file),await handle.stat(bigint))) return false
    }
    const [lockHandle,exeHandle] = handles
    const lockBytes = Buffer.alloc(Number(lockSize))
    await readChunks(lockHandle,Buffer.allocUnsafe(Number(lockSize)),lockSize,(chunk,offset)=>chunk.copy(lockBytes,Number(offset)))
    const current = JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(lockBytes))
    if (!validLock(current)) return false
    const digest = createHash('sha256')
    await readChunks(exeHandle,Buffer.allocUnsafe(256*1024),exeSize,chunk=>digest.update(chunk))
    if (digest.digest('hex') !== current.exeSha256) return false
    const final = await snapshot()
    for (const [index,file] of leaves.entries()) {
      if (!sameFile(initial.get(file),final.get(file)) || !sameFile(initial.get(file),await handles[index].stat(bigint))) return false
    }
    verified = parents.every(file=>sameIdentity(initial.get(file),final.get(file)))
  } catch { return false }
  finally { closed = await Promise.allSettled(handles.map(handle=>handle.close())) }
  return verified && closed.every(result=>result.status==='fulfilled')
}

async function readChunks(handle,buffer,size,consume) {
  let offset = 0n
  while (offset < size) {
    const length = Number(size-offset < BigInt(buffer.length) ? size-offset : BigInt(buffer.length))
    const {bytesRead} = await handle.read(buffer,0,length,null)
    if (!bytesRead) throw Error('Incomplete host file')
    consume(buffer.subarray(0,bytesRead),offset)
    offset += BigInt(bytesRead)
  }
}

module.exports = {resolveHostLayout,verifyHostFiles,validLock}
