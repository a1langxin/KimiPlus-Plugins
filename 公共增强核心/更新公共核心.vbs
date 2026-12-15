Option Explicit
Dim shell, fs, folder, exe
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
exe = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
If Not fs.FileExists(exe) Then exe = "node.exe"
On Error Resume Next
shell.Run """" & exe & """ """ & fs.BuildPath(folder, "core.cjs") & """ refresh", 0, False
If Err.Number <> 0 Then MsgBox "Could not run Node.js.", 16, "Kimi++"
