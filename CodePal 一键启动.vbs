Option Explicit
Dim sh, fso, baseDir, srvDir, nodeExe, exePath, cmd, nodeRoot, f

Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

baseDir = "E:\deepseek\zuoye\001"
srvDir  = "E:\deepseek\zuoye\智能体\server"
exePath = baseDir & "\CodePal_微信登录版.exe"

' 选防火墙已放行的 node（优先 .workbuddy 版本）
nodeExe = ""
nodeRoot = "C:\Users\wangtao\.workbuddy\binaries\node\versions"
If fso.FolderExists(nodeRoot) Then
  For Each f In fso.GetFolder(nodeRoot).SubFolders
    If nodeExe = "" Then
      If fso.FileExists(f.Path & "\node.exe") Then nodeExe = f.Path & "\node.exe"
    End If
  Next
End If
If nodeExe = "" Then nodeExe = "node"

If Not fso.FileExists(exePath) Then
  MsgBox "找不到 CodePal_微信登录版.exe" & vbCrLf & vbCrLf & exePath, 16, "CodePal"
  WScript.Quit 1
End If

' 1) 后台确保登录服务就绪（完全无窗口，不阻塞）
If fso.FileExists(srvDir & "\ensure-server.js") Then
  sh.CurrentDirectory = srvDir
  cmd = """" & nodeExe & """ """ & srvDir & "\ensure-server.js"""
  On Error Resume Next
  sh.Run cmd, 0, False
  On Error GoTo 0
End If

' 2) 立刻启动 CodePal —— 界面不等后端
sh.CurrentDirectory = baseDir
sh.Run """" & exePath & """", 1, False

WScript.Quit 0
