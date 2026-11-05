-- =====================================================================
--  GEO BIG DATA – LƯỢC ĐỒ CSDL  (PostgreSQL 16 + PostGIS 3.6)
--  Kiến trúc lưu trữ lai:
--    * Object Storage     : ảnh COG (không lưu pixel trong CSDL)
--    * PostgreSQL/PostGIS : metadata ảnh + ranh giới vector + chuỗi thống kê theo thời gian
--  Script chạy lại nhiều lần được (idempotent).
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS postgis;

-- ---------------------------------------------------------------------
-- 1. DANH MỤC CHỈ SỐ VIỄN THÁM
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS spectral_index (
    index_code   varchar(8) PRIMARY KEY,           -- LST | NDVI | TVDI
    unit         text,
    valid_min    double precision,
    valid_max    double precision,
    description  text
);

-- ---------------------------------------------------------------------
-- 2. RANH GIỚI HÀNH CHÍNH (VECTOR) + CHỈ MỤC KHÔNG GIAN GiST (R-Tree)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS ward_boundary (
    ward_id       smallint PRIMARY KEY,            -- thứ tự 0..N-1, khớp nhãn trên lưới raster
    ma_xa         varchar(10) NOT NULL UNIQUE,
    ten_xa        text NOT NULL,
    loai          text,                            -- Phường / Xã / Đặc khu
    dtich_km2     double precision,
    dan_so        integer,
    matdo_km2     double precision,
    sap_nhap      text,
    tru_so        text,
    geom          geometry(MultiPolygon, 4326) NOT NULL,   -- ranh giới đầy đủ
    geom_web      geometry(MultiPolygon, 4326),            -- đơn giản hoá (~15 m) cho WebGIS
    centroid      geometry(Point, 4326),
    label_pixels  integer                                  -- số pixel 30 m thuộc phường trên lưới ảnh
);
CREATE INDEX IF NOT EXISTS ward_boundary_geom_gix ON ward_boundary USING gist (geom);
CREATE INDEX IF NOT EXISTS ward_boundary_ten_idx ON ward_boundary (ten_xa);

CREATE TABLE IF NOT EXISTS region_boundary (
    region_code   varchar(10) PRIMARY KEY,
    name          text NOT NULL,
    area_km2      double precision,
    geom          geometry(MultiPolygon, 4326) NOT NULL
);
CREATE INDEX IF NOT EXISTS region_boundary_geom_gix ON region_boundary USING gist (geom);

-- ---------------------------------------------------------------------
-- 3. SIÊU DỮ LIỆU ẢNH (RASTER CATALOG) – trỏ tới đối tượng COG trong Object Storage
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS raster_metadata (
    raster_id     bigserial PRIMARY KEY,
    index_code    varchar(8) NOT NULL REFERENCES spectral_index (index_code),
    acq_month     date NOT NULL,                   -- ngày đầu tháng thu nhận
    source        varchar(12) NOT NULL CHECK (source IN ('observed', 'gap_filled')),
    bucket        text NOT NULL,
    object_key    text NOT NULL,                   -- vd. cog/LST/2017/LST_2017_04.tif
    file_format   text NOT NULL DEFAULT 'COG',
    file_size     bigint,
    crs_epsg      integer,
    width         integer,
    height        integer,
    pixel_size    double precision,
    block_size    integer,
    compression   text,
    overviews     integer[],                        -- kim tự tháp: hệ số thu nhỏ 2,4,8,16,…
    nodata        double precision,
    footprint     geometry(Polygon, 4326),          -- hộp bao (bounding box) của ảnh
    valid_ratio   double precision,                 -- tỉ lệ pixel hợp lệ trong ranh giới TP
    stat_min      double precision,
    stat_max      double precision,
    stat_mean     double precision,
    stat_p05      double precision,
    stat_p95      double precision,
    web_png_key   text,                             -- ảnh PNG 8-bit ~120 m cho WebGIS
    method        text,                             -- phương pháp nội suy (khi source = gap_filled)
    source_file   text,
    checksum      text,                             -- kích thước|thời điểm sửa của file COG
    ingested_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (index_code, acq_month)
);
CREATE INDEX IF NOT EXISTS raster_metadata_footprint_gix ON raster_metadata USING gist (footprint);
CREATE INDEX IF NOT EXISTS raster_metadata_month_idx ON raster_metadata (acq_month, index_code);

-- ---------------------------------------------------------------------
-- 4. CHUỖI THỐNG KÊ THEO THỜI GIAN (time-series)  –  PHÂN VÙNG THEO NĂM
--    (TimescaleDB không có sẵn trên Windows -> dùng Declarative Partitioning gốc của PostgreSQL;
--     truy vấn theo khoảng thời gian chỉ quét các phân vùng liên quan = partition pruning)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS time_series_stats (
    index_code    varchar(8) NOT NULL REFERENCES spectral_index (index_code),
    ward_id       smallint NOT NULL REFERENCES ward_boundary (ward_id) ON DELETE CASCADE,
    acq_month     date NOT NULL,
    mean_val      real,                             -- NULL: mây che > 90% phường trong tháng
    std_val       real,
    pixel_count   integer NOT NULL DEFAULT 0,
    coverage      real NOT NULL DEFAULT 0,          -- tỉ lệ pixel hợp lệ của phường
    source        varchar(12) NOT NULL,
    PRIMARY KEY (index_code, ward_id, acq_month)
) PARTITION BY RANGE (acq_month);

CREATE OR REPLACE FUNCTION ensure_ts_partition(p_year integer) RETURNS void
LANGUAGE plpgsql AS $$
DECLARE
    part text := format('time_series_stats_y%s', p_year);
