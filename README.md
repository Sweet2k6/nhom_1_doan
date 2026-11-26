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

0. **Xem nhanh, không cần cài gì thêm:** bấm đúp `xem_nhanh.bat` (chỉ cần Python) → mở `http://127.0.0.1:8080/webgis_v2.html`, web đọc bản chụp dữ liệu trong `data/` giống bản trên GitHub Pages. Hợp để trình chiếu trên máy không cài PostgreSQL.
1. **Cài CSDL (một lần):** bấm đúp `cai_dat_csdl.bat` → nhập mật khẩu user `postgres` (mật khẩu đặt khi cài PostgreSQL). Script tự tạo CSDL `geobigdata`, các bảng, rồi chạy toàn bộ pipeline (lần đầu khoảng 30 phút; các lần sau chỉ xử lý ảnh mới).
2. **Chạy web:** bấm đúp `chay_webgis.bat` → trình duyệt mở `http://127.0.0.1:8000`. Tài liệu API, bấm thử trực tiếp: `http://127.0.0.1:8000/docs`.
3. **Cập nhật lên GitHub sau khi sửa:** bấm đúp **`tu_dong_cap_nhat.bat`**. Script tự liệt kê file đã đổi, đổi số phiên bản `?v=` trong `webgis_v2.html` (để trình duyệt tải CSS/JS mới, không dùng bản cũ trong bộ nhớ đệm), hỏi ghi chú (Enter để dùng ngày giờ), lấy bản mới của các bạn trong nhóm rồi đẩy lên `https://github.com/Sweet2k6/nh-m-1`. Đổi tài khoản/kho: sửa 2 dòng `GH_USER`, `GH_REPO` ở đầu file.
4. **Xem CSDL bằng pgAdmin 4:** Servers → PostgreSQL 16 → Databases → `geobigdata` → Schemas → public → Tables. Truy vấn mẫu: mở `backend/truy_van_mau.sql` trong Query Tool.

Tài khoản: `admin` (quản trị; đặt mật khẩu bằng cách bấm đúp **`dat_mat_khau_admin.bat`** rồi gõ mật khẩu mới), `nguoidung / 123456` (chỉ xem). Người dùng mới tự **Tạo tài khoản** ở màn hình đăng nhập (vai trò người dùng). Mật khẩu lưu dạng băm PBKDF2-SHA256 trong bảng `app_user`. Mỗi lần mở web đều phải đăng nhập lại (không tự vào bằng phiên cũ).

**Bật GitHub Pages (một lần):** trên GitHub vào Settings → Pages → Branch `main`, thư mục `/ (root)` → Save. Khoảng 1 phút sau web chạy ở `https://sweet2k6.github.io/nh-m-1/` (trang `index.html` tự chuyển sang `webgis_v2.html`, giữ nguyên phần `#…` của liên kết chia sẻ).

**Chế độ offline / GitHub Pages:** nếu mở trang mà không có máy chủ API (ví dụ GitHub Pages), web tự chuyển sang đọc bản chụp tĩnh trong `data/` (do `python -m backend.pipeline web` xuất từ CSDL); tài khoản khi đó lưu trên trình duyệt. Các chức năng đọc trực tiếp ảnh COG (truy vấn điểm, tile 30 m, đo hiệu năng) cần máy chủ API.

Lệnh pipeline thủ công (trong thư mục dự án):

```
python -m backend.pipeline all  --input "D:/data tiff"   # toàn bộ
python -m backend.pipeline cog  --input "D:/data tiff"   # GeoTIFF -> COG (Object Storage)
python -m backend.pipeline fill                          # lấp tháng thiếu + kiểm định chéo
python -m backend.pipeline db                            # nạp PostgreSQL/PostGIS
python -m backend.pipeline web                           # xuất data/ cho chế độ offline
python -m backend.pipeline clip                          # cắt lại ảnh web theo ranh giới TP.HCM rồi xuất data/
python -m backend.benchmark                              # đo hiệu năng
```

## 2b. Giao diện WebGIS (bản 12/11/2026)

