import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const checking = process.argv.includes('--check')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'budget-build-'))
const binary = path.join(root, 'budget-hook.exe')
const entry = path.join(root, 'renderer.js')
try {
  const target = path.join(temp, 'budget-hook.exe')
  execFileSync('go', ['build', '-trimpath', '-buildvcs=false', '-ldflags=-s -w -buildid=', '-o', target, 'src/hook.go', 'src/wire.go'], {
    cwd:root, env:{...process.env, GOOS:'windows', GOARCH:'amd64', CGO_ENABLED:'0'}
  })
  const bytes = fs.readFileSync(target)
  const digest = createHash('sha256').update(bytes).digest('hex')
  const template = fs.readFileSync(path.join(root, 'src/renderer.mjs'), 'utf8')
  const output = template.replace('__HOOK_SHA256__', digest)
  if (output === template) throw Error('缺少计数程序摘要占位符')
  if (checking) {
    if (!fs.readFileSync(binary).equals(bytes)) throw Error('计数程序与当前 Go 编译结果不一致，请用相同版本 Go 重新生成')
    if (fs.readFileSync(entry, 'utf8') !== output) throw Error('renderer.js 与源码不一致')
  } else {
    fs.writeFileSync(binary, bytes)
    fs.writeFileSync(entry, output)
  }
} finally { fs.rmSync(temp, {recursive:true, force:true}) }
