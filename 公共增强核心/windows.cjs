const path = require('node:path')
const {execFile} = require('node:child_process')
const system = path.join(process.env.SystemRoot,'System32')
const powershell = path.join(system,'WindowsPowerShell/v1.0/powershell.exe')

function run(script,text,timeout=120000) {
  return new Promise((resolve,reject)=>{
    const child = execFile(powershell,['-NoProfile','-NonInteractive','-STA','-Command',
      '[Console]::InputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);$ErrorActionPreference="Stop";$text=[Console]::In.ReadToEnd();'+script],
      {windowsHide:true,timeout,encoding:'utf8'},(error,out)=>error?reject(error):resolve(out.trim()))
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
  const folder = path.dirname(executable)
  return /^enhanced-kimi-\d+\.\d+\.\d+-windows-amd64$/i.test(path.basename(folder)) &&
    path.basename(executable).toLowerCase()==='enhanced-kimi-windows-amd64.exe' &&
    path.relative(path.resolve(__dirname,'../..'),path.dirname(folder))===''
}
async function recycleDirectory(dir) {
  await run(`Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($text, 'OnlyErrorDialogs', 'SendToRecycleBin', 'ThrowException')`,dir)
}
function enabledNotice() {
  return run('$shell=New-Object -ComObject WScript.Shell;[void]$shell.Popup($text,3,"Kimi++",64)',
    '公共增强核心已启用，Git、秘塔联网服务、技能和 MCP 管理将自动连接。以后登录 Windows 会自动启动。',8000)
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
module.exports = {inform,enabledNotice,fromPluginHost,shortcut,recycleDirectory}
