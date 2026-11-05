-- =====================================================================
--  TRUY VẤN MẪU – CSDL geobigdata (mở bằng pgAdmin 4 > Query Tool, chạy từng câu bằng F5)
--  5 nhóm truy vấn theo đề tài: toạ độ · vùng · thời gian · loại chỉ số · ngưỡng
-- =====================================================================

-- 0. TỔNG QUAN DANH MỤC ẢNH (ảnh thật / nội suy, dung lượng) -----------------
SELECT * FROM v_catalog_summary;

-- 1. THEO TOẠ ĐỘ ------------------------------------------------------------
-- 1a. Điểm (106.7009, 10.7769) thuộc phường nào? (ST_Contains dùng chỉ mục GiST)
SELECT ward_id, loai || ' ' || ten_xa AS phuong_xa, dan_so, dtich_km2
FROM ward_boundary
WHERE ST_Contains(geom, ST_SetSRID(ST_Point(106.7009, 10.7769), 4326));

-- 1b. Những ảnh COG nào phủ điểm đó trong năm 2024? (giá trị pixel do API đọc trực tiếp từ COG:
--     GET /api/query/point?lon=106.7009&lat=10.7769&index=LST&from=2024-01&to=2024-12)
SELECT index_code, to_char(acq_month, 'MM/YYYY') AS thang, source, bucket || '/' || object_key AS doi_tuong,
       overviews, round(file_size / 1048576.0, 1) AS mb
FROM raster_metadata
WHERE acq_month BETWEEN '2024-01-01' AND '2024-12-01'
  AND ST_Intersects(footprint, ST_SetSRID(ST_Point(106.7009, 10.7769), 4326))
ORDER BY index_code, acq_month;

-- 2. THEO VÙNG ---------------------------------------------------------------
-- 2a. Chuỗi LST theo tháng của Phường Sài Gòn
SELECT to_char(acq_month, 'MM/YYYY') AS thang, round(mean_val::numeric, 2) AS lst_tb, round(coverage::numeric, 2) AS do_phu, source
FROM v_ward_month
WHERE index_code = 'LST' AND ten_xa = 'Sài Gòn'
ORDER BY acq_month;

-- 2b. Các phường giáp ranh Phường Sài Gòn (ST_Touches) và NDVI trung bình 2025 của chúng
SELECT b.loai || ' ' || b.ten_xa AS phuong_ke_ben, round(avg(s.mean_val)::numeric, 3) AS ndvi_2025
FROM ward_boundary a
JOIN ward_boundary b ON ST_Touches(a.geom, b.geom)
JOIN time_series_stats s ON s.ward_id = b.ward_id AND s.index_code = 'NDVI'
     AND s.acq_month BETWEEN '2025-01-01' AND '2025-12-01'
WHERE a.ten_xa = 'Sài Gòn'
GROUP BY b.ward_id, b.loai, b.ten_xa
ORDER BY ndvi_2025;

-- 3. THEO THỜI GIAN ------------------------------------------------------------
-- 3a. LST trung bình toàn TP theo từng năm (số tháng ảnh thật / tổng tháng)
SELECT extract(year FROM acq_month)::int AS nam, round(avg(mean_val)::numeric, 2) AS lst_tb,
       count(DISTINCT acq_month) FILTER (WHERE source = 'observed') AS thang_anh_that,
       count(DISTINCT acq_month) AS tong_thang
FROM time_series_stats
WHERE index_code = 'LST'
GROUP BY 1 ORDER BY 1;

-- 3b. Mùa khô (tháng 1–4) và mùa mưa (tháng 5–11): LST trung bình
SELECT CASE WHEN extract(month FROM acq_month) BETWEEN 5 AND 11 THEN 'Mùa mưa' ELSE 'Mùa khô' END AS mua,
       round(avg(mean_val)::numeric, 2) AS lst_tb
FROM time_series_stats WHERE index_code = 'LST' AND source = 'observed'
GROUP BY 1;

-- 4. THEO LOẠI CHỈ SỐ ------------------------------------------------------------
-- 4a. Thống kê 3 chỉ số toàn TP năm 2023
SELECT index_code, round(avg(mean_val)::numeric, 3) AS tb, round(min(mean_val)::numeric, 3) AS nho_nhat,
       round(max(mean_val)::numeric, 3) AS lon_nhat, round(stddev_pop(mean_val)::numeric, 3) AS do_lech_chuan
