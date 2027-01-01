Option Explicit
Dim shell, fs, folder, exe, status, command
Set shell = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
folder = fs.GetParentFolderName(WScript.ScriptFullName)
exe = shell.ExpandEnvironmentStrings("%ProgramFiles%\nodejs\node.exe")
If Not fs.FileExists(exe) Then exe = "node.exe"
command = """" & exe & """ """ & fs.BuildPath(folder, "launch.mjs") & """"
If WScript.Arguments.Count = 1 Then command = command & " """ & WScript.Arguments(0) & """"
On Error Resume Next
status = shell.Run(command, 0, True)
If Err.Number <> 0 Or status <> 0 Then MsgBox "Could not start the dynamic tools backend. Check Node.js 24.16+ and the runtime folder.", 16, "Kimi++"
WScript.Quit status
