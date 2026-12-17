import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import mcp from '../../公共增强核心/mcp.cjs'

export const renderer=readFileSync(new URL('../../MCP/renderer.js',import.meta.url),'utf8')

export function fixture(t) {
  const root=mkdtempSync(join(tmpdir(),'mcp-'))
  t.after(()=>rmSync(root,{recursive:true,force:true,maxRetries:5}))
  const home=join(root,'home'), cwd=join(root,'project'), sessionId='session_demo'
  mkdirSync(home)
  mkdirSync(cwd)
  const sessionDir=join(home,'sessions','demo',sessionId)
  writeFileSync(join(home,'session_index.jsonl'),JSON.stringify({sessionId,workDir:cwd,sessionDir})+'\n')
  writeFileSync(join(home,'projects.json'),JSON.stringify({schema_version:2,projects:{demo:{root:cwd}}}))
  const user=join(home,'mcp.json'), project=join(cwd,'.kimi-code','mcp.json')
  const {handle}=mcp(home)
  return {root,user,project,cwd,sessionId,handle,read:(file=user)=>JSON.parse(readFileSync(file,'utf8'))}
}