- **Đăng nhập:** nền là "đường nhiệt" vẽ từ ảnh LST Landsat thật: mỗi đường là một hàng điểm ảnh cắt ngang thành phố, đỉnh càng cao càng nóng; đoạn đỏ là 10 % diện tích nóng nhất của tháng, đoạn xanh là mặt nước. Lần đầu các đường hiện dần như một lượt quét của vệ tinh, sau đó chuyển chậm qua các tháng mùa khô. Đăng nhập xong các đường hạ phẳng rồi bản đồ bay vào TP.HCM. Mỗi lần mở trang đều phải đăng nhập; ô "Nhớ tên đăng nhập" chỉ nhớ tên, không nhớ mật khẩu.
- **Bố cục:** thanh trên (menu ☰, tên hệ thống, ba chỉ số Nhiệt độ bề mặt · Phủ xanh · Khô hạn, ô tìm nhanh, tài khoản) · bản đồ ở giữa · **một bảng phân tích bên phải** (ẩn/hiện bằng nút mũi tên ở mép bản đồ) · dòng thời gian ở đáy bản đồ.
- **Trồng cây xanh (phím `C`)**, nút có mầm cây trên thanh trên: đánh giá lợi ích theo kịch bản trồng cây, xem mục 2c.
- **Menu ☰ (phím `M`)** gom các mục phụ: bản đồ nền (Bản đồ trắng mặc định, **Google Maps**, Đường phố, Địa hình), giao diện tối, khung và lưới kinh vĩ độ, tên đường/địa danh, xuất dữ liệu, lưu ảnh bản đồ, trình diễn 5 nơi nổi bật, sao chép liên kết, toàn màn hình, kiến trúc lưu trữ và truy vấn, quản trị (admin), phím tắt, đăng xuất.
- **Bảng phân tích** có các thẻ: *Tổng quan* (toàn thành hoặc phường đang chọn: 3 chỉ số, diễn biến, lịch theo tháng, thông tin hành chính) · *Xếp hạng* (lọc theo tên, lọc theo ngưỡng LST/NDVI/TVDI, bảng 168 phường sắp xếp được) · *Thống kê* (phân bố, tương quan cây xanh – nhiệt độ) · *So sánh* (tối đa 4 phường) · *Xuất file* · *Điểm* (hiện khi tra giá trị tại một điểm).
- **Xuất file:** bảng **Excel (.xlsx)** theo phạm vi (tất cả, thỏa bộ lọc, đang so sánh) và nội dung (khung đang xem, chuỗi theo tháng, chuỗi theo năm; mỗi chỉ số một trang, có trang Thông tin và Nguồn từng tháng), **CSV**, **GeoJSON** ranh giới kèm số liệu (mở bằng QGIS/ArcGIS), **ảnh bản đồ PNG**, **ảnh gốc GeoTIFF (COG 30 m)** của tháng đang xem. File Excel được tạo ngay trên trình duyệt, không cần thư viện ngoài.
- **Trên bản đồ:** Phẳng / Nổi khối, Theo phường / Ô ảnh 120 m (góc trên trái); kim chỉ bắc, phóng to/thu nhỏ, về toàn thành, tra giá trị tại điểm (góc trên phải); chú giải kiêm tên bản đồ (góc dưới trái). Bấm một phường để mở thẻ thông tin, bấm lại đúng phường đó để đóng.
- **Dòng thời gian:** dải màu mỗi vạch một tháng (màu theo trung bình toàn thành), tháng nội suy có vạch chéo; chọn khoảng thời gian, Cả kỳ / Tháng / Năm; nút tùy chọn có tốc độ chạy, chạy lặp lại, *chỉ tính tháng có ảnh thật*.
- **Tìm nhanh `Ctrl + K`** và phím tắt: `1 2 3` chỉ số, `D` nổi khối, `P` ô ảnh, `Cách` chạy thời gian, `← →` tháng, `H` về toàn thành, `T` sáng/tối, `F` toàn màn hình, `M` menu, `C` trồng cây xanh, `?` phím tắt.
- **Ảnh hiển thị luôn cắt theo ranh giới TP.HCM:** trước đây khoảng một phần ba số tháng (tháng nội suy và tháng tải bổ sung từ GEE) được xuất theo khung chữ nhật nên lộ biển, tỉnh lân cận và đường ghép giữa các cảnh Landsat chụp khác ngày. Nay ảnh PNG 120 m và tile 30 m đều cắt theo hợp 168 phường/xã (`raster.clip_mask`); số liệu thống kê theo phường không đổi.

## 2c. Trồng cây xanh – lợi ích theo kịch bản trồng cây (22/11/2026)

Đánh giá nhanh lợi ích môi trường và kinh tế của các kịch bản trồng cây xanh, gắn với dữ liệu viễn thám của 168 phường, xã. Mở bằng nút **Trồng cây xanh** trên thanh trên, phím `C`, menu ☰ → Công cụ, `Ctrl + K` gõ "trồng cây", hoặc nút mầm cây trong thẻ thông tin phường / thẻ Tổng quan của phường. Hộp thoại có 3 trang:

