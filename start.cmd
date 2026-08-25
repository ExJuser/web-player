@echo off
setlocal
rem ============================================================
rem  Local Web Player  -  快速启动脚本（Windows）
rem  双击本文件即可启动；关闭窗口即停止服务。
rem  默认绑定 0.0.0.0，支持局域网内其他设备访问；
rem  若只需本机访问，请运行：start.cmd --local
rem  需要 Node.js 22.12+，缺少依赖时会自动安装。
rem ============================================================

cd /d "%~dp0"

echo.
echo  ==========================================
echo    Local Web Player  本地播放器 快速启动
echo  ==========================================
echo.

rem ---- 选择绑定主机：默认 0.0.0.0（局域网），--local 仅本机 ----
set "HOST=0.0.0.0"
if /I "%1"=="--local" set "HOST=127.0.0.1"

rem ---- 检查 Node.js ----
where node >nul 2>nul
if errorlevel 1 (
  echo  [错误] 未检测到 Node.js。
  echo         请先安装 Node.js 22.12 或更高版本：https://nodejs.org/
  echo.
  pause
  exit /b 1
)

for /f %%v in ('node -p "Number(process.versions.node.split('.')[0])"') do set "NODE_MAJOR=%%v"
if not defined NODE_MAJOR set "NODE_MAJOR=0"
if %NODE_MAJOR% LSS 22 (
  echo  [错误] Node.js 版本过低 ^(当前主版本 %NODE_MAJOR%^)，需要 22.12+。
  echo         请升级 Node.js：https://nodejs.org/
  echo.
  pause
  exit /b 1
)
echo  [信息] Node.js 版本：%NODE_MAJOR%.x （满足要求）

rem ---- 缺少依赖时自动安装 ----
if not exist "node_modules\" (
  echo  [信息] 首次运行，正在安装依赖，请稍候...
  call npm install
  if errorlevel 1 (
    echo.
    echo  [错误] 依赖安装失败，请检查网络或手动执行：npm install
    echo.
    pause
    exit /b 1
  )
  echo  [信息] 依赖安装完成。
)

rem ---- 解析端口并打印地址 ----
for /f %%p in ('node -e "const c=require('./config/app.json');process.stdout.write(String(c.server.port||''))"') do set "PORT=%%p"
if not defined PORT set "PORT=3001"

echo.
echo  [信息] 正在启动本地播放器...
echo.
if "%HOST%"=="0.0.0.0" (
  echo         本机访问：http://127.0.0.1:%PORT%
  echo.
  echo         局域网访问地址（手机 / 其他电脑）：
  for /f %%i in ('node scripts/lan-ip.mjs') do echo         http://%%i:%PORT%
  echo.
  echo         提示：若局域网设备无法访问，请检查 Windows 防火墙
  echo               是否放行本机 Node.js（或端口 %PORT%）。
) else (
  echo         访问地址：http://127.0.0.1:%PORT%
)
echo.
echo         关闭此窗口或按 Ctrl+C 即可停止服务。
echo.

rem ---- 延迟数秒后在浏览器自动打开 ----
start "" powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://127.0.0.1:%PORT%'"

rem ---- 启动开发服务器 ----
call npm run dev -- --host %HOST%

echo.
echo  服务已停止。
pause
endlocal
