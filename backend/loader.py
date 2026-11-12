"""
NẠP DỮ LIỆU VÀO PostgreSQL/PostGIS + XUẤT BẢN CHỤP TĨNH CHO WEB
  step_db : lược đồ, ranh giới vector, metadata ảnh COG, chuỗi thống kê theo phường (phân vùng theo năm)
  step_web: data/du_lieu_phuong.json + data/phuong_xa.geojson + data/raster/*.png (chế độ offline/GitHub Pages)
"""
import json
import os
import shutil
import time

import numpy as np
import psycopg2.extras
import rasterio

from . import config, db, raster, repo
from .store import ObjectStore


def _ward_features():
    with open(config.WARDS_GEOJSON, encoding='utf-8') as f:
        return json.load(f)['features']


def load_indices(conn):
    with conn.cursor() as cur:
        for k in config.INDICES:
            lo, hi = config.VALID_RANGE[k]
            cur.execute("""INSERT INTO spectral_index (index_code, unit, valid_min, valid_max, description)
                           VALUES (%s, %s, %s, %s, %s)
                           ON CONFLICT (index_code) DO UPDATE SET unit = EXCLUDED.unit, valid_min = EXCLUDED.valid_min,
                               valid_max = EXCLUDED.valid_max, description = EXCLUDED.description""",
                        (k, config.UNITS[k], lo, hi, config.DESCRIPTIONS[k]))
    conn.commit()


def load_wards(conn, features, log):
    with conn.cursor() as cur:
        for i, f in enumerate(features):
            p = f['properties']
            cur.execute("""
                INSERT INTO ward_boundary (ward_id, ma_xa, ten_xa, loai, dtich_km2, dan_so, matdo_km2, sap_nhap, tru_so, geom)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s,
                        ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326)), 3)))
                ON CONFLICT (ward_id) DO UPDATE SET ma_xa = EXCLUDED.ma_xa, ten_xa = EXCLUDED.ten_xa, loai = EXCLUDED.loai,
                    dtich_km2 = EXCLUDED.dtich_km2, dan_so = EXCLUDED.dan_so, matdo_km2 = EXCLUDED.matdo_km2,
                    sap_nhap = EXCLUDED.sap_nhap, tru_so = EXCLUDED.tru_so, geom = EXCLUDED.geom""",
                        (i, str(p.get('ma_xa')), p.get('ten_xa'), p.get('loai'), p.get('dtich_km2'), p.get('dan_so'),
                         p.get('matdo_km2'), p.get('sap_nhap'), p.get('tru_so'), json.dumps(f['geometry'])))
        cur.execute('DELETE FROM ward_boundary WHERE ward_id >= %s', (len(features),))
        cur.execute("""UPDATE ward_boundary SET
                         geom_web = ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SimplifyPreserveTopology(geom, 0.00015)), 3)),
                         centroid = ST_PointOnSurface(geom)""")
    conn.commit()
    log(f'Đã nạp {len(features)} ranh giới phường/xã (GiST index)')


def load_region(conn, log):
    if not config.PROVINCE_GEOJSON.exists():
        return
    with open(config.PROVINCE_GEOJSON, encoding='utf-8') as f:
        feats = json.load(f)['features']
    with conn.cursor() as cur:
        for ft in feats:
            p = ft['properties']
            cur.execute("""INSERT INTO region_boundary (region_code, name, area_km2, geom)
                           VALUES (%s, %s, %s, ST_Multi(ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(%s), 4326))))
                           ON CONFLICT (region_code) DO UPDATE SET name = EXCLUDED.name, area_km2 = EXCLUDED.area_km2,
                               geom = EXCLUDED.geom""",
                        (str(p.get('code', '79')), p.get('fullName') or p.get('name'), p.get('areaKm2'),
                         json.dumps(ft['geometry'])))
    conn.commit()
    log('Đã nạp ranh giới TP.HCM')