- **Tính lợi ích:** chọn 1 trong 5 kịch bản (kịch bản tham chiếu, hàng cây đường phố, công viên, rừng ngập mặn Cần Giờ, mái nhà và ban công xanh), chọn phường/xã nơi trồng, sửa thông số (gõ số kiểu Việt `1.000`, `0,85`); kết quả tính lại ngay. Cảnh minh hoạ cây mọc từ năm 0 đến năm *T*, kéo thanh năm để xem từng giai đoạn; biểu đồ lợi ích ròng theo năm có điểm hoà vốn.
- **Công thức:** bảng 9 công thức kèm cột *Thay số* theo thông số đang nhập; bảng ký hiệu; giả định tính toán; nút sao chép công thức dạng phương trình Word.
- **Thuyết minh:** mục tiêu, đầu vào, đầu ra, dữ liệu, phương pháp, giới hạn; bảng kiểm tra công thức so sánh kết quả hệ thống với phép tính tay trên kịch bản tham chiếu (tổng **210.000.000 đ**, O₂ **145,45 tấn**).

| Chỉ tiêu | Công thức |
|---|---|
| CO₂ hấp thụ (tấn) | CO₂ = N × C × T / 1000 |
| O₂ tạo ra (tấn) | O₂ = CO₂ × 0,727 (= 32/44) |
| Sinh khối tăng thêm (kg) | B_total = N × B × T |
| Diện tích bóng mát (m²) | S_total = N × S × f |
| Nước mưa giữ lại (m³) | V = N × R × T / 1000 |
| Giá trị carbon, sinh khối, nước (đ) | G₁ = CO₂ × P₁; G₂ = N × B × T × P₂; G₃ = V × P₃ |
| Tổng lợi ích quy đổi (đ) | G_tổng = G₁ + G₂ + G₃ − C_đầu tư − C_bảo dưỡng, với C_đầu tư = N × c_t, C_bảo dưỡng = N × c_b × T |

**Gắn với WebGIS:** khi chọn phường, web ước tính tán cây thêm bằng bao nhiêu % diện tích phường, m² cây xanh thêm mỗi người dân, NDVI trước/sau (tán cây NDVI ≈ 0,7 phủ lên phần diện tích S_total), nhiệt độ bề mặt thay đổi theo hệ số hồi quy LST–NDVI giữa các phường trong khung thời gian đang xem (ước tính thô để so sánh kịch bản), số phường vượt thêm về độ phủ xanh, và gợi ý số cây để NDVI của phường bằng trung bình các phường. Nút **Xem cây trên bản đồ** rắc cây (mỗi chấm đại diện một số cây) vào đúng ranh giới phường, cây nhú lên thành làn sóng từ giữa phường ra. **Tải Excel** xuất 4 trang: thông số, kết quả, diễn biến từng năm, tác động tại phường.

Thông số mặc định của các kịch bản là giá trị tham khảo để minh hoạ, nên thay bằng số liệu khảo sát thực tế. Công thức chỉ quy đổi ra tiền phần carbon, sinh khối, nước mưa (chưa tính làm mát, sức khoẻ, cảnh quan), nên kịch bản cây đô thị có chi phí trồng và chăm sóc thường ra tổng âm; web ghi chú điều này ngay dưới biểu đồ hoà vốn. Mã nguồn: `assets/js/plant.js`, giao diện ở cuối `assets/webgis.css`.

## 3. Dữ liệu 01/2017 – 10/2026

Mỗi chỉ số có đủ **118 tháng**. Ảnh vệ tinh thật: **LST 95, NDVI 114, TVDI 58 tháng** (đã bổ sung từ GEE, xem cuối mục); các tháng còn lại (mùa mưa mây phủ kín) được **nội suy** và luôn gắn nhãn:

- Trên bản đồ có nhãn "Nội suy"/"Ảnh thật"; dải màu dưới thanh thời gian: tím = ảnh thật, xám = nội suy.
- Công tắc **"Chỉ ảnh thật"** loại toàn bộ tháng nội suy khỏi mọi phép tính.
- Trong CSDL: cột `source` (`observed` / `gap_filled`) ở `raster_metadata` và `time_series_stats`.

Phương pháp nội suy (từng pixel 30 m): pipeline so sánh 3 cách bằng **kiểm định chéo 4-fold** trên toàn bộ tháng ảnh thật (lần lượt giấu ¼ số tháng, nội suy lại rồi so với ảnh thật), mỗi chỉ số dùng cách có sai số nhỏ nhất:

1. Nội suy tuyến tính theo thời gian giữa hai tháng ảnh thật gần nhất;
2. Khí hậu tháng: trung bình các năm của cùng tháng (giữ chu kỳ mùa khô – mùa mưa);
3. Khí hậu tháng + dị thường suy giảm: dị thường so với khí hậu tháng được nội suy rồi giảm dần theo khoảng cách tới ảnh thật, hằng số τ chọn bằng kiểm định chéo.

