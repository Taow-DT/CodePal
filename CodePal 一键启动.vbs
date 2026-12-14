Option Explicit
' ============================================================
'  CodePal 一键启动（微信登录版）
'  双击即可：界面立刻打开，登录服务在后台并行准备
'  全部路径相对本文件，换目录 / 换电脑都能用
' ============================================================
Dim sh, fso, baseDir, srvDir, exePath, nodeExe, cmd, f

Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
srvDir  = baseDir & "\server"
exePath = baseDir & "\CodePal_微信登录版.exe"

If Not fso.FileExists(exePath) Then
  MsgBox "找不到 CodePal_微信登录版.exe" & vbCrLf & vbCrLf & _
         "请把本脚本和 exe 放在同一目录：" & vbCrLf & baseDir, 16, "CodePal"
  WScript.Quit 1
End If

' --- 找一个可用的 node：优先同目录 runtime，其次系统安装位置，最后交给 PATH ---
nodeExe = ""
If fso.FileExists(baseDir & "\runtime\node.exe") Then
  nodeExe = baseDir & "\runtime\node.exe"
End If
If nodeExe = "" And fso.FileExists(sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe") Then
  nodeExe = sh.ExpandEnvironmentStrings("%ProgramFiles%") & "\nodejs\node.exe"
End If
If nodeExe = "" Then nodeExe = "node"

' 让 CodePal 明确读本目录的 config.json（与是否从别的目录启动无关）
sh.Environment("PROCESS")("CODEPAL_CONFIG") = baseDir & "\config.json"

' --- 1) 后台确保登录服务就绪：隐藏窗口、不阻塞 ---
If fso.FolderExists(srvDir) And fso.FileExists(srvDir & "\ensure-server.js") Then
  If Not fso.FolderExists(srvDir & "\node_modules") Then
    MsgBox "首次使用需要安装登录服务的依赖：" & vbCrLf & vbCrLf & _
           "打开命令行，执行：" & vbCrLf & _
           "  cd /d """ & srvDir & """" & vbCrLf & _
           "  npm install" & vbCrLf & vbCrLf & _
           "装好后 CodePal 桌面端功能不受影响，只影响微信登录与手机对话。", 48, "CodePal"
  Else
    sh.CurrentDirectory = srvDir
    cmd = """" & nodeExe & """ """ & srvDir & "\ensure-server.js"""
    On Error Resume Next
    sh.Run cmd, 0, False
    On Error GoTo 0
  End If
End If

' --- 2) 立刻启动 CodePal，界面不等后端 ---
sh.CurrentDirectory = baseDir
sh.Run """" & exePath & """", 1, False

WScript.Quit 0