def load_validation(conn, store, log):
    key = 'reports/gapfill_validation.json'
    if not store.exists(key):
        return
    rep = json.loads(store.path(key).read_text(encoding='utf-8'))
    with conn.cursor() as cur:
        for idx, r in rep.items():
            for method, v in (r.get('validation') or {}).items():
                if not v:
                    continue
                tau = None
                if method == 'clim_anom':
                    tau = float('inf') if v.get('tau') is None else float(v['tau'])
                cur.execute("""INSERT INTO gapfill_validation (index_code, method, n_pixels, mae, rmse, bias, r, holdout_months, tau, selected, computed_at)
                               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                               ON CONFLICT (index_code, method) DO UPDATE SET n_pixels = EXCLUDED.n_pixels, mae = EXCLUDED.mae,
                                   rmse = EXCLUDED.rmse, bias = EXCLUDED.bias, r = EXCLUDED.r, tau = EXCLUDED.tau,
                                   selected = EXCLUDED.selected, holdout_months = EXCLUDED.holdout_months, computed_at = now()""",
                            (idx, method, v['n'], v['mae'], v['rmse'], v['bias'], v['r'], r.get('holdout_months'), tau,
                             method == r.get('chosen', 'clim_anom')))
    conn.commit()
    log('Đã nạp kết quả kiểm định chéo nội suy')


def prepare_db(log=print):
    db.ensure_database(log)
    conn = db.connect()
    db.apply_schema(conn)
    load_indices(conn)
    db.seed_users(conn, log)
    return conn