BEGIN
    IF to_regclass(part) IS NULL THEN
        EXECUTE format('CREATE TABLE %I PARTITION OF time_series_stats FOR VALUES FROM (%L) TO (%L)',
                       part, make_date(p_year, 1, 1), make_date(p_year + 1, 1, 1));
    END IF;
END $$;

DO $$
BEGIN
    FOR y IN 2017..2027 LOOP
        PERFORM ensure_ts_partition(y);
    END LOOP;
    IF to_regclass('time_series_stats_default') IS NULL THEN
        CREATE TABLE time_series_stats_default PARTITION OF time_series_stats DEFAULT;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS time_series_stats_month_idx ON time_series_stats (acq_month, index_code);
CREATE INDEX IF NOT EXISTS time_series_stats_ward_idx ON time_series_stats (ward_id, index_code);

-- ---------------------------------------------------------------------
-- 5. NGƯỜI DÙNG, PHIÊN ĐĂNG NHẬP, NHẬT KÝ
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_user (
    user_id        serial PRIMARY KEY,
    username       varchar(30) NOT NULL UNIQUE,
    full_name      text NOT NULL,
    password_hash  text NOT NULL,                   -- PBKDF2-SHA256 + salt, không lưu mật khẩu gốc
    role           varchar(10) NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    last_login     timestamptz
);

CREATE TABLE IF NOT EXISTS user_session (
    token_hash     char(64) PRIMARY KEY,            -- SHA-256 của token (token gốc chỉ nằm ở trình duyệt)
    user_id        integer NOT NULL REFERENCES app_user (user_id) ON DELETE CASCADE,
    created_at     timestamptz NOT NULL DEFAULT now(),
    expires_at     timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS user_session_user_idx ON user_session (user_id);

CREATE TABLE IF NOT EXISTS activity_log (
    log_id         bigserial PRIMARY KEY,
    user_id        integer REFERENCES app_user (user_id) ON DELETE SET NULL,
    username       text,
    action         text NOT NULL,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS activity_log_time_idx ON activity_log (created_at DESC);

-- ---------------------------------------------------------------------
-- 6. CẤU HÌNH HỆ THỐNG, KIỂM ĐỊNH NỘI SUY, KẾT QUẢ ĐO HIỆU NĂNG
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS system_setting (
    key            text PRIMARY KEY,
    value          jsonb NOT NULL,
    updated_at     timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gapfill_validation (
    index_code     varchar(8) NOT NULL REFERENCES spectral_index (index_code),
    method         text NOT NULL,                   -- clim_anom | linear | clim
    n_pixels       bigint,
    mae            double precision,
    rmse           double precision,
    bias           double precision,
    r              double precision,
    holdout_months text[],
    computed_at    timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (index_code, method)
);
ALTER TABLE gapfill_validation ADD COLUMN IF NOT EXISTS tau double precision;   -- hằng số suy giảm tốt nhất (tháng)
ALTER TABLE gapfill_validation ADD COLUMN IF NOT EXISTS selected boolean NOT NULL DEFAULT false;  -- phương pháp được chọn để nội suy

CREATE TABLE IF NOT EXISTS benchmark_result (
    run_id         bigserial PRIMARY KEY,
    run_at         timestamptz NOT NULL DEFAULT now(),
    scenario       text NOT NULL,
    method         text NOT NULL,
    n_runs         integer,
    avg_ms         double precision,
    min_ms         double precision,
    max_ms         double precision,
    bytes_read     bigint,
    notes          text
);

-- ---------------------------------------------------------------------
-- 7. VIEW + HÀM PHỤC VỤ TRUY VẤN
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW v_ward_month AS
SELECT s.index_code, s.acq_month, s.ward_id, w.ma_xa, w.loai, w.ten_xa,
       s.mean_val, s.std_val, s.coverage, s.pixel_count, s.source
FROM time_series_stats s
JOIN ward_boundary w USING (ward_id);

CREATE OR REPLACE VIEW v_catalog_summary AS
SELECT index_code,
       count(*)                                        AS so_anh,
       count(*) FILTER (WHERE source = 'observed')     AS anh_that,
       count(*) FILTER (WHERE source = 'gap_filled')   AS anh_noi_suy,
       min(acq_month)                                  AS tu_thang,
       max(acq_month)                                  AS den_thang,
       round(sum(file_size) / 1048576.0, 1)            AS dung_luong_mb
FROM raster_metadata
GROUP BY index_code
ORDER BY index_code;

-- Trung bình giai đoạn theo phường cho cả 3 chỉ số (mỗi tháng trọng số như nhau)
CREATE OR REPLACE FUNCTION fn_ward_period_avg(p_from date, p_to date, p_observed_only boolean DEFAULT false)
RETURNS TABLE (ward_id smallint, lst double precision, ndvi double precision, tvdi double precision,
               n_lst integer, n_ndvi integer, n_tvdi integer)
LANGUAGE sql STABLE AS $$
    SELECT s.ward_id,
           avg(s.mean_val) FILTER (WHERE s.index_code = 'LST'),
           avg(s.mean_val) FILTER (WHERE s.index_code = 'NDVI'),
           avg(s.mean_val) FILTER (WHERE s.index_code = 'TVDI'),
           (count(s.mean_val) FILTER (WHERE s.index_code = 'LST'))::int,
           (count(s.mean_val) FILTER (WHERE s.index_code = 'NDVI'))::int,
           (count(s.mean_val) FILTER (WHERE s.index_code = 'TVDI'))::int
    FROM time_series_stats s
    WHERE s.acq_month BETWEEN p_from AND p_to
      AND s.mean_val IS NOT NULL
      AND (NOT p_observed_only OR s.source = 'observed')
    GROUP BY s.ward_id
$$;
