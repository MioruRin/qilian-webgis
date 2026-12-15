@echo off
title 祁连山国家公园WebGIS监控系统

echo ============================================================
echo   祁连山国家公园全过程监控系统 - 启动程序
echo ============================================================
echo.

cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" python -m venv .venv
if errorlevel 1 goto fail
".venv\Scripts\python.exe" -m pip install -r requirements.txt
if errorlevel 1 goto fail

:: 启动服务
echo [3/3] 启动 WebGIS 服务...
echo.
echo ============================================================
echo   服务地址: http://localhost:5000
echo   浏览器会自动打开, 如未打开请手动访问上方地址
echo   按 Ctrl+C 可停止服务
echo ============================================================
echo.

:: 延迟2秒后打开浏览器
start /b "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:5000"

:: 启动 Flask
cd /d "%~dp0backend"
"..\.venv\Scripts\python.exe" app.py
goto end
:fail
echo 安装失败，请检查 Python 版本和网络。
:end

pause
