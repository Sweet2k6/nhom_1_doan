"""
TRUY VẤN CSDL DÙNG CHUNG (API + pipeline)
Mọi tham số người dùng đều đi qua tham số hoá (%s) hoặc danh sách trắng -> không SQL injection.
"""
import json

from . import config, db

IDX = config.INDICES
DECIMALS = {'LST': 2, 'NDVI': 4, 'TVDI': 4}
COL = {'LST': 'lst', 'NDVI': 'ndvi', 'TVDI': 'tvdi'}
OPS = {'gt': '>', 'lt': '<', 'gte': '>=', 'lte': '<='}


def month_start(ym):
    return f'{ym}-01'


def _plain(v):
    """Chuyển kiểu của psycopg2 (date, Decimal) sang kiểu JSON được."""
    if hasattr(v, 'isoformat'):
        return v.isoformat()
    if v.__class__.__name__ == 'Decimal':
        return float(v)
    return v


def _rows(cur):
    cols = [c.name for c in cur.description]
    return [{k: _plain(v) for k, v in zip(cols, r)} for r in cur.fetchall()]


# ---------------------------------------------------------------------
# VECTOR
# ---------------------------------------------------------------------
def wards_geojson(conn):
    with conn.cursor() as cur:
        cur.execute("""SELECT ward_id, ma_xa, ten_xa, loai, dtich_km2, dan_so, matdo_km2, sap_nhap, tru_so,
                              ST_AsGeoJSON(geom_web, 5)::json
                       FROM ward_boundary ORDER BY ward_id""")
        feats = []
        for r in cur.fetchall():
            feats.append({'type': 'Feature', 'id': r[0], 'geometry': r[9], 'properties': {
                'idx': r[0], 'ma_xa': r[1], 'ten_xa': r[2], 'loai': r[3], 'dtich_km2': r[4], 'dan_so': r[5],
                'matdo_km2': r[6], 'sap_nhap': r[7], 'tru_so': r[8]}})
    return {'type': 'FeatureCollection', 'features': feats}


def province_geojson(conn):
    with conn.cursor() as cur:
        cur.execute("""SELECT region_code, name, area_km2, ST_AsGeoJSON(ST_SimplifyPreserveTopology(geom, 0.0002), 5)::json
                       FROM region_boundary""")
        return {'type': 'FeatureCollection', 'features': [
            {'type': 'Feature', 'geometry': r[3], 'properties': {'code': r[0], 'name': r[1], 'areaKm2': r[2]}}
            for r in cur.fetchall()]}


def ward_at_point(conn, lon, lat):
    """Phường chứa điểm (dùng chỉ mục GiST trên ward_boundary.geom)."""
    with conn.cursor() as cur:
        cur.execute("""SELECT ward_id, loai || ' ' || ten_xa FROM ward_boundary
                       WHERE ST_Contains(geom, ST_SetSRID(ST_Point(%s, %s), 4326)) LIMIT 1""", (lon, lat))
        r = cur.fetchone()
        return {'ward_id': r[0], 'name': r[1]} if r else None


def ward_geom(conn, ward_id, epsg):
    with conn.cursor() as cur:
        cur.execute("""SELECT ST_AsGeoJSON(ST_Transform(geom, %s))::json, loai || ' ' || ten_xa
                       FROM ward_boundary WHERE ward_id = %s""", (epsg, ward_id))
        r = cur.fetchone()
        return (r[0], r[1]) if r else (None, None)


# ---------------------------------------------------------------------
# GÓI DỮ LIỆU CHO WEBGIS (cùng định dạng data/du_lieu_phuong.json)
# ---------------------------------------------------------------------
def build_bundle(conn, png_url):
    with conn.cursor() as cur:
        cur.execute('SELECT ward_id, ma_xa, ten_xa, loai, coalesce(label_pixels, 0) FROM ward_boundary ORDER BY ward_id')
        wards = [{'ma_xa': r[1], 'ten_xa': r[2], 'loai': r[3], 'pixels': r[4]} for r in cur.fetchall()]
        n = len(wards)
        indices = {k: {'months': [], 'unit': config.UNITS[k], 'encode': list(config.ENCODE_RANGE[k]), 'files': {},
                       'sources': {}} for k in IDX}
        series = {k: {} for k in IDX}
        cur.execute("""SELECT index_code, to_char(acq_month, 'YYYY-MM'), source, stat_mean, stat_p05, stat_p95, valid_ratio
                       FROM raster_metadata ORDER BY index_code, acq_month""")
        for idx, ym, src, mean, p05, p95, vr in cur.fetchall():
            d = DECIMALS[idx]
            indices[idx]['months'].append(ym)
            indices[idx]['files'][ym] = png_url(idx, ym)
            indices[idx]['sources'][ym] = src
            series[idx][ym] = {'mean': [None] * n, 'city': {
                'mean': None if mean is None else round(mean, d), 'p05': None if p05 is None else round(p05, d),
                'p95': None if p95 is None else round(p95, d), 'cov': None if vr is None else round(vr, 3)}}
        cur.execute("""SELECT index_code, to_char(acq_month, 'YYYY-MM'), ward_id, mean_val
                       FROM time_series_stats WHERE mean_val IS NOT NULL""")
        for idx, ym, wid, v in cur.fetchall():
            s = series[idx].get(ym)
            if s is not None and wid < n:
                s['mean'][wid] = round(float(v), DECIMALS[idx])
        cur.execute("SELECT to_char(max(ingested_at) AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD\"T\"HH24:MI:SS') FROM raster_metadata")
        generated = cur.fetchone()[0]
    return {
        'generated': generated,
        'source': f'PostgreSQL/PostGIS "{config.DB["dbname"]}" + Object Storage "{config.BUCKET}" (COG)',
        'range': {'start': config.START_MONTH, 'end': config.END_MONTH},
        'wards': wards,
        'indices': indices,
        'overlay': db.get_setting(conn, 'web_grid'),
        'png_rev': db.get_setting(conn, 'web_png_rev'),          # đổi khi ảnh PNG được làm lại (cắt ranh giới…)
        'observed_fraction': db.get_setting(conn, 'observed_fraction') or {},
        'validation': validation(conn),
        'series': series,
    }