Kết quả kiểm định chéo 4-fold sau khi bổ sung ảnh GEE (sai số từng ô ảnh 30 m; sai số trung bình theo phường nhỏ hơn):

| Chỉ số | Nội suy tuyến tính | Khí hậu tháng | Khí hậu tháng + dị thường suy giảm |
|---|---|---|---|
| LST (°C) | RMSE 4,54 | RMSE 4,71 | **MAE 3,39 · RMSE 4,51 · r 0,66 (τ = 2 tháng, đang dùng)** |
| NDVI | **MAE 0,087 · RMSE 0,140 · r 0,92 (đang dùng)** | RMSE 0,152 | RMSE 0,141 (τ = 2 tháng) |
| TVDI | **MAE 0,056 · RMSE 0,084 · r 0,91 (đang dùng)** | RMSE 0,108 | RMSE 0,094 (τ = 6 tháng) |

Sai số LST, NDVI cao hơn bản trước (4,27 °C; 0,098) vì tập kiểm định nay gồm thêm nhiều tháng mùa mưa (vốn biến động mạnh, khó đoán), không phải vì nội suy kém đi; đồng thời số tháng phải nội suy toàn phần giảm từ 60 xuống 23 (LST) và từ 59 xuống 4 (NDVI).

LST biến động theo thời tiết từng ngày chụp nên sai số nội suy lớn hơn NDVI/TVDI; khi phân tích cần độ tin cậy cao nên bật "Chỉ ảnh thật". Kết quả kiểm định lưu trong bảng `gapfill_validation` và hiện ở **Quản trị → Dữ liệu**.

### Bổ sung ảnh thật từ Google Earth Engine (11/2026)

`backend/gee_tai_du_lieu.py` tự tải từ GEE (dự án `GEE_PROJECT` trong `backend/.env`) **chỉ những tháng còn thiếu** vào `D:/data tiff/GEE_bo_sung/` — ảnh cũ của nhóm giữ nguyên:

```
python -c "import ee; ee.Authenticate()"            # đăng nhập GEE một lần (tài khoản email trường)
python -m backend.gee_tai_du_lieu --kiem-tra         # so sánh với ảnh cũ ở cùng tháng trước khi trộn
python -m backend.gee_tai_du_lieu --chi-xem          # xem độ phủ không mây từng tháng, chưa tải
python -m backend.gee_tai_du_lieu                    # tải (mặc định LST + NDVI)
python -m backend.pipeline all                       # COG -> lấp mây/nội suy -> CSDL -> web
```

Kết quả: **LST 58 → 95 tháng ảnh thật, NDVI 59 → 114 tháng** (trên 118). Cách làm và lý do:

| Lựa chọn | Lý do (kiểm chứng bằng `--kiem-tra` trên các tháng nhóm đã có ảnh) |
|---|---|
| Landsat 8 + 9, che mây chặt: cờ mây/bóng/mây ti, độ tin cậy mây/mây ti ≥ trung bình, nới vùng mây 90 m | LST khớp ảnh cũ: r = 0,84–0,95, chênh 0–1,4 °C |
| **Không** dùng Landsat 7 | Landsat 7 không có kênh mây ti → mây mỏng lọt qua, LST mùa mưa lạnh đi 7–11 °C so với ảnh cũ |
| NDVI: Landsat 8/9, chỗ mây lấp bằng Sentinel-2 L2A (hiệu chỉnh băng phổ theo HLS v2.0, che mây Cloud Score+) | NDVI khớp ảnh cũ r ≈ 0,90, chênh ≈ −0,01; Sentinel-2 chụp 5 ngày/lần nên mùa mưa vẫn phủ 83–99 % |
| Không lấp mây bằng ảnh ±1 tháng | Thử nghiệm làm r giảm, có tháng lệch −9 °C |
| **Không** thêm TVDI | TVDI cũ tính theo cách khác (so cùng tháng r ≈ 0,07, kể cả khi tính theo từng cảnh) → trộn sẽ lẫn hai công thức; tháng thiếu TVDI vẫn nội suy |
| Lọc hợp lý vật lý LST: ô ảnh < 18 °C là đỉnh mây sót → bỏ; tháng có > 5 % ô như vậy → bỏ cả tháng (4 tháng: 07/2018, 06/2020, 06/2025, 11/2025) | Mặt đất TP.HCM không lạnh hơn ~18 °C (ảnh cũ của nhóm thấp nhất 17–18 °C); `python -m backend.gee_tai_du_lieu --loc-lst` lọc lại ảnh đã tải |
| Nhận tháng khi phần không mây của **riêng tháng đó** ≥ 15 % diện tích TP.HCM | Tháng mây che một phần: pipeline giữ nguyên pixel thật, lấp pixel mây bằng nội suy theo thời gian (ước lượng chỉ từ các tháng khác); bản gốc cất ở `cog_raw/`, web hiện nhãn "Ảnh thật 18 %" |

