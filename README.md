# GEO BIG DATA – WebGIS giám sát LST · NDVI · TVDI TP.HCM

Đề tài: **Nghiên cứu xây dựng kiến trúc dữ liệu lớn phục vụ lưu trữ và truy vấn ảnh viễn thám và kết quả giải đoán** – Nhóm 1, K13 ĐH CNTT6, Trường ĐH Tài nguyên và Môi trường TP.HCM.

## 1. Kiến trúc

```
 Ảnh Landsat 8/9 (Google Earth Engine)  GeoTIFF LST · NDVI · TVDI theo tháng
        │  python -m backend.pipeline cog
        ▼
 OBJECT STORAGE  (bucket rs-data)       Cloud Optimized GeoTIFF: khối 256×256, nén DEFLATE,
   cog/<chỉ số>/<năm>/<chỉ số>_YYYY_MM.tif   kim tự tháp overview 2×…32×, HTTP Range Request
        │  python -m backend.pipeline fill   (lấp tháng thiếu, gắn nhãn "nội suy", kiểm định chéo)
        │  python -m backend.pipeline db
        ▼
 POSTGRESQL 16 + POSTGIS 3.6  (CSDL geobigdata – xem bằng pgAdmin 4)
   raster_metadata    metadata ảnh + hộp bao geometry (chỉ mục GiST)
   ward_boundary      ranh giới 168 phường/xã (MultiPolygon, chỉ mục GiST)
   time_series_stats  chuỗi TB/độ lệch/độ phủ phường × tháng × chỉ số – PHÂN VÙNG THEO NĂM
   app_user · user_session · activity_log · gapfill_validation · benchmark_result
        │
        ▼
 API TRUY VẤN (FastAPI)  http://127.0.0.1:8000/docs
   toạ độ · vùng · thời gian · loại chỉ số · ngưỡng · tile XYZ từ COG · tài khoản
        │
        ▼
 WEBGIS (webgis_v2.html: MapLibre GL + deck.gl 3D + Chart.js)
```

TimescaleDB không có bản cho PostgreSQL trên Windows nên bảng chuỗi thời gian dùng **Declarative Partitioning** gốc của PostgreSQL (mỗi năm một bảng con; truy vấn một năm chỉ quét một bảng con). Object Storage chạy cục bộ theo mô hình bucket/key của S3/MinIO; muốn dùng MinIO thật chỉ cần thay lớp `backend/store.py`.

## 2. Cài đặt và chạy (Windows)

Yêu cầu: Python 3.10+, PostgreSQL 16 + PostGIS (đã cài kèm pgAdmin 4), ảnh GeoTIFF trong `D:/data tiff`.

1. **Cài CSDL (một lần):** bấm đúp `cai_dat_csdl.bat` → nhập mật khẩu user `postgres` (mật khẩu đặt khi cài PostgreSQL). Script tự tạo CSDL `geobigdata`, các bảng, rồi chạy toàn bộ pipeline (lần đầu khoảng 30 phút; các lần sau chỉ xử lý ảnh mới).
2. **Chạy web:** bấm đúp `chay_webgis.bat` → trình duyệt mở `http://127.0.0.1:8000`. Tài liệu API, bấm thử trực tiếp: `http://127.0.0.1:8000/docs`.
3. **Xem CSDL bằng pgAdmin 4:** Servers → PostgreSQL 16 → Databases → `geobigdata` → Schemas → public → Tables. Truy vấn mẫu: mở `backend/truy_van_mau.sql` trong Query Tool.

Tài khoản: `admin` (giữ mật khẩu admin như bản web cũ), `nguoidung / 123456` (chỉ xem). Người dùng mới tự **Đăng ký** ở màn hình đăng nhập (vai trò người dùng). Mật khẩu lưu dạng băm PBKDF2-SHA256 trong bảng `app_user`.

**Chế độ offline / GitHub Pages:** nếu mở trang mà không có máy chủ API (ví dụ GitHub Pages), web tự chuyển sang đọc bản chụp tĩnh trong `data/` (do `python -m backend.pipeline web` xuất từ CSDL); tài khoản khi đó lưu trên trình duyệt. Các chức năng đọc trực tiếp ảnh COG (truy vấn điểm, tile 30 m, đo hiệu năng) cần máy chủ API.

