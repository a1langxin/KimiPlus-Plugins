import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {metasoFixture,original,save,until} from './fixture.mjs'

const options = {timeout:10000}
const plugin = new URL('../../联网服务/',import.meta.url)
const manifest = JSON.parse(fs.readFileSync(new URL('plugin.json',plugin),'utf8'))
const {activate} = await import(new URL(manifest.entry.renderer,plugin))
const coreURL = 'http://127.0.0.1:48177'
const metasoURL = 'https://metaso.cn/api/v1/'

function slot() {
  const document = {createElement(tag) {
    return {tag,ownerDocument:document,children:[],style:{},dataset:{},attributes:{},
      append(child) { child.parentElement = this; this.children.push(child) },
      attachShadow() { return this.shadowRoot = document.createElement('shadow') },
      setAttribute(name,value) { this.attributes[name] = value },
      reportValidity: () => true,
      remove() { this.parentElement.children = this.parentElement.children.filter(child => child !== this) }}
  }}
  return document.createElement('slot')
}

function* find(root,tag) {
  if (root.tag === tag) yield root
  for (const child of root.children) yield* find(child,tag)
}

function openPanel(t,f,upstream) {
  const host = slot(), calls = [], violations = [], credentials = new Map([
    ['metaso-local',f.token],['metaso-search','fixture-search'],['metaso-reader','fixture-reader'],
  ])
  let dispose, close, open
  function check(condition,message) {
    if (!condition) { violations.push(message); throw Error(message) }
  }
  const ctx = {
    ui:{theme:() => ({scheme:'light'})},
    storage:{get:name => { check(name === 'settings','未知插件存储键'); return undefined }},
    onDispose(fn) { dispose = fn },
    entry:{add(entry) { open = entry.open; return {dispose(){}} }},
    rightPanel:{mount(panel) { return {open() { close = panel.render(host) },dispose() { close() }} }},
    core:{request(action,args) {
      if (action === 'credentials.list') return {items:[...credentials.keys()].map(name => ({name,stored:true,usable:true}))}
      if (action === 'config.get') {
        const data = f.configured()
        for (const [name,route] of [['moonshot_search','/v1/web/search'],['moonshot_fetch','/v1/web/fetch']]) {
          const item = data.services[name]
          if (item.base_url === f.url(route)) item.base_url = coreURL+route
        }
        return data
      }
      check(args.name === 'metaso-test','只允许改写临时测试密钥')
      if (action === 'credentials.save') credentials.set(args.name,args.value)
      else if (action === 'credentials.delete') credentials.delete(args.name)
      else check(false,'未知宿主调用 '+action)
      return {}
    }},
    net:{async fetch(url,options,{signal}) {
      check(options.method === 'POST' && options.headers['Content-Type'] === 'application/json','请求格式不匹配')
      const data = JSON.parse(options.body), credential = options.credential
      check(credentials.has(credential) && manifest.capabilities.includes('credentials:'+credential),'未声明或缺少隔离凭据')
      if (url === coreURL+'/v1/metaso') {
        check(credential === 'metaso-local','核心调用用了非本机通道')
        if (['part','reply'].includes(data.action)) calls.push({kind:'return',...data})
        return f.wire('/v1/metaso',data,{key:credentials.get(credential),signal})
      }
      check(url === metasoURL+'search' || url === metasoURL+'reader','意外的外部地址')
      const call = {kind:'upstream',type:url.slice(metasoURL.length),credential,data}
      calls.push(call)
      return upstream(call)
    }},
  }
  activate(ctx)
  t.after(() => { dispose(); assert.deepEqual(host.children,[]); assert.deepEqual(violations,[]) })
  open()
  const shadow = host.children[0].shadowRoot
  return {calls,credentials,all:tag => [...find(shadow,tag)],
    status:find(shadow,'output').next().value,
    press(label) { const target = [...find(shadow,'button')].find(node => node.textContent === label); assert.ok(target,label); return target.onclick() }}
}

const search = f => f.wire('/v1/web/search',{text_query:'测试文档'},{key:f.configured().services.moonshot_search.api_key})
const fetchPage = f => f.wire('/v1/web/fetch',{url:'https://article.example.org/'},{key:f.configured().services.moonshot_fetch.api_key})

