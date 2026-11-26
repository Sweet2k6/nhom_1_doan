@echo off
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"
title GEO BIG DATA - Tu dong cap nhat len GitHub

rem ===== Đổi 2 dòng này nếu dùng tài khoản hoặc kho GitHub khác =====
set "GH_USER=Sweet2k6"
set "GH_REPO=Sweet2k6/nh-m-1"
rem =================================================================
for /f "tokens=1,2 delims=/" %%a in ("%GH_REPO%") do (set "OWNER=%%a" & set "RNAME=%%b")

echo ============================================================
echo   TỰ ĐỘNG CẬP NHẬT WEBGIS LÊN GITHUB
echo   Kho: https://github.com/%GH_REPO%
echo ============================================================
echo.

where git >nul 2>nul
if errorlevel 1 (
    echo LỖI: Máy chưa cài Git. Tải tại https://git-scm.com/download/win rồi chạy lại.
    goto :end
)
if not exist ".git" (
    echo LỖI: Thư mục này chưa phải kho Git, hãy đặt file này trong thư mục Bai_Tap_Nhom_1.
    goto :end
)
rem máy mới chưa khai báo tên người commit -> dùng tên tài khoản GitHub
git config user.name >nul 2>nul || git config user.name "%GH_USER%"
git config user.email >nul 2>nul || git config user.email "%GH_USER%@users.noreply.github.com"

rem ---- 1. Có thay đổi gì không ----
set "CHANGED="
for /f "delims=" %%L in ('git status --porcelain') do set "CHANGED=1"
if not defined CHANGED (
    echo Không có file nào thay đổi. Vẫn kiểm tra và đẩy các bản lưu chưa lên GitHub.
    echo.
    goto :sync
)
echo Các file đã thay đổi:
git status --short
echo.

rem ---- 2. Đổi số phiên bản ?v=... để trình duyệt tải CSS/JS mới, không dùng bản cũ trong bộ nhớ đệm ----
powershell -NoProfile -ExecutionPolicy Bypass -Command "$p=(Resolve-Path 'webgis_v2.html').Path; $s=[IO.File]::ReadAllText($p); $v=Get-Date -Format 'yyyyMMddHHmm'; $n=[regex]::Replace($s,'\?v=[0-9A-Za-z]+','?v='+$v); if($n -ne $s){ [IO.File]::WriteAllText($p,$n,(New-Object Text.UTF8Encoding $false)); Write-Host ('Phien ban tai nguyen moi: ?v='+$v) }"

rem ---- 3. Ghi chú cho lần cập nhật ----
for /f "delims=" %%T in ('powershell -NoProfile -Command "Get-Date -Format 'dd-MM-yyyy HH:mm'"') do set "STAMP=%%T"
set "MSG="
set /p "MSG=Ghi chú cho lần cập nhật này, bấm Enter để bỏ qua: "
if not defined MSG set "MSG=Cập nhật !STAMP!"
> "%TEMP%\gbd_commit.txt" echo(!MSG!
git add -A
git commit -q -F "%TEMP%\gbd_commit.txt"
if errorlevel 1 (
    echo LỖI: Không tạo được bản lưu commit. Chụp màn hình này gửi lại cho Claude.
    goto :end
)
del "%TEMP%\gbd_commit.txt" >nul 2>nul
echo Đã lưu: !MSG!
echo.

:sync
rem ---- 4. Lấy bản mới của các bạn trong nhóm trước, rồi đẩy lên ----
rem    ghi tên tài khoản vào địa chỉ để Git hỏi đúng tài khoản khi đăng nhập
git remote set-url origin https://%GH_USER%@github.com/%GH_REPO%.git
echo Đang lấy bản mới nhất trên GitHub...
git pull --rebase --autostash -q origin main
if errorlevel 1 (
    git rebase --abort >nul 2>nul
    echo.
    echo *** LỖI: bản trên GitHub và bản trên máy sửa trùng một chỗ. ***
    echo     Mở thư mục bằng VS Code để gộp, hoặc chụp màn hình gửi lại cho Claude.
    goto :restore
)
echo Đang đẩy lên GitHub, nếu trình duyệt hiện lên thì đăng nhập tài khoản %GH_USER%...
git push -u origin main
if errorlevel 1 (
    echo.
    echo *** LỖI: chưa đẩy lên được. Kiểm tra mạng, hoặc chụp màn hình gửi lại cho Claude. ***
    goto :restore
)
echo.
echo === XONG. Đã cập nhật lên https://github.com/%GH_REPO% ===
echo     Trang web GitHub Pages, nếu đã bật: https://%OWNER%.github.io/%RNAME%/
echo     khoảng 1 phút sau trang mới đổi, bấm Ctrl + F5 để tải lại.

:restore
git remote set-url origin https://github.com/%GH_REPO%.git

:end
echo.
pause
