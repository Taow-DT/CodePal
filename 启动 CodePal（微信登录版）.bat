@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title CodePal

set "APPDIR=%~dp0"
set "CODEPAL_CONFIG=%APPDIR%config.json"
set "SV="
for %%i in ("%~dp0..\智能体\server") do set "SV=%%~fi"

rem ---- 选一个防火墙已放行的 node ----
set "NODEEXE="
set "NODEROOT=C:\Users\wangtao\.workbuddy\binaries\node\versions"
if exist "%NODEROOT%" (
  for /f "delims=" %%d in ('dir /b /ad /o-n "%NODEROOT%" 2^>nul') do (
    if not defined NODEEXE if exist "%NODEROOT%\%%d\node.exe" set "NODEEXE=%NODEROOT%\%%d\node.exe"
  )
)
if not defined NODEEXE set "NODEEXE=node"

if not exist "%APPDIR%CodePal_微信登录版.exe" (
  echo [错误] 找不到 CodePal_微信登录版.exe，请确认和本脚本在同一目录。
  pause
  exit /b 1
)

rem ==================================================
rem  第 1 步：立刻启动 CodePal，界面马上出现
rem  （不再等后端，这是之前慢的原因）
rem ==================================================
start "" "%APPDIR%CodePal_微信登录版.exe"

rem ==================================================
rem  第 2 步：后端准备（静默，正常 1 秒；此时 CodePal 已在加载）
rem  用同步调用而不是新开窗口，避免多一个黑框
rem ==================================================
if exist "%SV%\ensure-server.js" (
  "%NODEEXE%" "%SV%\ensure-server.js" >nul 2>&1
)

rem ---- 取手机地址（此时 CodePal 已在加载，不占用你的等待）----
rem  注意：不能用 for /f ('...') 直接跑带引号的命令，cmd 会把引号吃掉
set "LANURL="
set "URLFILE=%TEMP%\codepal_url.txt"
if exist "%SV%\lan-url.js" (
  "%NODEEXE%" "%SV%\lan-url.js" > "%URLFILE%" 2>nul
  for /f "usebackq delims=" %%i in ("%URLFILE%") do if not defined LANURL set "LANURL=%%i"
  del "%URLFILE%" >nul 2>&1
)
if not defined LANURL set "LANURL=http://127.0.0.1:3000"

echo.
echo   手机浏览器打开：  !LANURL!
echo   电脑和手机要连同一个网络。
echo.
echo   点「微信登录」扫码，或手机直接开上面的地址。
echo.

rem 只停留 2 秒，然后自动关闭，不拖时间
ping -n 3 127.0.0.1 >nul
exit /b 0
