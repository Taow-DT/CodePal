@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title CodePal（微信登录版）

set "APPDIR=%~dp0"
set "CODEPAL_CONFIG=%APPDIR%config.json"
set "SV=%APPDIR%server"

rem ---- 选一个可用的 node ----
set "NODEEXE="
if exist "%APPDIR%runtime\node.exe" set "NODEEXE=%APPDIR%runtime\node.exe"
if not defined NODEEXE if exist "%ProgramFiles%\nodejs\node.exe" set "NODEEXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODEEXE set "NODEEXE=node"

if not exist "%APPDIR%CodePal_微信登录版.exe" (
  echo [错误] 找不到 CodePal_微信登录版.exe，请确认它和本脚本在同一目录。
  pause
  exit /b 1
)

rem ==================================================
rem  第 1 步：先启动界面，CodePal 立刻开始加载
rem ==================================================
start "" "%APPDIR%CodePal_微信登录版.exe"

rem ==================================================
rem  第 2 步：后台静默准备登录服务（不阻塞界面）
rem ==================================================
if exist "%SV%\ensure-server.js" (
  if exist "%SV%\node_modules" (
    start /min "" "%NODEEXE%" "%SV%\ensure-server.js"
  ) else (
    echo.
    echo [提示] 首次使用微信登录 / 手机对话，需要先在 server 目录执行：
    echo        npm install
    echo        装好后重开本脚本即可。桌面端功能不受影响。
  )
)

rem ==================================================
rem  第 3 步：显示手机访问地址
rem ==================================================
set "LANURL="
if exist "%SV%\lan-url.js" (
  "%NODEEXE%" "%SV%\lan-url.js" > "%TEMP%\codepal_lan.txt" 2>nul
  for /f "usebackq delims=" %%i in ("%TEMP%\codepal_lan.txt") do set "LANURL=%%i"
)
if not defined LANURL set "LANURL=http://127.0.0.1:3000"

echo.
echo   CodePal 已启动。
echo.
echo   手机与电脑连同一网络后，用手机浏览器打开：
echo       %LANURL%
echo.
echo   本窗口 2 秒后自动关闭，随时关掉不影响 CodePal。
timeout /t 2 >nul
exit /b 0
