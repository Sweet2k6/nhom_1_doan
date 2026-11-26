"""
ĐO HIỆU NĂNG (BENCHMARK) – so sánh kiến trúc đề xuất với cách đọc file truyền thống
==================================================================================
Chạy:  python -m backend.benchmark          (kết quả lưu bảng benchmark_result + in bảng Markdown)

Kịch bản (dùng các tháng ẢNH THẬT có cả file GeoTIFF gốc lẫn COG để so sánh công bằng):
  S1  Chuỗi LST tại 1 điểm (Phường Sài Gòn)      : đọc toàn bộ GeoTIFF gốc  vs  PostGIS + đọc 1 khối COG
  S2  Chuỗi LST trung bình của 1 phường          : đọc toàn bộ + mặt nạ     vs  đọc cửa sổ COG  vs  bảng time_series_stats
  S3  Lọc phường LST > 35 °C và NDVI < 0.3 (2020): tính lại từ ảnh gốc      vs  SQL trên bảng phân vùng theo năm
  S4  Tìm phường chứa một toạ độ                 : quét tuần tự             vs  chỉ mục không gian GiST
"""
import json
import sys
import time

import numpy as np
import rasterio
from rasterio.warp import transform as warp_transform
from rasterio.warp import transform_geom

from . import config, db, raster, repo
from .pipeline import raw_key
from .store import ObjectStore

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

POINT = (106.7009, 10.7769)          # trung tâm Phường Sài Gòn (Quận 1 cũ)


def _timeit(fn, n):
    out, times = None, []
    for _ in range(n):
        t = time.perf_counter()
        out = fn()
        times.append((time.perf_counter() - t) * 1000)
    return out, times


