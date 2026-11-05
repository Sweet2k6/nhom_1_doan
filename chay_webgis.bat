@echo off
chcp 65001 >nul
cd /d "%~dp0"
title GEO BIG DATA - May chu API + WebGIS
python -c "import fastapi, uvicorn, psycopg2, rasterio, multipart" 2>nul || (
    echo Đang cài thư viện Python cần thiết...
    python -m pip install -r backend\requirements.txt
)
if not exist "backend\.env" (
    echo [!] Chưa cấu hình CSDL - web sẽ chạy CHẾ ĐỘ OFFLINE với dữ liệu tĩnh trong data\
    echo     Chạy cai_dat_csdl.bat một lần để dùng PostgreSQL/PostGIS.
    echo.
)
echo WebGIS : http://127.0.0.1:8000
echo API    : http://127.0.0.1:8000/docs
echo Đóng cửa sổ này để tắt máy chủ.
start "" cmd /c "timeout /t 3 >nul & start http://127.0.0.1:8000/"
python -m backend.api
pause
