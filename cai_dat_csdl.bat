@echo off
chcp 65001 >nul
cd /d "%~dp0"
title GEO BIG DATA - Cai dat CSDL PostgreSQL/PostGIS
python -c "import fastapi, uvicorn, psycopg2, rasterio, multipart" 2>nul || (
    echo Đang cài thư viện Python cần thiết...
    python -m pip install -r backend\requirements.txt
)
python -m backend.setup_db
pause
