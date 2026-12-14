Option Explicit
Dim sh, fso, srvDir, nodeExe, cmd, nodeRoot, f

Set sh  = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

srvDir = "E:\deepseek\zuoye\ÖÇÄÜÌå\server"
If Not fso.FileExists(srvDir & "\ensure-server.js") Then WScript.Quit 0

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

sh.CurrentDirectory = srvDir
cmd = """" & nodeExe & """ """ & srvDir & "\ensure-server.js"""
sh.Run cmd, 0, False
