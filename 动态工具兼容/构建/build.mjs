import fs from 'node:fs'
import { createRequire, isBuiltin } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const src = fs.realpathSync(process.argv[2])
const out = resolve(import.meta.dirname, '../runtime')
const read = file => fs.readFileSync(file, 'utf8')
const sha = data => createHash('sha256').update(data).digest('hex')
const version = dir => JSON.parse(read(join(src, dir, 'package.json'))).version
const commit = '1597e9c3553f7e1cebbf534717275237f39da741'
if (sha(fs.readFileSync(join(dirname(src), 'source.tgz'))) !== '2e5b1e9959d202d4a79f447c971fdde1c5a7756bf244047e5445aa0de38860c5' ||
    version('apps/desktop') !== '1.7.0' || version('apps/kimi-code') !== '2.10.0') throw Error('请使用锁定的 Desktop 1.7.0 源码')
const kap = createRequire(join(src, 'packages/kap-server/package.json'))
const { build } = createRequire(kap.resolve('tsx'))('esbuild')
const result = await build({
  absWorkingDir: src, stdin: { contents: read(join(import.meta.dirname, 'engine.mjs')), resolveDir: src, sourcefile: 'engine.mjs' },
  bundle: true, platform: 'node', target: 'node24', format: 'esm', minify: true, keepNames: true,
  write: false, metafile: true, legalComments: 'eof', outfile: 'kap.mjs',
  banner: { js: `import {createRequire as makeRequire} from 'node:module';const require=makeRequire(import.meta.url),__filename=import.meta.filename,__dirname=import.meta.dirname;` },
  external: ['bufferutil', 'utf-8-validate', 'canvas', 'node-pty'],
  plugins: [{ name: 'raw-text', setup(builder) {
    builder.onLoad({ filter: /./ }, args => args.suffix === '?raw' ? { contents: read(args.path), loader: 'text' } : undefined)
  } }],
})
const notices = new Map()
const packages = new Set()
for (const file of Object.keys(result.metafile.inputs)) {
  const parts = file.split('node_modules/').at(-1).split('/')
  if (!file.includes('node_modules/')) continue
  const name = parts.slice(0, parts[0].startsWith('@') ? 2 : 1).join('/')
  const dir = resolve(src, file.slice(0, file.lastIndexOf('node_modules/') + 13), name)
  if (packages.has(dir)) continue
  packages.add(dir)
  const pkg = JSON.parse(read(join(dir, 'package.json')))
  const key = `${pkg.name}@${pkg.version}`
  const files = fs.readdirSync(dir, { withFileTypes: true }).filter(f => f.isFile() && /^(licen[sc]e|notice|copying)(\.|$|-)/i.test(f.name))
  const texts = files.map(f => read(join(dir, f.name)))
  if (!texts.length) {
    const author = pkg.author?.name ?? pkg.author
    if (name === 'omggif') texts.push(read(join(dir, 'README')))
    else if (name === 'data-uri-to-buffer') texts.push(read(join(dir, 'README.md')).split('License\n---').at(-1))
    else if (pkg.license === 'MIT' && author) texts.push(read(join(src, 'LICENSE')).replace('2026 Moonshot AI', author))
    else if (pkg.license === 'Apache-2.0' && name.startsWith('@aws-sdk/')) texts.push('AWS SDK for JavaScript Team — Apache License 2.0 (see @aws-sdk/core below).')
    else if (name === 'boolbase') texts.push(`Copyright (c) ${author}\n\nPermission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.`)
    else throw Error('待补许可证：' + key)
  }
  notices.set(key, [pkg.license, ...texts].join('\n'))
}
const content = result.outputFiles[0].contents
const header = `MoonshotAI/kimi-code ${commit}\nhttps://github.com/MoonshotAI/kimi-code/tree/${commit}\n${read(join(src, 'LICENSE'))}`
fs.mkdirSync(out, { recursive: true })
fs.writeFileSync(join(out, 'THIRD_PARTY_NOTICES.txt'), [header, ...[...notices.keys()].sort().map(k => `${k}\n${notices.get(k)}`)].join('\n\n'))
fs.writeFileSync(join(out, 'kap.mjs'), content)
console.log({ bytes: content.length, packages: notices.size, sha256: sha(content), external: [...new Set(result.metafile.outputs['kap.mjs'].imports.map(i => i.path).filter(x => !isBuiltin(x)))] })
