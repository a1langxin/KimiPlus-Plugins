import {chromium} from 'playwright-core'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import assert from 'node:assert/strict'

// The host adapter supplies the v2 UI and storage surface. Configuration and plugin data use the isolated KAP and core.
export async function exercise(api,hooksModule) {
  const browser=await chromium.launch({channel:'chrome',headless:true})
  try {
    const page=await browser.newPage({viewport:{width:420,height:670},deviceScaleFactor:1.5})
    page.setDefaultTimeout(4000)
    const errors=[]
    page.on('pageerror',err=>errors.push(err.message))
    const js=readFileSync(new URL('../../钩子/renderer.js',import.meta.url),'utf8')
    await page.route('**/*',route=>{
      const url=route.request().url()
      if (url==='http://localhost/renderer.js') return route.fulfill({contentType:'text/javascript',body:js})
      if (url!=='http://localhost/') return route.abort()
      return route.fulfill({contentType:'text/html',body:`<!doctype html><meta charset="utf-8"><style>body{margin:0;height:100vh;color:#20242a;background:white}</style><script type="module">
        import {activate} from './renderer.js'
        let dispose,render,open,unmount,theme
        activate({
          onDispose:fn=>dispose=fn,
          entry:{add(opts){open=opts.open;return {dispose(){}}}},
          rightPanel:{mount(opts){render=opts.render;return {open(){unmount=render(document.body)},dispose(){unmount()}}}},
          core:{request:(action,payload)=>action==='credentials.list'?{items:[{name:'hooks-local',usable:true}]}:window.config(action,payload)},
          net:{fetch:async(url,options)=>({status:200,body:JSON.stringify(await window.catalog(JSON.parse(options.body)))})},
          storage:{get:key=>JSON.parse(localStorage.getItem(key))??undefined,set:(key,value)=>localStorage.setItem(key,JSON.stringify(value))},
          ui:{theme:()=>({scheme:'light'}),onThemeChange(fn){theme=fn;return {dispose(){}}}}
        })
        window.closePanel=dispose
        window.dark=()=>{document.body.style.cssText='background:#1f2125;color:#f0f2f5';theme({scheme:'dark'})}
        open()
      </script>`})
    })
    await page.exposeFunction('config',(action,p)=>{
      assert.ok(['config.get','config.save'].includes(action))
      return api('/config',p.patch)
    })
    await page.exposeFunction('catalog',input=>input.action==='initialize'?{value:'1.9.0'}:hooksModule.handle(input))
    const l=s=>page.locator(s), click=name=>page.getByRole('button',{name,exact:true}).click()
    const shot=async name=>{
      assert.equal(await l('main').evaluate(el=>el.scrollWidth>el.clientWidth),false)
      await page.screenshot({path:join(process.cwd(),name+'.png')})
    }
    await page.goto('http://localhost/')
    await l('.empty').waitFor()
    assert.equal(await l('article').count(),3)
    await l('.bundle summary').first().click()
    await l('article .inspect').first().click()
    assert.equal(await l('form,input,textarea').count(),0)
    await click('返回列表')
    await click('＋ 新建')
    await l('#event').selectOption('SessionStart')
    await l('#matcher').fill('[')
    await l('#command').fill('echo ready > ready.txt')
    await click('保存')
    await l('output.error').waitFor()
    await l('#matcher').fill('^startup$')
    await l('summary').click()
    await l('#timeout').fill('10')
    assert.equal(await l('output.error').count(),0)
    await shot('新建钩子')
    await click('保存')
    const toggle=page.getByRole('switch')
    await toggle.waitFor()
    await click('刷新')
    await toggle.waitFor()
    await shot('钩子列表')
    const search=l('input[type=search]')
    await search.fill('示例')
    assert.equal(await l('article').count(),2)
    await search.fill('ready.txt')
    assert.equal(await l('article').count(),1)
    await l('.rule').click()
    assert.equal(await l('#timeout').inputValue(),'10')
    await l('#command').fill('echo edited > ready.txt')
    await click('保存')
    await toggle.waitFor()
    assert.equal((await api('/config')).hooks[0].command,'echo edited > ready.txt')
    await toggle.click()
    await l('[aria-checked=false]').waitFor()
    assert.deepEqual((await api('/config')).hooks??[],[])
    await page.reload()
    await l('[aria-checked=false]').waitFor()
    await page.evaluate(()=>window.dark())
    await shot('钩子深色')
    await toggle.click()
    await l('[aria-checked=true]').waitFor()
    assert.equal((await api('/config')).hooks[0].timeout,10)
    await l('.rule').first().click()
    await click('删除')
    await click('确认删除')
    await l('.empty').waitFor()
    assert.deepEqual((await api('/config')).hooks??[],[])
    await page.evaluate(()=>window.closePanel())
    assert.equal(await l('section').count(),0)
    assert.deepEqual(errors,[])
  } finally { await browser.close() }
}