test('实际插件桥用独立凭据送出搜索和抓取，回传搜索摘要与跨边界长正文',options,async t => {
  const f = await metasoFixture(t)
  await save(f,'search',{size:5,includeRawContent:true})
  await save(f,'reader',{reuse:false})
  const boundary = 128*1024 - 1
  const heading = '# 临时正文\n'
  const markdown = heading + 'a'.repeat(boundary-JSON.stringify({value:heading}).length+2) + '𠮷\n结尾'
  const panel = openPanel(t,f,call => call.type === 'search' ? {
    status:200,body:JSON.stringify({webpages:[{link:'https://article.example.org/',title:'临时文章',summary:'摘要',snippet:'片段',rawContent:'原文'}]})
  } : {status:200,body:markdown,headers:{'content-type':'text/markdown'}})
  await until(() => panel.status.textContent === '已核对本机联网设置。','面板未回读并核对真实服务配置')
  const result = await search(f)
  assert.equal(result.status,200)
  assert.deepEqual(result.json(),{search_results:[{title:'临时文章',url:'https://article.example.org/',snippet:'摘要\n\n原文',site_name:'article.example.org',date:''}]})
  const page = await fetchPage(f)
  assert.equal(page.status,200)
  assert.match(page.headers['content-type'],/^text\/markdown/)
  assert.equal(page.body,markdown)
  assert.deepEqual(panel.calls.filter(call => call.kind === 'upstream'),[
    {kind:'upstream',type:'search',credential:'metaso-search',data:{q:'测试文档',scope:'webpage',size:'5',includeSummary:true,conciseSnippet:false,includeRawContent:true}},
    {kind:'upstream',type:'reader',credential:'metaso-reader',data:{url:'https://article.example.org/'}},
  ])
  const parts = panel.calls.filter(call => call.action === 'part')
  assert.deepEqual(parts.map(({offset,done}) => [offset,done]),[[0,false],[boundary,true]])
  assert.ok(parts[1].chunk.startsWith('𠮷'))
  assert.equal((await f.read()).last.reader.count,markdown.length)
})

test('实际插件桥呈现额度和非 Markdown 错误，按抓取回退选项分别返回提示和失败状态',options,async t => {
  const f = await metasoFixture(t)
  await save(f,'search')
  await save(f,'reader',{fallback:false})
  const panel = openPanel(t,f,call => call.type === 'search' ? {status:429,body:''} :
    {status:200,body:'{"error":"fixture"}',headers:{'content-type':'application/json'}})
  await until(async () => (await f.read()).connected,'面板未接通秘塔桥')
  const result = await search(f)
  assert.equal(result.status,502)
  assert.deepEqual(result.json(),{error:'秘塔额度或频率受限。'})
  const noFallback = await fetchPage(f)
  assert.equal(noFallback.status,200)
  assert.match(noFallback.body,/已关闭本地回退.*未返回 Markdown 正文/)
  await save(f,'reader',{fallback:true})
  const fallback = await fetchPage(f)
  assert.equal(fallback.status,502)
  assert.deepEqual(fallback.json(),{error:'秘塔未返回 Markdown 正文。'})
  assert.equal((await f.read()).last.reader.fallback,true)
  assert.ok(panel.calls.filter(call => call.type === 'reader').every(call => call.credential === 'metaso-search'))
})

test('实际面板离线时锁住表单并提示，核心回归后刷新恢复可用',options,async t => {
  const f = await metasoFixture(t)
  await f.launch('disable')
  const panel = openPanel(t,f,() => assert.fail('离线页面不能调用外部服务'))
  await until(() => panel.status.className === 'error','离线未向面板报告')
  assert.equal(panel.status.attributes.role,'status')
  assert.match(panel.status.textContent,/停用公共核心.*启用公共核心.*刷新/)
  assert.deepEqual(panel.all('summary').map(node => node.children[0].textContent),['未连接','未连接'])
  const fields = panel.all('fieldset')
  assert.equal(fields.length,2)
  assert.ok(fields.every(node => node.disabled))
  assert.equal(f.disk(),original)
  await f.launch('refresh')
  await panel.press('刷新设置')
  assert.match(panel.status.textContent,/分别启用内置工具/)
  assert.equal(panel.status.className,'')
  const recoveredFields = panel.all('fieldset')
  assert.equal(recoveredFields.length,2)
  assert.ok(recoveredFields.every(node => !node.disabled))
  assert.deepEqual(panel.calls,[])
})

test('测试搜索认证失败就地提示、清理临时密钥、不写配置',options,async t => {
  const f = await metasoFixture(t)
  const panel = openPanel(t,f,call => {
    assert.equal(call.credential,'metaso-test')
    return {status:401,body:''}
  })
  await until(() => !panel.all('fieldset')[0].disabled,'面板未加载设置')
  panel.all('select')[0].value = 'true'
  panel.all('form')[0].oninput()
  panel.all('input').find(node => node.name === 'key').value = 'fixture-temporary'
  await panel.press('测试搜索')
  assert.match(panel.status.textContent,/秘塔认证失败.*密钥和账号权限/)
  assert.equal(panel.status.className,'error')
  assert.equal(panel.credentials.has('metaso-test'),false)
  assert.equal((await f.read()).revision,'')
  assert.equal(f.disk(),original)
  assert.deepEqual(f.backups(),[])
})
