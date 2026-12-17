function node(parent,tag,text,cls) {
  const el=parent.ownerDocument.createElement(tag)
  if (text!=null) el.textContent=text
  if (cls) el.className=cls
  parent.append(el)
  return el
}
function button(parent,text,action,cls) {
  const b=node(parent,'button',text,cls)
  b.type='button';b.onclick=action
  return b
}
const paths={
  computer:'M3 4h18v13H3z M12 17v3m-4 0h8',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6',
  more:'M5 12h.3M12 12h.3M19 12h.3',
  refresh:'M20 9a8.5 8.5 0 0 0-14-3L3 9m0-5v5h5m-4 6a8.5 8.5 0 0 0 14 3l3-3m0 5v-5h-5',
  plus:'M5 12h14M12 5v14',down:'M5 9l7 7 7-7',
  cable:'M4 2v3m4-3v3M3 5h6v3a3 3 0 0 1-6 0zM6 11v6a3 3 0 1 0 6 0V7a3 3 0 1 1 6 0v6m-3 6v-3a3 3 0 0 1 6 0v3zm1 0v3m4-3v3',
  plugin:'M3 4h7v7H3zM3 14h7v7H3zM13 14h7v7h-7zM17 2l5 5-5 5-5-5z'
}
function icon(parent,key) {
  const svg=parent.ownerDocument.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=parent.ownerDocument.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',paths[key]);svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true')
  svg.append(path);parent.append(svg)
  return svg
}
function tool(parent,key,label,action) {
  const b=button(parent,'',action,'tool')
  icon(b,key);b.title=label;b.setAttribute('aria-label',label)
  return b
}
function scopeSelect(parent,files,scope,change) {
  const wrap=node(parent,'label','','scope')
  icon(wrap,'computer')
  const el=node(wrap,'select');el.name='scope';el.setAttribute('aria-label','作用域')
  const choices=scope==='file'?[['file',files.file.handle?'所选文件':'导出副本']]:[['user','本机 · 用户'],['project','本机 · 项目']]
  for (const [id,title] of choices) {
    const option=node(el,'option',title);option.value=id;option.disabled=!files[id]
  }
  el.value=scope;el.disabled=!change || scope==='file'
  if (change) el.onchange=()=>change(el.value)
  icon(wrap,'down')
  return el
}
const css=`
  :host{font:14px/1.5 var(--font-ui,system-ui,sans-serif);color:light-dark(#141414,#f0f0f0);--bg:light-dark(#f9f9f9,#1b1b1c);--surface:light-dark(#fff,#272729);--sub:light-dark(#595b60,#b6b7be);--row:light-dark(#efefef,#28282a);--hover:light-dark(#e6e6e6,#323234);--line:light-dark(#dedede,#424245);--main:light-dark(#090909,#f4f4f4);--warn:light-dark(#ac3025,#ffaaa1);container-type:inline-size}
  *{box-sizing:border-box;min-width:0;overflow-wrap:anywhere}[hidden],output:empty{display:none}
  main{height:100%;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;background:var(--bg);user-select:text;scroll-padding:16px}
  .page{max-width:900px;padding:clamp(16px,4cqw,34px);margin:auto}h1,h2,h3,p{margin:0}h1{font-size:clamp(23px,4cqw,31px);line-height:1.3;letter-spacing:-.025em;margin-bottom:30px}h2{font-size:19px}h3{font-size:15px;font-weight:500;flex:1}small,p,output{color:var(--sub);font-size:13px}small{font-size:12px}p{margin-top:4px}
  svg{width:16px;height:16px;stroke:currentColor;stroke-width:1.65;fill:none;stroke-linecap:round;stroke-linejoin:round;flex:none}
  input,textarea,select,button{font:inherit;color:inherit;border:1px solid var(--line);border-radius:8px;background:var(--surface);max-width:100%;padding:6px 11px}input,select,textarea{width:100%}input::placeholder,textarea::placeholder{color:light-dark(#84868d,#a2a3ad)}
  button,select,summary{cursor:pointer}button{display:inline-flex;justify-content:center;align-items:center;gap:5px;background:transparent;min-height:31px;padding:4px 9px;white-space:nowrap}button:not(:disabled):hover{background:var(--hover)}button:disabled,select:disabled{cursor:default}button:disabled{opacity:.5}
  .primary,.primary:not(:disabled):hover{color:var(--surface);background:var(--main);border-color:transparent}.primary:not(:disabled):hover{opacity:.84}.plain{border-color:transparent}.tool{width:32px;padding:0}.tool:first-child svg{stroke-width:3}
  :focus-visible{outline:2px solid light-dark(#2161af,#92c1ff);outline-offset:2px}:is(:user-invalid,[aria-invalid=true]){border-color:var(--warn)}.danger{color:var(--warn)}
  .bar,header,footer,.line,.scope,.segment,search{display:flex;align-items:center;gap:8px}.bar,header,footer{flex-wrap:wrap}.filters{gap:14px;margin-bottom:23px}.scope{position:relative;flex:none}.scope svg{position:absolute;left:11px;pointer-events:none}.scope svg:last-child{width:13px;left:auto;right:9px;color:var(--sub)}.scope select{appearance:none;width:auto;padding:4px 29px 4px 32px;border-radius:20px;background:transparent}.scope option{background:var(--surface)}
  .total{border-left:1px solid var(--line);padding-left:16px;line-height:1.2}search{margin-left:auto;flex:0 1 258px;position:relative}search svg{position:absolute;left:12px;color:var(--sub)}search input{padding:8px 10px 8px 35px;border-radius:12px}
  .group{margin-top:26px}.group:first-child{margin-top:0}.group>.bar{margin-bottom:14px}.rows{border-radius:13px;background:var(--row)}article+article{border-top:1px solid color-mix(in srgb,currentColor 7%,transparent)}article:first-child{border-radius:13px 13px 0 0}article:last-child{border-end-start-radius:13px;border-end-end-radius:13px}article:has(.item:hover),article:focus-within{background:var(--hover)}
  .line{padding:0 16px 0 0;gap:12px}.item,.item:not(:disabled):hover{flex:1;justify-content:flex-start;gap:13px;text-align:left;padding:13px 0 13px 16px;border:0;border-radius:12px;background:transparent}.avatar{display:grid;place-items:center;width:36px;height:36px;border-radius:11px;position:relative;background:var(--bg);color:var(--sub);flex:none}.avatar svg{width:18px;height:18px;stroke-width:1.4}.avatar img{width:100%;height:100%;object-fit:contain;border-radius:inherit;position:absolute;background:var(--bg)}
  .avatar:after{content:'';position:absolute;right:-4px;bottom:-4px;width:9px;height:9px;border:3px solid var(--bg);border-radius:50%;background:#999}.ok:after{background:#05b958}.bad:after{background:#df4f41}.pending:after{display:none}
  .identity{flex:1;font-size:15px}.identity span,.identity small{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.identity small{margin-top:2px;font-size:12.5px}.details{padding:0 16px 14px 65px}.details .bar{margin-top:8px}.details button{font-size:13px}.empty{padding:18px;text-align:center}.details summary{margin-top:8px}
  .switch{flex:none;appearance:none;width:33px;height:19px;padding:1.5px;border-radius:16px;border:none;margin:0;background:#a7a7a7;cursor:pointer}.switch:before{content:'';display:block;width:16px;height:16px;border-radius:50%;background:var(--surface);box-shadow:0 1px 2px #0002}.switch:checked{background:var(--main)}.switch:checked:before{transform:translateX(14px)}.switch:disabled{cursor:default;opacity:.65}
  .menu{position:relative}.options{position:absolute;right:0;top:calc(100% + 6px);z-index:1;background:var(--surface);padding:5px;box-shadow:0 4px 16px #0002;border:1px solid var(--line);border-radius:10px;width:158px}.options button{border:0;display:block;width:100%;text-align:left;font-size:13px}
  .notice,output{display:block;margin:12px 0}.notice:empty{display:none}header{justify-content:space-between;margin-bottom:18px;align-items:flex-end}.segment{background:var(--row);padding:3px;border-radius:22px;gap:0}.segment button{border:none;border-radius:18px;padding:3px 13px;min-height:28px}.segment [aria-pressed=true]{background:var(--surface);box-shadow:0 1px 3px #0001}
  form{padding:18px;border:1px solid var(--line);border-radius:13px}.scopebar{float:right;margin-bottom:14px;color:var(--sub)}.scopebar select{color:var(--main)}.field{display:grid;gap:4px;margin-bottom:13px}.field label,summary,.muted{color:var(--sub)}.short{max-width:202px}.fields{clear:both}textarea{font:13px/1.6 Consolas,monospace;resize:vertical;padding:10px;min-height:90px;display:block}.json textarea{min-height:180px}details[open]>summary{margin-bottom:8px}details .field{margin:0}details .field label{display:none}footer{justify-content:flex-end;margin-top:20px}footer .primary{padding:5px 12px}form small{display:block;margin:4px 0 14px}form select:disabled{color:var(--sub)}
  .avatar progress{appearance:none;position:absolute;right:-1px;bottom:-1px;width:10px;height:10px;border:1.6px solid #e9a017;border-radius:50%;box-shadow:0 0 0 3px var(--bg);background:var(--bg)}
  .avatar progress::-webkit-progress-bar{background:transparent}.avatar progress::-moz-progress-bar{background:transparent}
  @media(forced-colors:active){.avatar:after,.avatar progress{forced-color-adjust:none;border-color:Canvas}.avatar progress{border-color:CanvasText;background:Canvas}}
  .details p.danger{color:var(--warn)}
  .definitions{margin:0;font-size:13px}.definitions dt{font-weight:600;padding-top:9px}.definitions dt:first-child{padding-top:2px}.definitions dt:not(:first-child){border-top:1px solid var(--line)}
  .definitions dd{margin:3px 0 10px;color:var(--sub);line-height:1.6}.definitions summary{width:fit-content;margin-top:4px;font-size:12px}.definitions summary:hover{color:var(--main)}
  .definitions details>div{white-space:pre-wrap}.definitions dd:has(details[open])>span{display:none}
  #protocol{appearance:none;background:var(--row);opacity:1}.muted:has(:disabled){cursor:default;color:var(--sub)}summary{display:flex;align-items:center;gap:9px}summary:before{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1px 1px 0;transform:rotate(45deg);margin:0 0 3px 3px}details[open]>summary:before{transform:rotate(225deg);margin-block:3px 0}
  @container(max-width:510px){.filters{gap:10px;margin-bottom:16px}search{flex-basis:100%}h1{margin-bottom:16px}.group{margin-top:20px}.item{padding:12px 0 12px 11px;gap:10px}.line{padding-right:11px;gap:8px}.details{padding-left:14px}.scopebar{float:none;justify-content:space-between}.short{max-width:none}form{padding:13px}.group>.bar{margin-bottom:10px}header{gap:13px}.avatar{width:32px;height:32px}.identity{font-size:14px}}
  @container(max-width:320px){.bar{gap:5px}.page{padding:12px}.tool{width:28px}.item .avatar{display:none}.group>.bar h3{flex-basis:100%}.options{left:0;right:auto}}
`

