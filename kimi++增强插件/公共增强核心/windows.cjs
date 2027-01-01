const path = require('node:path')
const {execFile} = require('node:child_process')
const {resolveHostLayout,verifyHostFiles} = require('./suite-host.cjs')
const system = path.join(process.env.SystemRoot,'System32')
const powershell = path.join(system,'WindowsPowerShell/v1.0/powershell.exe')

function run(script,text,timeout=120000,signal) {
  return new Promise((resolve,reject)=>{
    const child = execFile(powershell,['-NoProfile','-NonInteractive','-STA','-Command',
      '[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$ErrorActionPreference="Stop";$text=[Console]::In.ReadToEnd();'+script],
      {windowsHide:true,timeout,signal,encoding:'utf8'},(error,out)=>error?reject(error):resolve(out.trim()))
    child.stdin.on('error',()=>{})
    child.stdin.end(text)
  })
}
function inform(text) {
  return run('Add-Type -AssemblyName System.Windows.Forms;[void][Windows.Forms.MessageBox]::Show($text,"Kimi++",0,64)',text,300000)
}
async function fromPluginHost(socket) {
  if (!socket) return false
  const ports = {client:socket.remotePort,server:socket.localPort}
  const connected = () => !socket.destroyed && socket.remoteAddress==='127.0.0.1' && socket.localAddress==='127.0.0.1' &&
    socket.remotePort===ports.client && socket.localPort===ports.server
  if (!connected() || !Object.values(ports).every(port=>Number.isInteger(port) && port>0 && port<=65535)) return false
  try {
    const result = await run(`
      $ports=ConvertFrom-Json $text
      $records=@(Get-NetTCPConnection -State Established -LocalAddress 127.0.0.1 -RemoteAddress 127.0.0.1 -LocalPort $ports.client -RemotePort $ports.server)
      if ($records.Count -ne 1 -or $records[0].OwningProcess -le 0) { throw 'TCP owner unavailable' }
      $tcp=$records[0]
      $owner=Get-Process -Id $tcp.OwningProcess
      if ($owner.SessionId -ne [Diagnostics.Process]::GetCurrentProcess().SessionId -or !$owner.Path) { throw 'Process path unavailable' }
      [Console]::Write((ConvertTo-Json -InputObject $owner.Path -Compress))`,JSON.stringify(ports),12000)
    return connected() && await isSuiteHost(JSON.parse(result)) && connected()
  } catch { return false }
}
function isSuiteHost(executable) {
  return verifyHostFiles(resolveHostLayout(path.resolve(__dirname,'../..'),executable),async files=>{
    const safe = await run(`
      foreach ($file in (ConvertFrom-Json $text)) {
        if ([IO.File]::GetAttributes($file) -band [IO.FileAttributes]::ReparsePoint) {
          [Console]::Write('false'); return
        }
      }
      [Console]::Write('true')`,JSON.stringify(files),12000)
    return safe === 'true'
  })
}
function enabledNotice() {
  return run('$shell=New-Object -ComObject WScript.Shell;[void]$shell.Popup($text,3,"Kimi++",64)',
    '公共增强核心已启用，登录 Windows 时会自动启动。首次连接钩子等增强插件，请在 10 分钟内打开对应面板。',8000)
}
async function shortcut(enable,startup='') {
  const entry = path.join(__dirname,'启用公共核心.vbs')
  const options = {enable,startup,name:'Kimi++ 公共增强核心.lnk',target:path.join(system,'wscript.exe'),args:`"${entry}" login`,dir:__dirname}
  const result = await run(`
    $opt=ConvertFrom-Json $text
    $shell=New-Object -ComObject WScript.Shell
    $dir=$opt.startup
    if (!$dir) { $dir=$shell.SpecialFolders.Item('Startup') }
    $file=Join-Path $dir $opt.name
    $marker='KimiPlusCore - current user login'
    $exists=Test-Path -LiteralPath $file
    $link=$shell.CreateShortcut($file)
    if ($exists -and ($link.Description -ne $marker -or $link.TargetPath -ne $opt.target)) {
      [Console]::Write('occupied')
    } elseif ($opt.enable) {
      $link.TargetPath=$opt.target
      $link.Arguments=$opt.args
      $link.WorkingDirectory=$opt.dir
      $link.Description=$marker
      $link.Save()
      $saved=$shell.CreateShortcut($file)
      if ($saved.TargetPath -eq $opt.target -and $saved.Arguments -eq $opt.args -and $saved.Description -eq $marker) { [Console]::Write('ok') }
    } else {
      if ($exists) { Remove-Item -LiteralPath $file }
      if (!(Test-Path -LiteralPath $file)) { [Console]::Write('ok') }
    }`,JSON.stringify(options),15000).catch(()=>'')
  if (result==='occupied') throw Error('启动文件夹中已有同名的其他快捷方式，请先检查「'+options.name+'」。')
  if (result!=='ok') throw Error('无法核实 Windows 登录启动项，请检查当前用户的启动文件夹。')
}
async function waitForDesktopExit(signal) {
  const result = await run(`
    $session=[Diagnostics.Process]::GetCurrentProcess().SessionId
    $until=[DateTime]::UtcNow.AddMinutes(3)
    do {
      $busy=[Diagnostics.Process]::GetProcessesByName('Kimi Code') | Where-Object SessionId -eq $session
      if (!$busy) { [Console]::Write('ready'); break }
      Start-Sleep -Milliseconds 750
    } while ([DateTime]::UtcNow -lt $until)`, '', 190000, signal)
  return result === 'ready'
}
async function dynamicShortcut(desktop='') {
  const dir = path.resolve(__dirname,'../动态工具兼容')
  const opt = { desktop, dir, target:path.join(system,'wscript.exe'), args:`"${path.join(dir,'启动 Kimi Code（动态工具）.vbs')}"`, name:'Kimi Code（动态工具）.lnk' }
  const result = await run(`
    $opt=ConvertFrom-Json $text
    $shell=New-Object -ComObject WScript.Shell
    $dir=$opt.desktop
    if (!$dir) { $dir=$shell.SpecialFolders.Item('Desktop') }
    $file=Join-Path $dir $opt.name
    $marker='KimiPlusCore - dynamic tools'
    $link=$shell.CreateShortcut($file)
    if (Test-Path -LiteralPath $file) {
      if ($link.Description -ne $marker -or $link.TargetPath -ne $opt.target -or $link.Arguments -ne $opt.args) { throw 'occupied' }
    } else {
      $link.TargetPath=$opt.target
      $link.Arguments=$opt.args
      $link.WorkingDirectory=$opt.dir
      $link.Description=$marker
      $icon=Join-Path $env:LOCALAPPDATA 'Programs\\Kimi Code\\Kimi Code.exe'
      if (Test-Path -LiteralPath $icon) { $link.IconLocation=$icon+',0' }
      $link.Save()
    }
    $saved=$shell.CreateShortcut($file)
    if ($saved.Description -eq $marker -and $saved.TargetPath -eq $opt.target -and $saved.Arguments -eq $opt.args) { [Console]::Write('ok') }`, JSON.stringify(opt), 15000)
  if (result !== 'ok') throw Error('无法核实桌面快捷方式。')
}
module.exports = {inform,enabledNotice,isSuiteHost,fromPluginHost,shortcut,waitForDesktopExit,dynamicShortcut}
