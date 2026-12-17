const path = require('node:path')
const {execFile} = require('node:child_process')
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
  if (!socket || socket.destroyed || socket.remoteAddress!=='127.0.0.1') return false
  const ports = {client:socket.remotePort,server:socket.localPort}
  const executable = await run(`
    $ports=ConvertFrom-Json $text
    $tcp=Get-NetTCPConnection -State Established -LocalAddress 127.0.0.1 -RemoteAddress 127.0.0.1 -LocalPort $ports.client -RemotePort $ports.server
    $owner=Get-Process -Id $tcp.OwningProcess
    if ($owner.SessionId -eq [Diagnostics.Process]::GetCurrentProcess().SessionId) { [Console]::Write($owner.Path) }`,JSON.stringify(ports),12000)
  if (socket.destroyed || !executable) return false
  return isSuiteHost(executable)
}
function isSuiteHost(executable) {
  if (!path.isAbsolute(executable) || path.basename(executable).toLowerCase()!=='enhanced-kimi-windows-amd64.exe') return false
  const folder = path.relative(path.resolve(__dirname,'../..'),path.dirname(executable)).split(path.sep).join('/')
  return /^enhanced-kimi-\d+\.\d+\.\d+-windows-amd64$/i.test(folder) ||
    /^Kimi code\+修改版\/发行(?:-local\.3)?$/i.test(folder)
}
async function recycleDirectory(dir) {
  await run(`Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($text, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException')`,dir)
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
module.exports = {inform,enabledNotice,isSuiteHost,fromPluginHost,shortcut,recycleDirectory,waitForDesktopExit,dynamicShortcut}
