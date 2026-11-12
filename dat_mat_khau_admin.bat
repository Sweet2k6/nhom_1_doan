@echo off
chcp 65001 >nul
cd /d "%~dp0"
title GEO BIG DATA - Dat lai mat khau admin
python -m backend.dat_mat_khau_admin
echo.
pause