def run(log=print, n_fast=5, n_slow=1):
    conn = db.connect()
    store = ObjectStore()
    raws = raster.find_raw_rasters(config.RAW_TIFF_DIR)
    if not raws.get('LST'):
        raise RuntimeError(f'Không tìm thấy ảnh gốc trong {config.RAW_TIFF_DIR} để so sánh')
    lst_items = [it for it in repo.catalog(conn, 'LST', source='observed') if it['month'] in raws['LST']]
    months = [it['month'] for it in lst_items]
    epsg = lst_items[0]['crs_epsg']
    W, H = lst_items[0]['width'], lst_items[0]['height']
    xs, ys = warp_transform('EPSG:4326', f'EPSG:{epsg}', [POINT[0]], [POINT[1]])
    x, y = xs[0], ys[0]
    ward = repo.ward_at_point(conn, *POINT)
    results = []

    def add(scenario, method, times, pixels, notes=''):
        r = {'scenario': scenario, 'method': method, 'n_runs': len(times), 'avg_ms': round(float(np.mean(times)), 1),
             'min_ms': round(float(np.min(times)), 1), 'max_ms': round(float(np.max(times)), 1),
             'bytes_read': int(pixels * 4), 'notes': notes}
        results.append(r)
        log(f'  {scenario} | {method}: {r["avg_ms"]:.1f} ms (RAM giải nén ≈ {r["bytes_read"] / 1048576:.1f} MB)')

    # ---------------- S1: chuỗi giá trị tại 1 điểm ----------------
    s1 = f'S1 Chuỗi LST tại 1 điểm ({len(months)} tháng)'
    log(s1)

    def trad_point():
        vals = []
        for m in months:
            with rasterio.open(raws['LST'][m]) as s:
                a = s.read(1)                      # tải TOÀN BỘ ảnh vào RAM
                r, c = s.index(x, y)
                v = float(a[r, c])
                vals.append(None if v == s.nodata else v)
        return vals

    def observed_cog(it):
        # tháng mây che một phần: ảnh chính đã lấp pixel mây bằng nội suy, bản gốc (đúng pixel ảnh thật) nằm ở cog_raw/
        # -> so với GeoTIFF gốc phải đọc bản cog_raw để hai cách cùng dữ liệu
        rk = raw_key('LST', it['month'])
        return store.path(rk) if store.path(rk).exists() else store.path(it['object_key'])

    def cog_point():
        its = repo.catalog(conn, 'LST', point=POINT, source='observed')
        its = [it for it in its if it['month'] in raws['LST']]
        return [raster.read_point(observed_cog(it), x, y) for it in its]

    v1, t1 = _timeit(trad_point, n_slow)
    v2, t2 = _timeit(cog_point, n_fast)
    same = all((a is None and b is None) or (a is not None and b is not None and abs(a - b) < 1e-4) for a, b in zip(v1, v2))
    add(s1, 'Đọc toàn bộ GeoTIFF gốc', t1, len(months) * W * H)
    add(s1, 'PostGIS + đọc 1 khối COG', t2, len(months) * 256 * 256, 'kết quả trùng khớp' if same else 'KHÁC NHAU!')

    # ---------------- S2: chuỗi trung bình 1 phường ----------------
    geom4326, name = ward_geom(conn, ward['ward_id'])
    g = transform_geom('EPSG:4326', f'EPSG:{epsg}', geom4326)
    pts = np.array([p for poly in (g['coordinates'] if g['type'] == 'MultiPolygon' else [g['coordinates']]) for ring in poly for p in ring])
    bounds = (pts[:, 0].min(), pts[:, 1].min(), pts[:, 0].max(), pts[:, 1].max())
    s2 = f'S2 Chuỗi LST TB {name} ({len(months)} tháng)'
    log(s2)

    def trad_region():
        from rasterio.features import rasterize
        out = []
        mask = None
        for m in months:
            with rasterio.open(raws['LST'][m]) as s:
                a = raster.read_float(s)
                if mask is None:
                    mask = rasterize([(g, 1)], out_shape=a.shape, transform=s.transform, fill=0, dtype='uint8') == 1
                v = a[mask & np.isfinite(a)]
                out.append(float(v.mean()) if v.size else None)
        return out

    win_px = [0]

    def cog_region():
        out = []
        for it in lst_items:
            r = raster.read_region(store.path(it['object_key']), g, bounds)
            win_px[0] = r['window'][0] * r['window'][1]
            out.append(r['mean'])
        return out

    def db_region():
        return repo.time_series(conn, 'LST', months[0], months[-1], ward['ward_id'], 'month', True)

    _, t1 = _timeit(trad_region, n_slow)
    _, t2 = _timeit(cog_region, n_fast)
    _, t3 = _timeit(db_region, n_fast)
    add(s2, 'Đọc toàn bộ GeoTIFF + mặt nạ', t1, len(months) * W * H)
    add(s2, 'Đọc cửa sổ COG + mặt nạ', t2, len(months) * win_px[0])
    add(s2, 'Bảng time_series_stats (SQL)', t3, 0, 'thống kê tính sẵn khi nạp dữ liệu')

    # ---------------- S3: lọc theo ngưỡng ----------------
    s3 = 'S3 Lọc phường LST>35 & NDVI<0.3 năm 2020'
    log(s3)
    feats = json.load(open(config.WARDS_GEOJSON, encoding='utf-8'))['features']

    def trad_threshold():
        acc = {}
        labels = n = wp = None
        for k in ('LST', 'NDVI'):
            ms_ = [m for m in raws.get(k, {}) if m.startswith('2020')]
            sums = None
            for m in ms_:
                with rasterio.open(raws[k][m]) as s:
                    a = raster.read_float(s)
                    if labels is None:
                        labels = raster.ward_label_grid(feats, s.crs, s.transform, a.shape)
                        n = len(feats)
                        wp = np.bincount(labels.ravel(), minlength=n + 1)[1:]
                    _, mean, _, cov, _ = raster.zonal_stats(a, labels, n, wp)
                    mean = np.where(cov >= config.MIN_COVERAGE, mean, np.nan)
                    sums = mean[None] if sums is None else np.vstack([sums, mean[None]])
            with np.errstate(all='ignore'):
                acc[k] = np.nanmean(sums, axis=0)
        return int(np.sum((acc['LST'] > 35) & (acc['NDVI'] < 0.3)))

    def db_threshold():
        rows, _ = repo.threshold(conn, '2020-01', '2020-12', {'LST': ('gt', 35), 'NDVI': ('lt', 0.3)}, True)
        return len(rows)

    n_files = sum(1 for k in ('LST', 'NDVI') for m in raws.get(k, {}) if m.startswith('2020'))
    c1, t1 = _timeit(trad_threshold, n_slow)
    c2, t2 = _timeit(db_threshold, n_fast)
    add(s3, f'Tính lại từ {n_files} ảnh gốc', t1, n_files * W * H, f'{c1} phường thoả')
    add(s3, 'SQL bảng phân vùng (partition pruning)', t2, 0, f'{c2} phường thoả' +
        ('' if c1 == c2 else ' (bảng thống kê tính trên ảnh đã lấp pixel mây, ảnh gốc còn mây)'))

    # ---------------- S4: điểm thuộc phường nào ----------------
    s4 = 'S4 Tìm phường chứa 1 toạ độ (ST_Contains)'
    log(s4)
    q = 'SELECT ward_id FROM ward_boundary WHERE ST_Contains(geom, ST_SetSRID(ST_Point(%s, %s), 4326))'

    def seq():
        with conn.cursor() as cur:
            cur.execute('SET enable_indexscan = off; SET enable_bitmapscan = off')
            cur.execute(q, POINT)
            r = cur.fetchall()
            cur.execute('RESET enable_indexscan; RESET enable_bitmapscan')
            return r

    def gist():
        with conn.cursor() as cur:
            cur.execute(q, POINT)
            return cur.fetchall()

    _, t1 = _timeit(seq, n_fast * 4)
    _, t2 = _timeit(gist, n_fast * 4)
    add(s4, 'Quét tuần tự 168 đa giác', t1, 0)
    add(s4, 'Chỉ mục không gian GiST (R-Tree)', t2, 0)

    with conn.cursor() as cur:
        for r in results:
            cur.execute("""INSERT INTO benchmark_result (scenario, method, n_runs, avg_ms, min_ms, max_ms, bytes_read, notes)
                           VALUES (%(scenario)s, %(method)s, %(n_runs)s, %(avg_ms)s, %(min_ms)s, %(max_ms)s, %(bytes_read)s, %(notes)s)""", r)
    conn.commit()
    conn.close()
    store.put_bytes('reports/benchmark.json', json.dumps(results, ensure_ascii=False, indent=1).encode('utf-8'))
    log('Đã lưu kết quả vào bảng benchmark_result')
    return results


def ward_geom(conn, ward_id):
    with conn.cursor() as cur:
        cur.execute("SELECT ST_AsGeoJSON(geom)::json, loai || ' ' || ten_xa FROM ward_boundary WHERE ward_id = %s", (ward_id,))
        return cur.fetchone()


def markdown(results):
    lines = ['| Kịch bản | Phương pháp | TB (ms) | Min | Max | RAM giải nén | Ghi chú |', '|---|---|---:|---:|---:|---:|---|']
    for r in results:
        lines.append(f"| {r['scenario']} | {r['method']} | {r['avg_ms']:.1f} | {r['min_ms']:.1f} | {r['max_ms']:.1f} | "
                     f"{r['bytes_read'] / 1048576:.1f} MB | {r['notes']} |")
    return '\n'.join(lines)


if __name__ == '__main__':
    res = run()
    print()
    print(markdown(res))