def validation(conn):
    out = {}
    with conn.cursor() as cur:
        cur.execute('SELECT index_code, method, n_pixels, mae, rmse, bias, r, holdout_months, tau, selected FROM gapfill_validation')
        for idx, method, n, mae, rmse, bias, r, hold, tau, sel in cur.fetchall():
            out.setdefault(idx, {})[method] = {'n': n, 'mae': mae, 'rmse': rmse, 'bias': bias, 'r': r,
                                               'holdout': hold, 'tau': None if tau is None or tau == float('inf') else tau,
                                               'tau_inf': tau == float('inf'), 'selected': bool(sel)}
    return out


# ---------------------------------------------------------------------
# TRUY VẤN THEO ĐỀ TÀI: thời gian, loại chỉ số, ngưỡng, vùng, toạ độ
# ---------------------------------------------------------------------
def catalog(conn, index=None, frm=None, to=None, bbox=None, point=None, source=None, limit=1000):
    """Danh mục ảnh: lọc theo chỉ số, khoảng tháng, nguồn và không gian (ST_Intersects với bbox / điểm)."""
    where, args = [], []
    if index:
        where.append('index_code = %s')
        args.append(index)
    if frm:
        where.append('acq_month >= %s')
        args.append(month_start(frm))
    if to:
        where.append('acq_month <= %s')
        args.append(month_start(to))
    if source:
        where.append('source = %s')
        args.append(source)
    if bbox:
        where.append('ST_Intersects(footprint, ST_MakeEnvelope(%s, %s, %s, %s, 4326))')
        args += list(bbox)
    if point:
        where.append('ST_Intersects(footprint, ST_SetSRID(ST_Point(%s, %s), 4326))')
        args += list(point)
    q = f"""SELECT raster_id, index_code, to_char(acq_month, 'YYYY-MM') AS month, source, bucket, object_key, file_size,
                   crs_epsg, width, height, pixel_size, block_size, compression, overviews, valid_ratio,
                   stat_mean, stat_min, stat_max, method,
                   ARRAY[ST_XMin(footprint), ST_YMin(footprint), ST_XMax(footprint), ST_YMax(footprint)] AS bbox
            FROM raster_metadata {('WHERE ' + ' AND '.join(where)) if where else ''}
            ORDER BY index_code, acq_month LIMIT %s"""
    with conn.cursor() as cur:
        cur.execute(q, args + [limit])
        return _rows(cur)


def threshold(conn, frm, to, conds, observed_only=False):
    """Phường/xã thoả đồng thời các điều kiện ngưỡng trên trung bình giai đoạn [frm, to]."""
    where, args = [], [month_start(frm), month_start(to), observed_only]
    for idx, (op, val) in conds.items():
        where.append(f'a.{COL[idx]} {OPS[op]} %s')
        args.append(float(val))
    q = f"""SELECT w.ward_id, w.ma_xa, w.loai, w.ten_xa,
                   round(a.lst::numeric, 2)::float AS lst, round(a.ndvi::numeric, 4)::float AS ndvi,
                   round(a.tvdi::numeric, 4)::float AS tvdi
            FROM fn_ward_period_avg(%s, %s, %s) a JOIN ward_boundary w USING (ward_id)
            {('WHERE ' + ' AND '.join(where)) if where else ''}
            ORDER BY a.lst DESC NULLS LAST"""
    with conn.cursor() as cur:
        cur.execute(q, args)
        rows = _rows(cur)
        cur.execute('SELECT count(*) FROM fn_ward_period_avg(%s, %s, %s)', (month_start(frm), month_start(to), observed_only))
        total = cur.fetchone()[0]
    return rows, total