def step_db(start=config.START_MONTH, end=config.END_MONTH, force=False, log=print):
    t0 = time.time()
    conn = prepare_db(log)
    store = ObjectStore()
    features = _ward_features()
    load_wards(conn, features, log)
    load_region(conn, log)

    items = []
    for idx in config.INDICES:
        for ym in config.month_range(start, end):
            key = config.cog_key(idx, ym)
            if store.exists(key):
                items.append((idx, ym, key))
    if not items:
        raise SystemExit('Object Storage chưa có ảnh COG – hãy chạy: python -m backend.pipeline cog')
    log(f'Có {len(items)} ảnh COG trong Object Storage')

    # Lưới nhãn phường trên lưới ảnh 30 m (dùng chung cho mọi ảnh)
    with rasterio.open(store.path(items[0][2])) as s:
        crs, tr, shape, bounds = s.crs, s.transform, (s.height, s.width), s.bounds
    labels = raster.ward_label_grid(features, crs, tr, shape)
    n = len(features)
    ward_pixels = np.bincount(labels.ravel(), minlength=n + 1)[1:]
    grid = raster.WebGrid(crs, bounds, shape[1], shape[0])
    web_mask = grid.clip_mask()          # ảnh PNG cho web chỉ giữ phần trong TP.HCM
    with conn.cursor() as cur:
        psycopg2.extras.execute_batch(cur, 'UPDATE ward_boundary SET label_pixels = %s WHERE ward_id = %s',
                                      [(int(p), i) for i, p in enumerate(ward_pixels)])
    db.set_setting(conn, 'web_grid', grid.as_dict())
    db.set_setting(conn, 'raster_grid', {'crs_epsg': crs.to_epsg(), 'width': shape[1], 'height': shape[0],
                                          'transform': list(tr)[:6], 'pixel_size': abs(tr.a)})
    db.set_setting(conn, 'object_store', {'bucket': config.BUCKET, 'root': str(config.OBJECT_STORE_DIR)})
    db.set_setting(conn, 'time_range', {'start': start, 'end': end})
    conn.commit()

    with conn.cursor() as cur:
        cur.execute("SELECT index_code, to_char(acq_month, 'YYYY-MM'), checksum FROM raster_metadata")
        existing = {(r[0], r[1]): r[2] for r in cur.fetchall()}

    done = skipped = 0
    for idx, ym, key in items:
        p = store.path(key)
        st = p.stat()
        checksum = f'{st.st_size}|{int(st.st_mtime)}'
        png_key = config.web_png_key(idx, ym)
        if not force and existing.get((idx, ym)) == checksum and store.exists(png_key):
            skipped += 1
            continue
        info = raster.cog_info(p)
        with rasterio.open(p) as s:
            arr = raster.read_float(s)
        cnt, mean, std, cov, city = raster.zonal_stats(arr, labels, n, ward_pixels)
        store.put_bytes(png_key, raster.web_png_bytes(p, grid, idx, web_mask))
        tags = info['tags']
        source = tags.get('SOURCE', 'observed')
        b = info['bbox']
        with conn.cursor() as cur:
            cur.execute("""
                INSERT INTO raster_metadata (index_code, acq_month, source, bucket, object_key, file_format, file_size,
                    crs_epsg, width, height, pixel_size, block_size, compression, overviews, nodata, footprint,
                    valid_ratio, stat_min, stat_max, stat_mean, stat_p05, stat_p95, web_png_key, method, source_file,
                    checksum, ingested_at)
                VALUES (%s, %s, %s, %s, %s, 'COG', %s, %s, %s, %s, %s, %s, %s, %s, %s,
                        ST_MakeEnvelope(%s, %s, %s, %s, 4326), %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, now())
                ON CONFLICT (index_code, acq_month) DO UPDATE SET source = EXCLUDED.source, bucket = EXCLUDED.bucket,
                    object_key = EXCLUDED.object_key, file_size = EXCLUDED.file_size, crs_epsg = EXCLUDED.crs_epsg,
                    width = EXCLUDED.width, height = EXCLUDED.height, pixel_size = EXCLUDED.pixel_size,
                    block_size = EXCLUDED.block_size, compression = EXCLUDED.compression, overviews = EXCLUDED.overviews,
                    nodata = EXCLUDED.nodata, footprint = EXCLUDED.footprint, valid_ratio = EXCLUDED.valid_ratio,
                    stat_min = EXCLUDED.stat_min, stat_max = EXCLUDED.stat_max, stat_mean = EXCLUDED.stat_mean,
                    stat_p05 = EXCLUDED.stat_p05, stat_p95 = EXCLUDED.stat_p95, web_png_key = EXCLUDED.web_png_key,
                    method = EXCLUDED.method, source_file = EXCLUDED.source_file, checksum = EXCLUDED.checksum,
                    ingested_at = now()""",
                        (idx, repo.month_start(ym), source, config.BUCKET, key, info['file_size'], info['crs_epsg'],
                         info['width'], info['height'], info['pixel_size'], info['block_size'], info['compression'],
                         info['overviews'], info['nodata'], b[0], b[1], b[2], b[3], city['cov'], city['min'],
                         city['max'], city['mean'], city['p05'], city['p95'], png_key, tags.get('METHOD'),
                         tags.get('SOURCE_FILE'), checksum))
            cur.execute('DELETE FROM time_series_stats WHERE index_code = %s AND acq_month = %s', (idx, repo.month_start(ym)))
            rows = []
            for i in range(n):
                ok = cov[i] >= config.MIN_COVERAGE and np.isfinite(mean[i])
                rows.append((idx, i, repo.month_start(ym), float(mean[i]) if ok else None, float(std[i]) if ok else None,
                             int(cnt[i]), float(cov[i]), source))
            psycopg2.extras.execute_values(cur, """INSERT INTO time_series_stats
                (index_code, ward_id, acq_month, mean_val, std_val, pixel_count, coverage, source) VALUES %s""", rows)
        conn.commit()
        done += 1
        if done % 10 == 0 or done == 1:
            log(f'  đã nạp {done} ảnh … ({idx} {ym}, {source})')

    # xoá metadata của ảnh không còn trong Object Storage / ngoài khoảng thời gian
    keep = {(idx, ym) for idx, ym, _ in items}
    stale = [k for k in existing if k not in keep]
    with conn.cursor() as cur:
        for idx, ym in stale:
            cur.execute('DELETE FROM time_series_stats WHERE index_code = %s AND acq_month = %s', (idx, repo.month_start(ym)))
            cur.execute('DELETE FROM raster_metadata WHERE index_code = %s AND acq_month = %s', (idx, repo.month_start(ym)))
    conn.commit()
    # tỉ lệ diện tích có ảnh thật của các tháng mây che một phần (phần còn lại lấp bằng nội suy) -> hiện trên web
    frac = {}
    for idx, ym, key in items:
        try:
            with rasterio.open(store.path(key)) as s:
                t = s.tags()
            # ưu tiên độ phủ không mây trong ranh giới TP.HCM (GEE tính); OBSERVED_FRACTION tính trên cả khung ảnh
            v = (t.get('CLEAR_COVER_HCMC') or t.get('OBSERVED_FRACTION')) if t.get('RAW_KEY') else None
            if v is not None:
                frac.setdefault(idx, {})[ym] = round(float(v), 3)
        except Exception:
            pass
    db.set_setting(conn, 'observed_fraction', frac)
    conn.commit()
    load_validation(conn, store, log)
    conn.autocommit = True
    with conn.cursor() as cur:
        cur.execute('ANALYZE ward_boundary; ANALYZE raster_metadata; ANALYZE time_series_stats;')
    conn.close()
    log(f'Xong bước CSDL: nạp {done} ảnh, bỏ qua {skipped} ảnh không đổi, xoá {len(stale)} ảnh cũ ({time.time() - t0:.0f} s)')


