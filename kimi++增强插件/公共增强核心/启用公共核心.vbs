Option Explicit
Dim shell, fs, folder, exe, action
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
exe = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
If Not fs.FileExists(exe) Then exe = "node.exe"
action = "enable"
If WScript.Arguments.Count > 0 Then
  If WScript.Arguments(0) = "login" Then action = "login"
End If
On Error Resume Next
shell.Run """" & exe & """ """ & fs.BuildPath(folder, "core.cjs") & """ " & action, 0, False
If Err.Number <> 0 And action = "enable" Then MsgBox "Could not run Node.js 20 or later.", 16, "Kimi++"
