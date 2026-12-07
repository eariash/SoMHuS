@echo off
REM Regenera los productos del visor y los sube a GitHub.
REM Uso: publicar.bat            (origen por defecto: ..\Polaris_WebScrapping\PolarisDiario\datos)
REM      publicar.bat "G:\Mi unidad\...\PolarisDiario\datos"
cd /d "%~dp0"
if "%~1"=="" (python scripts\resumir.py) else (python scripts\resumir.py --origen "%~1")
if errorlevel 1 exit /b 1
git add docs/data
git diff --cached --quiet && (echo Sin cambios en los datos. & exit /b 0)
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH:mm"') do set FECHA=%%i
git commit -m "Datos %FECHA%"
git push