Cũng có thể chép ảnh tự xuất (`LST_HCMC_YYYY_MM.tif`, cùng lưới EPSG:32648, 30 m) vào `D:/data tiff` rồi vào **Quản trị → Dữ liệu → Xử lý dữ liệu**; script tham khảo cho GEE Code Editor: `backend/gee_xuat_anh_thang.js`.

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

Đo bằng `python -m backend.benchmark` trên máy của nhóm (26/11/2026), cùng 95 tháng ảnh LST thật; kết quả lưu ở bảng `benchmark_result` và trang **Kiến trúc → Hiệu năng** (trang này chỉ hiện lần đo mới nhất):

| Kịch bản | Đọc file GeoTIFF truyền thống | Kiến trúc COG + PostGIS |
|---|---|---|
| S1 Chuỗi LST tại 1 điểm (95 tháng) | 25 358 ms · giải nén 7,2 GB | **463 ms** · 23,8 MB (kết quả trùng khớp) |
| S2 Chuỗi LST trung bình Phường Sài Gòn | 32 066 ms · 7,2 GB | **565 ms** đọc cửa sổ COG · **6,9 ms** bảng thống kê |
| S3 Lọc phường LST > 35 °C và NDVI < 0,3 năm 2020 | 14 623 ms (21 ảnh) · 64 phường | **8,0 ms** SQL trên bảng phân vùng · 65 phường |
| S4 Tìm phường chứa một toạ độ | 2,5 ms quét tuần tự | **0,3 ms** chỉ mục GiST |

Tháng ảnh thật bị mây che một phần: ảnh chính đã lấp pixel mây, bản gốc nằm ở `cog_raw/`. S1 đọc bản `cog_raw/` để so đúng cùng dữ liệu với GeoTIFF gốc. Ở S3, bảng thống kê tính trên ảnh đã lấp mây nên ra 65 phường; tính lại từ chính các ảnh đã lấp mây cũng ra 65, còn ảnh gốc (còn mây) ra 64.

## 6. Cấu trúc thư mục

```
webgis_v2.html            giao diện WebGIS (index.html tự chuyển sang trang này)
assets/                   webgis.css, logo, favicon
  js/                     core · backend · map · map3d · panels · export · plant (trồng cây xanh) · admin · login · main
data/                     bản chụp tĩnh cho chế độ offline (xuất từ CSDL)
saigon.geojson            ranh giới TP.HCM · TPHCM_Phuong_Xa.geojson: ranh giới 168 phường/xã (bản gốc cho backend)
xem_nhanh.bat             mở web không cần CSDL (chỉ cần Python)
chay_webgis.bat           chạy máy chủ API + WebGIS (PostgreSQL/PostGIS)
cai_dat_csdl.bat          cài CSDL lần đầu · dat_mat_khau_admin.bat: đặt lại mật khẩu admin
tu_dong_cap_nhat.bat      cập nhật lên GitHub một lần bấm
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
  gee_tai_du_lieu.py      tải tự động ảnh thật còn thiếu từ Google Earth Engine (Python)
  gee_xuat_anh_thang.js   script Google Earth Engine (Code Editor) tham khảo
  setup_db.py             cài đặt lần đầu (cai_dat_csdl.bat)
object_storage/           ảnh COG (~10 GB, không đưa lên GitHub)
```

Mã cũ không còn dùng đã được dọn: `tao_du_lieu_webgis.py` (thay bằng `backend/pipeline.py`) và `Remote_Sensing_Tool/` (công cụ tính chỉ số → Excel nay là `POST /api/tools/calculate`, nút **Quản trị → Xử lý ảnh .tif**). Nếu trong thư mục vẫn còn, bấm đúp `don_dep_file_thua.bat` một lần (script hỏi lại trước khi xoá rồi tự xoá chính nó), sau đó chạy `tu_dong_cap_nhat.bat`.

Ghi chú: bộ cài PostGIS đặt biến môi trường `PROJ_LIB`, `GDAL_DATA` trỏ tới bản PROJ cũ làm rasterio báo "The EPSG code is unknown"; backend tự trỏ lại về dữ liệu đi kèm rasterio (`backend/__init__.py`).
