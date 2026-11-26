' VeloAgent launcher - starts the Electron app (falls back to browser mode if Electron is missing)
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = root
electron = root & "\node_modules\electron\dist\electron.exe"
If fso.FileExists(electron) Then
  ' make sure Electron starts as an app, not as plain Node (set by some editors)
  On Error Resume Next
  sh.Environment("Process").Remove "ELECTRON_RUN_AS_NODE"
  On Error GoTo 0
  extra = ""
  If WScript.Arguments.Count > 0 Then extra = " " & WScript.Arguments(0)
  sh.Run """" & electron & """ """ & root & """" & extra, 0, False
Else
  node = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
  If Not fso.FileExists(node) Then node = "node"
  sh.Run """" & node & """ """ & root & "\server.js""", 0, False
End If