FROM time_series_stats
WHERE acq_month BETWEEN '2023-01-01' AND '2023-12-01'
GROUP BY index_code ORDER BY index_code;

-- 4b. Tương quan NDVI – LST giữa các phường (cả giai đoạn)
SELECT round(corr(ndvi, lst)::numeric, 3) AS he_so_tuong_quan
FROM fn_ward_period_avg('2017-01-01', '2026-10-01');

-- 5. THEO NGƯỠNG ---------------------------------------------------------------
-- 5a. Phường nóng + ít cây xanh năm 2020: LST > 35 °C và NDVI < 0.3
SELECT w.loai || ' ' || w.ten_xa AS phuong_xa, round(a.lst::numeric, 2) AS lst, round(a.ndvi::numeric, 3) AS ndvi,
       round(a.tvdi::numeric, 3) AS tvdi
FROM fn_ward_period_avg('2020-01-01', '2020-12-01') a
JOIN ward_boundary w USING (ward_id)
WHERE a.lst > 35 AND a.ndvi < 0.3
ORDER BY a.lst DESC;

-- 5b. Chỉ dùng ảnh thật (bỏ tháng nội suy): phường có TVDI > 0.4 cả giai đoạn
SELECT w.loai || ' ' || w.ten_xa AS phuong_xa, round(a.tvdi::numeric, 3) AS tvdi, a.n_tvdi AS so_thang
FROM fn_ward_period_avg('2017-01-01', '2026-10-01', true) a
JOIN ward_boundary w USING (ward_id)
WHERE a.tvdi > 0.4
ORDER BY a.tvdi DESC;

-- 5c. Xuất kết quả ngưỡng thành GeoJSON (mở trong QGIS)
SELECT json_build_object('type', 'FeatureCollection', 'features', json_agg(ST_AsGeoJSON(t.*)::json))
FROM (SELECT w.ten_xa, round(a.lst::numeric, 2) AS lst, w.geom_web AS geom
      FROM fn_ward_period_avg('2024-01-01', '2024-12-01') a JOIN ward_boundary w USING (ward_id)
      WHERE a.lst > 40) t;

-- 6. KỸ THUẬT LƯU TRỮ: PHÂN VÙNG + CHỈ MỤC --------------------------------------
-- 6a. Partition pruning: kế hoạch thực thi chỉ quét bảng con time_series_stats_y2020
EXPLAIN (ANALYZE, COSTS OFF)
SELECT avg(mean_val) FROM time_series_stats
WHERE index_code = 'LST' AND acq_month BETWEEN '2020-01-01' AND '2020-12-01';

-- 6b. Số dòng và dung lượng từng phân vùng
SELECT c.relname AS phan_vung, pg_get_expr(c.relpartbound, c.oid) AS khoang,
       pg_size_pretty(pg_total_relation_size(c.oid)) AS dung_luong
FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid
WHERE i.inhparent = 'time_series_stats'::regclass ORDER BY 1;

-- 6c. Chỉ mục GiST: so sánh kế hoạch có/không dùng chỉ mục
EXPLAIN ANALYZE SELECT ward_id FROM ward_boundary
WHERE ST_Contains(geom, ST_SetSRID(ST_Point(106.7009, 10.7769), 4326));
SET enable_indexscan = off; SET enable_bitmapscan = off;
EXPLAIN ANALYZE SELECT ward_id FROM ward_boundary
WHERE ST_Contains(geom, ST_SetSRID(ST_Point(106.7009, 10.7769), 4326));
RESET enable_indexscan; RESET enable_bitmapscan;

-- 7. ĐỘ TIN CẬY & HIỆU NĂNG ----------------------------------------------------------
SELECT index_code, method, selected AS dang_dung, tau, round(mae::numeric, 3) AS mae, round(rmse::numeric, 3) AS rmse,
       round(r::numeric, 3) AS r FROM gapfill_validation ORDER BY index_code, rmse;
SELECT scenario, method, avg_ms, pg_size_pretty(bytes_read) AS ram, notes, run_at
FROM benchmark_result ORDER BY run_at DESC, scenario, avg_ms DESC;
