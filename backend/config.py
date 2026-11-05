"""
CẤU HÌNH CHUNG CỦA HỆ THỐNG GEO BIG DATA
========================================
Mọi thông số có thể ghi đè bằng file  backend/.env  (xem backend/.env.example) hoặc biến môi trường.

Kiến trúc lưu trữ lai (theo đề tài):
    Object Storage  ->  ảnh GeoTIFF chuẩn COG (LST / NDVI / TVDI theo tháng)
    PostgreSQL/PostGIS -> metadata ảnh + ranh giới phường (vector) + chuỗi thống kê theo thời gian
    FastAPI         ->  API truy vấn (toạ độ, vùng, thời gian, loại chỉ số, ngưỡng)
    WebGIS          ->  webgis_v2.html
"""
import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent      # thư mục dự án (chứa webgis_v2.html)
BACKEND_DIR = ROOT / 'backend'


def _load_env(path: Path):
    """Đọc file .env đơn giản (KEY=VALUE), không cần thư viện ngoài."""
    if not path.exists():
        return
    for line in path.read_text(encoding='utf-8').splitlines():
        line = line.strip()
        if not line or line.startswith('#') or '=' not in line:
            continue
        k, v = line.split('=', 1)
        os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


_load_env(BACKEND_DIR / '.env')


def env(key, default=None):
    return os.environ.get(key, default)


# ---------- PostgreSQL / PostGIS ----------
DB = {
    'host': env('PGHOST', 'localhost'),
    'port': int(env('PGPORT', '5432')),
    'dbname': env('PGDATABASE', 'geobigdata'),
    'user': env('PGUSER', 'postgres'),
    'password': env('PGPASSWORD', ''),
}

# ---------- Object Storage (kho đối tượng kiểu S3: bucket/key) ----------
OBJECT_STORE_DIR = Path(env('OBJECT_STORE_DIR', str(ROOT / 'object_storage')))
BUCKET = env('OBJECT_BUCKET', 'rs-data')

# ---------- Dữ liệu nguồn ----------
RAW_TIFF_DIR = env('RAW_TIFF_DIR', 'D:/data tiff')            # ảnh GeoTIFF xuất từ Google Earth Engine
WARDS_GEOJSON = ROOT / 'TPHCM_Phuong_Xa.geojson'              # ranh giới 168 phường/xã/đặc khu
PROVINCE_GEOJSON = ROOT / 'saigon.geojson'                    # ranh giới TP.HCM
WEB_DATA_DIR = ROOT / 'data'                                  # bản chụp tĩnh cho chế độ offline / GitHub Pages

# ---------- Chuỗi thời gian ----------
START_MONTH = env('START_MONTH', '2017-01')
END_MONTH = env('END_MONTH', '2026-10')
INDICES = ['LST', 'NDVI', 'TVDI']
UNITS = {'LST': '°C', 'NDVI': '', 'TVDI': ''}
DESCRIPTIONS = {
    'LST': 'Nhiệt độ bề mặt đất (Land Surface Temperature)',
    'NDVI': 'Chỉ số khác biệt thực vật (Normalized Difference Vegetation Index)',
    'TVDI': 'Chỉ số khô hạn nhiệt độ - thực vật (Temperature Vegetation Dryness Index)',
}
# Khoảng hợp lệ (dùng để cắt giá trị nội suy) và khoảng mã hoá ảnh PNG 8-bit cho web
VALID_RANGE = {'LST': (10.0, 70.0), 'NDVI': (-1.0, 1.0), 'TVDI': (-0.4, 1.1)}
ENCODE_RANGE = {'LST': (10.0, 70.0), 'NDVI': (-1.0, 1.0), 'TVDI': (-0.4, 1.1)}

NODATA = -9999.0
WEB_RES = 120.0          # độ phân giải ảnh hiển thị trên web (m, EPSG:3857)
MIN_COVERAGE = 0.10      # phường có < 10% pixel hợp lệ trong tháng (mây che) -> không tính tháng đó
GAPFILL_TAU = 3.0        # (tháng) hằng số suy giảm dị thường khi chỉ có ảnh thật ở một phía

# ---------- API ----------
API_HOST = env('API_HOST', '127.0.0.1')
API_PORT = int(env('API_PORT', '8000'))
SESSION_DAYS = int(env('SESSION_DAYS', '7'))


def month_range(start=START_MONTH, end=END_MONTH):
    """Danh sách tháng 'YYYY-MM' từ start đến end (bao gồm)."""
    y, m = map(int, start.split('-'))
    y2, m2 = map(int, end.split('-'))
    out = []
    while (y, m) <= (y2, m2):
        out.append(f'{y:04d}-{m:02d}')
        m += 1
        if m == 13:
            y, m = y + 1, 1
    return out


def cog_key(index, ym):
    """Khoá đối tượng của ảnh COG trong bucket."""
    return f'cog/{index}/{ym[:4]}/{index}_{ym.replace("-", "_")}.tif'


def web_png_key(index, ym):
    """Khoá đối tượng của ảnh PNG 8-bit (lớp pixel ~120 m cho WebGIS)."""
    return f'web/{index}/{index}_{ym.replace("-", "_")}.png'