def time_series(conn, index, frm, to, ward_id=None, agg='month', observed_only=False):
    """Chuỗi giá trị theo tháng/năm của một phường (ward_id) hoặc cả thành phố (trung bình các phường)."""
    period = "to_char(acq_month, 'YYYY-MM')" if agg == 'month' else "to_char(acq_month, 'YYYY')"
    where = ['index_code = %s', 'acq_month BETWEEN %s AND %s', 'mean_val IS NOT NULL']
    args = [index, month_start(frm), month_start(to)]
    if ward_id is not None:
        where.append('ward_id = %s')
        args.append(ward_id)
    if observed_only:
        where.append("source = 'observed'")
    q = f"""SELECT {period} AS period, round(avg(mean_val)::numeric, 4)::float AS value,
                   count(DISTINCT acq_month) AS months,
                   count(DISTINCT acq_month) FILTER (WHERE source = 'observed') AS observed_months
            FROM time_series_stats WHERE {' AND '.join(where)} GROUP BY 1 ORDER BY 1"""
    with conn.cursor() as cur:
        cur.execute(q, args)
        return _rows(cur)


def index_overview(conn, frm, to, observed_only=False):
    """Thống kê toàn TP cho từng loại chỉ số trong khoảng thời gian."""
    q = """SELECT index_code, count(DISTINCT acq_month) AS months,
                  round(avg(mean_val)::numeric, 4)::float AS mean,
                  round(min(mean_val)::numeric, 4)::float AS ward_min,
                  round(max(mean_val)::numeric, 4)::float AS ward_max,
                  round(stddev_pop(mean_val)::numeric, 4)::float AS sd
           FROM time_series_stats
           WHERE acq_month BETWEEN %s AND %s AND mean_val IS NOT NULL AND (NOT %s OR source = 'observed')
           GROUP BY index_code ORDER BY index_code"""
    with conn.cursor() as cur:
        cur.execute(q, (month_start(frm), month_start(to), observed_only))
        return _rows(cur)


# ---------------------------------------------------------------------
# THÔNG TIN HỆ THỐNG (kiến trúc, phân vùng, chỉ mục)
# ---------------------------------------------------------------------
def summary(conn):
    out = {}
    with conn.cursor() as cur:
        cur.execute('SELECT * FROM v_catalog_summary')
        out['catalog'] = _rows(cur)
        cur.execute("""WITH n AS (SELECT tableoid, count(*) AS rows FROM time_series_stats GROUP BY tableoid)
                       SELECT c.relname AS partition, pg_get_expr(c.relpartbound, c.oid) AS bound,
                              pg_total_relation_size(c.oid) AS bytes, coalesce(n.rows, 0) AS rows
                       FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid LEFT JOIN n ON n.tableoid = c.oid
                       WHERE i.inhparent = 'time_series_stats'::regclass ORDER BY c.relname""")
        out['partitions'] = _rows(cur)
        cur.execute("""SELECT indexname, tablename, indexdef FROM pg_indexes
                       WHERE schemaname = 'public' AND indexdef ILIKE '%USING gist%' ORDER BY tablename""")
        out['spatial_indexes'] = _rows(cur)
        cur.execute("""SELECT (SELECT count(*) FROM ward_boundary) AS wards,
                              (SELECT count(*) FROM raster_metadata) AS rasters,
                              (SELECT count(*) FROM time_series_stats) AS ts_rows,
                              (SELECT count(*) FROM app_user) AS users,
                              pg_database_size(current_database()) AS db_bytes,
                              (SELECT postgis_lib_version()) AS postgis,
                              current_setting('server_version') AS pg_version""")
        out['counts'] = _rows(cur)[0]
        # minh hoạ partition pruning: truy vấn 1 năm chỉ quét 1 phân vùng
        cur.execute("""EXPLAIN (FORMAT JSON) SELECT avg(mean_val) FROM time_series_stats
                       WHERE index_code = 'LST' AND acq_month BETWEEN '2020-01-01' AND '2020-12-01'""")
        plan = cur.fetchone()[0]
        rels = set()

        def walk(node):
            if isinstance(node, dict):
                if 'Relation Name' in node:
                    rels.add(node['Relation Name'])
                for v in node.values():
                    walk(v)
            elif isinstance(node, list):
                for v in node:
                    walk(v)

        walk(plan)
        out['pruning_demo'] = {'query': "acq_month BETWEEN '2020-01-01' AND '2020-12-01'",
                               'partitions_scanned': sorted(rels),
                               'partitions_total': len(out['partitions'])}
    return out


def log_action(conn, user_id, username, action):
    with conn.cursor() as cur:
        cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)',
                    (user_id, username, action[:300]))
    conn.commit()


def to_json(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(',', ':'), default=str)