def clip_web_pngs(log=print):
    """Cắt lại theo ranh giới TP.HCM mọi ảnh PNG web đã có trong Object Storage
    (không cần đọc lại ảnh COG, chỉ vài giây). Ảnh đã cắt sẵn được giữ nguyên."""
    t0 = time.time()
    store = ObjectStore()
    cogs = [k for k in store.list('cog/') if k.endswith('.tif')]
    if not cogs:
        raise SystemExit('Object Storage chưa có ảnh COG – hãy chạy: python -m backend.pipeline cog')
    with rasterio.open(store.path(cogs[0])) as s:
        grid = raster.WebGrid(s.crs, s.bounds, s.width, s.height)
    mask = grid.clip_mask()
    changed = same = 0
    for key in sorted(k for k in store.list('web/') if k.endswith('.png')):
        out = raster.clip_png_bytes(store.path(key).read_bytes(), mask)
        if out is None:
            same += 1
            continue
        store.put_bytes(key, out)
        changed += 1
    conn = db.connect()
    db.set_setting(conn, 'web_png_rev', time.strftime('%Y%m%d%H%M%S'))   # đổi khoá đệm ảnh trên trình duyệt
    conn.commit()
    conn.close()
    log(f'Đã cắt theo ranh giới TP.HCM {changed} ảnh PNG, {same} ảnh vốn đã cắt sẵn ({time.time() - t0:.0f} s)')
    return changed


def step_web(log=print):
    """Xuất bản chụp tĩnh từ CSDL ra thư mục data/ (web chạy được cả khi không có máy chủ API)."""
    conn = db.connect()
    store = ObjectStore()
    out = config.WEB_DATA_DIR
    rel = lambda idx, ym: f'data/raster/{idx}/{idx}_{ym.replace("-", "_")}.png'
    bundle = repo.build_bundle(conn, rel)
    wards = repo.wards_geojson(conn)
    conn.close()
    out.mkdir(parents=True, exist_ok=True)
    wanted = set()
    for idx in config.INDICES:
        d = out / 'raster' / idx
        d.mkdir(parents=True, exist_ok=True)
        for ym in bundle['indices'][idx]['months']:
            dst = config.ROOT / rel(idx, ym)
            wanted.add(dst.resolve())
            src = store.path(config.web_png_key(idx, ym))
            if not dst.exists() or dst.stat().st_size != src.stat().st_size or dst.stat().st_mtime < src.stat().st_mtime:
                shutil.copyfile(src, dst)
    removed = 0
    for p in (out / 'raster').rglob('*.png'):
        if p.resolve() not in wanted:
            p.unlink()
            removed += 1
    (out / 'du_lieu_phuong.json').write_text(repo.to_json(bundle), encoding='utf-8')
    (out / 'phuong_xa.geojson').write_text(repo.to_json(wards), encoding='utf-8')
    n_png = len(wanted)
    log(f'Đã xuất bản chụp tĩnh: data/du_lieu_phuong.json ({os.path.getsize(out / "du_lieu_phuong.json") / 1e6:.2f} MB), '
        f'phuong_xa.geojson, {n_png} ảnh PNG (xoá {removed} ảnh cũ)')
