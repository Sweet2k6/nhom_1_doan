@echo off
chcp 65001 >nul
cd /d "%~dp0"
title GEO BIG DATA - Don file thua
echo ============================================================
echo   DỌN FILE KHÔNG CÒN DÙNG - chạy một lần, xong tự xoá chính nó
echo ============================================================
echo Sẽ xoá:
echo   tao_du_lieu_webgis.py      mã cũ, đã thay bằng backend\pipeline.py
echo   Remote_Sensing_Tool\       công cụ cũ, đã thay bằng nút Quản trị - Xử lý ảnh .tif
echo   backend\__pycache__\       file tạm Python, tự sinh lại khi chạy
echo   assets\yeu-cau-co\         ảnh tham khảo, không còn dùng trong web
echo   ..\DAY_LEN_GITHUB.bat      đã thay bằng tu_dong_cap_nhat.bat
echo.
echo Các file này vẫn còn trong lịch sử GitHub nếu cần lấy lại.
echo.
set "OK="
set /p "OK=Gõ C rồi Enter để xoá, chỉ Enter để huỷ: "
if /i not "%OK%"=="C" (
    echo Đã huỷ, không xoá gì.
    pause
    exit /b 0
)
if exist "tao_du_lieu_webgis.py" del /q "tao_du_lieu_webgis.py"
if exist "Remote_Sensing_Tool" rmdir /s /q "Remote_Sensing_Tool"
if exist "backend\__pycache__" rmdir /s /q "backend\__pycache__"
if exist "assets\yeu-cau-co" rmdir /s /q "assets\yeu-cau-co"
if exist "..\DAY_LEN_GITHUB.bat" del /q "..\DAY_LEN_GITHUB.bat"
echo.
echo Đã dọn xong. Chạy tu_dong_cap_nhat.bat để cập nhật lên GitHub.
pause
(goto) 2>nul & del "%~f0"
