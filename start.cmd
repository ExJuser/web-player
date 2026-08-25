@echo off
setlocal
rem ============================================================
rem  Local Web Player  -  快速启动脚本（Windows）
rem  双击本文件即可启动；关闭窗口即停止服务。
rem  需要 Node.js 22.12+，缺少依赖时会自动安装。
rem ============================================================

cd /d "%~dp0"

echo.
echo  ==========================================
echo    Local Web Player  本地播放器 快速启动
echo  ==========================================
echo.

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
echo         将在浏览器自动打开：
echo.
echo         http://127.0.0.1:%PORT%
echo.
echo         关闭此窗口或按 Ctrl+C 即可停止服务。
echo.

rem ---- 延迟数秒后在浏览器自动打开 ----
start "" cmd /c "timeout /t 3 /nobreak >nul & start "" http://127.0.0.1:%PORT%"

rem ---- 启动开发服务器 ----
call npm run dev

echo.
echo  服务已停止。
pause
endlocal