Lệnh pipeline thủ công (trong thư mục dự án):

```
python -m backend.pipeline all  --input "D:/data tiff"   # toàn bộ
python -m backend.pipeline cog  --input "D:/data tiff"   # GeoTIFF -> COG (Object Storage)
python -m backend.pipeline fill                          # lấp tháng thiếu + kiểm định chéo
python -m backend.pipeline db                            # nạp PostgreSQL/PostGIS
python -m backend.pipeline web                           # xuất data/ cho chế độ offline
python -m backend.benchmark                              # đo hiệu năng
```

## 3. Dữ liệu 01/2017 – 10/2026

Mỗi chỉ số có đủ **118 tháng**. Ảnh vệ tinh thật: LST 58, NDVI 59, TVDI 58 tháng; các tháng còn lại (mùa mưa mây phủ kín, Landsat không chụp được mặt đất) được **nội suy** và luôn gắn nhãn:

- Trên bản đồ có nhãn "Nội suy"/"Ảnh thật"; dải màu dưới thanh thời gian: tím = ảnh thật, xám = nội suy.
- Công tắc **"Chỉ ảnh thật"** loại toàn bộ tháng nội suy khỏi mọi phép tính.
- Trong CSDL: cột `source` (`observed` / `gap_filled`) ở `raster_metadata` và `time_series_stats`.

Phương pháp nội suy (từng pixel 30 m): pipeline so sánh 3 cách bằng **kiểm định chéo 4-fold** trên toàn bộ tháng ảnh thật (lần lượt giấu ¼ số tháng, nội suy lại rồi so với ảnh thật), mỗi chỉ số dùng cách có sai số nhỏ nhất:

1. Nội suy tuyến tính theo thời gian giữa hai tháng ảnh thật gần nhất;
2. Khí hậu tháng: trung bình các năm của cùng tháng (giữ chu kỳ mùa khô – mùa mưa);
3. Khí hậu tháng + dị thường suy giảm: dị thường so với khí hậu tháng được nội suy rồi giảm dần theo khoảng cách tới ảnh thật, hằng số τ chọn bằng kiểm định chéo.

Kết quả kiểm định chéo 4-fold (sai số từng pixel 30 m; sai số trung bình theo phường nhỏ hơn):

| Chỉ số | Nội suy tuyến tính (**đang dùng**) | Khí hậu tháng | Khí hậu tháng + dị thường suy giảm |
|---|---|---|---|
| LST (°C) | **MAE 2,96 · RMSE 4,27 · r 0,70** | RMSE 4,99 | RMSE 4,63 (τ = 3 tháng) |
| NDVI | **MAE 0,063 · RMSE 0,098 · r 0,94** | RMSE 0,131 | RMSE 0,113 (τ = 6 tháng) |
| TVDI | **MAE 0,056 · RMSE 0,084 · r 0,91** | RMSE 0,108 | RMSE 0,094 (τ = 6 tháng) |

LST biến động theo thời tiết từng ngày chụp nên sai số nội suy lớn hơn NDVI/TVDI; khi phân tích cần độ tin cậy cao nên bật "Chỉ ảnh thật". Kết quả kiểm định lưu trong bảng `gapfill_validation` và hiện ở **Quản trị → Dữ liệu**.

**Muốn thay tháng nội suy bằng ảnh thật:** chạy `backend/gee_xuat_anh_thang.js` trong Google Earth Engine (gộp Landsat 8 + 9, che mây theo từng pixel, ghép trung vị theo tháng), chép ảnh tải về vào `D:/data tiff`, rồi vào **Quản trị → Dữ liệu → Xử lý dữ liệu**. Ảnh thật tự thay thế tháng nội suy tương ứng; các tháng còn thiếu được nội suy lại.

## 4. API truy vấn (`/docs`)

Bấm thử trực tiếp tại `http://127.0.0.1:8000/docs`, hoặc nhập `backend/GEO_BIG_DATA.postman_collection.json` vào Postman (23 request mẫu cho đủ 5 nhóm truy vấn; request "Đăng nhập" tự lưu token).

