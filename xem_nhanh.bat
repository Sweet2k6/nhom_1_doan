@echo off
chcp 65001 >nul
cd /d "%~dp0"
title GEO BIG DATA - Xem nhanh, khong can CSDL
where python >nul 2>nul
if errorlevel 1 (
    echo LỖI: Máy chưa cài Python. Tải tại https://www.python.org/downloads/ rồi chạy lại.
    pause
    exit /b 1
)
echo ============================================================
echo   XEM NHANH WEBGIS - không cần cài thư viện, không cần CSDL
echo   Đọc bản chụp dữ liệu trong thư mục data\, giống bản trên GitHub Pages.
echo   Muốn dùng đủ chức năng với PostgreSQL/PostGIS: chạy chay_webgis.bat
echo ============================================================
echo Địa chỉ: http://127.0.0.1:8080/webgis_v2.html
echo Đóng cửa sổ này để tắt.
echo.
start "" cmd /c "timeout /t 2 >nul & start http://127.0.0.1:8080/webgis_v2.html"
python -m http.server 8080 --bind 127.0.0.1
pause
