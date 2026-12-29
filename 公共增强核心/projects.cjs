const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const home = process.env.KIMI_CODE_HOME || path.join(os.homedir(),'.kimi-code')
const same = (a,b)=>typeof a==='string' && typeof b==='string' && path.isAbsolute(a) && path.isAbsolute(b) && path.relative(a,b)===''

function matchProject(sessionId,cwd,base=home) {
  if (typeof sessionId!=='string' || !/^session_[\w-]+$/.test(sessionId)) return
  const index = fs.readFileSync(path.join(base,'session_index.jsonl'),'utf8')
  let entry
  for (const line of index.split('\n')) {
    if (!line.includes(sessionId)) continue
    const row = JSON.parse(line)
    if (row.sessionId===sessionId) entry = row
  }
  if (!entry || !same(entry.workDir,cwd) || typeof entry.sessionDir!=='string') return
  const id = path.basename(path.dirname(entry.sessionDir))
  if (!same(entry.sessionDir,path.join(base,'sessions',id,sessionId))) return
  return registeredProject(id,cwd,base)
}

function registeredProject(id,cwd,base=home) {
  if (typeof id!=='string' || !/^[\w-]+$/.test(id)) return
  const catalog = JSON.parse(fs.readFileSync(path.join(base,'projects.json'),'utf8'))
  const {projects,deleted_project_ids}=catalog
  if (catalog.schema_version!==2 || deleted_project_ids?.includes(id) || !projects || !Object.hasOwn(projects,id)) return
  const project = projects[id]
  if (!project || !same(project.root,cwd)) return
  const dirs = Array.isArray(project.additional_dirs)?project.additional_dirs:[]
  return {id,dirs:[project.root,...dirs]}
}

module.exports = function projectRepositories({sessionId,cwd},locate,base) {
  let project
  try { project = matchProject(sessionId,cwd,base) } catch {}
  const roots = []
  for (const dir of project?.dirs || [cwd]) {
    try {
      const root = locate(dir)
      if (!roots.some(other=>same(other,root))) roots.push(root)
    } catch {}
  }
  if (!roots.length) throw Error('当前项目不属于 Git 仓库。请打开已有 Git 仓库的本机项目。')
  return {projectId:project?.id || '',roots}
}
module.exports.matchProject = matchProject
module.exports.registeredProject = registeredProject