| Nhóm | Endpoint | Ví dụ |
|---|---|---|
| Toạ độ | `GET /api/query/point` | `?lon=106.7009&lat=10.7769&index=LST&from=2020-01&to=2020-12` |
| Vùng | `GET /api/query/region` · `POST /api/query/region` | `?ward_id=114&index=NDVI&method=cog` · thân là GeoJSON polygon |
| Thời gian | `GET /api/query/time` | `?index=LST&agg=year` |
| Loại chỉ số | `GET /api/query/index` | `?from=2023-01&to=2023-12` |
| Ngưỡng | `GET /api/query/threshold` | `?from=2020-01&to=2020-12&LST=gt:35&NDVI=lt:0.3&format=geojson` |
| Danh mục ảnh | `GET /api/catalog` | `?index=TVDI&bbox=106.6,10.7,106.8,10.9` |
| Tile từ COG | `GET /api/tiles/{chỉ số}/{YYYY-MM}/{z}/{x}/{y}.png` | dùng cho lớp Pixel khi phóng to |
| Object Storage | `GET /objects/rs-data/{khoá}` | hỗ trợ HTTP Range (206 Partial Content) |

## 5. Kết quả đo hiệu năng

Đo bằng `python -m backend.benchmark` trên máy của nhóm (04/11/2026), cùng 58 tháng ảnh LST thật; kết quả lưu ở bảng `benchmark_result` và trang **Kiến trúc → Hiệu năng**:

| Kịch bản | Đọc file GeoTIFF truyền thống | Kiến trúc COG + PostGIS |
|---|---|---|
| S1 Chuỗi LST tại 1 điểm (58 tháng) | 13 665 ms · giải nén 4,5 GB | **256 ms** · 14,5 MB (kết quả trùng khớp) |
| S2 Chuỗi LST trung bình Phường Sài Gòn | 16 156 ms · 4,5 GB | **302 ms** đọc cửa sổ COG · **5,4 ms** bảng thống kê |
| S3 Lọc phường LST > 35 °C và NDVI < 0,3 năm 2020 | 7 778 ms (13 ảnh) | **4,9 ms** SQL trên bảng phân vùng (cùng 51 phường) |
| S4 Tìm phường chứa một toạ độ | 1,7 ms quét tuần tự | **0,2 ms** chỉ mục GiST |

## 6. Cấu trúc thư mục

```
webgis_v2.html            giao diện WebGIS
assets/                   CSS, JavaScript, logo
data/                     bản chụp tĩnh cho chế độ offline (xuất từ CSDL)
backend/
  config.py               cấu hình (đọc backend/.env)
  store.py                Object Storage (bucket/key)
  raster.py               COG, nội suy, thống kê phường, tile, đọc điểm/vùng
  pipeline.py             pipeline cog → fill → db → web
  schema.sql              lược đồ CSDL (bảng, phân vùng, chỉ mục, view, hàm)
  loader.py · repo.py · db.py   nạp dữ liệu, truy vấn dùng chung, kết nối
  api.py                  máy chủ FastAPI
  benchmark.py            đo hiệu năng
  truy_van_mau.sql        truy vấn mẫu cho pgAdmin 4
  GEO_BIG_DATA.postman_collection.json   bộ request mẫu cho Postman
  gee_xuat_anh_thang.js   script Google Earth Engine lấy thêm tháng ảnh thật
  setup_db.py             cài đặt lần đầu (cai_dat_csdl.bat)
object_storage/           ảnh COG (~10 GB, không đưa lên GitHub)
```

Mã cũ không còn dùng (có thể xoá): `tao_du_lieu_webgis.py` (thay bằng `backend/pipeline.py`) và `Remote_Sensing_Tool/` (công cụ tính chỉ số → Excel nay là `POST /api/tools/calculate`, nút **Quản trị → Xử lý ảnh .tif**).

Ghi chú: bộ cài PostGIS đặt biến môi trường `PROJ_LIB`, `GDAL_DATA` trỏ tới bản PROJ cũ làm rasterio báo "The EPSG code is unknown"; backend tự trỏ lại về dữ liệu đi kèm rasterio (`backend/__init__.py`).
