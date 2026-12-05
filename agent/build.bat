@echo off
chcp 65001 >nul
echo ============================================
echo   DSH Remote Agent - Windows 打包脚本
echo ============================================

python --version >nul 2>&1
if errorlevel 1 (
    echo [错误] 未找到 Python，请先安装 Python 3.10+
    pause
    exit /b 1
)

echo [1/3] 安装依赖...
python -m pip install -r requirements.txt --upgrade

echo [2/3] 打包单文件 exe（保留控制台窗口，用于显示用户名密码）...
python -m PyInstaller --onefile --clean ^
  --name "DSHRemote-Agent" ^
  --add-data "src;src" ^
  src/main.py

echo [3/3] 完成！
echo.
echo 生成的文件: dist\DSHRemote-Agent.exe
echo 把这个 exe 发给被控电脑，双击运行即可。
echo 运行后的控制台窗口会显示用户名密码，用它去远控网页登录。
echo 凭证同时保存在: %%APPDATA%%\DSHRemote\config.json
echo.
pause
