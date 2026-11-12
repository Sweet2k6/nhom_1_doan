"""
TẢI THÊM ẢNH THẬT TỪ GOOGLE EARTH ENGINE CHO CÁC THÁNG ĐANG PHẢI NỘI SUY
=======================================================================
Chỉ tải những tháng CHƯA có ảnh trong thư mục ảnh gốc ("D:/data tiff") -> dữ liệu cũ của nhóm giữ nguyên.

Nguồn ảnh (mỗi tháng ghép trung vị các cảnh, che mây theo TỪNG PIXEL thay vì bỏ cả cảnh):
    LST  : Landsat 8 + Landsat 9 – sản phẩm nhiệt bề mặt Collection 2 (ST_B10)
    NDVI : Landsat 8/9; chỗ Landsat còn mây lấp bằng Sentinel-2 L2A (B4, B8A hiệu chỉnh về OLI theo HLS v2.0,
           che mây bằng Cloud Score+ cs_cdf >= 0,6)
    TVDI : từ LST + NDVI Landsat cùng pixel, cạnh khô/ướt hồi quy theo khoảng NDVI (Sandholt et al., 2002)
Che mây CHẶT: bỏ pixel có cờ mây/bóng mây/mây ti (QA_PIXEL bit 0–4), độ tin cậy mây hoặc mây ti từ "trung bình"
trở lên (bit 8–9, 14–15), rồi nới vùng mây thêm 3 pixel (90 m) để bỏ rìa mây mỏng.
KHÔNG dùng Landsat 7: so với ảnh cũ của nhóm ở các tháng mùa mưa, thêm Landsat 7 làm LST lạnh đi 7–11 °C
(ETM+ không có kênh phát hiện mây ti nên mây mỏng lọt qua); chỉ Landsat 8/9 thì lệch 0–1,4 °C, r ≈ 0,85–0,89.
Một tháng được coi là "ảnh thật" khi phần không mây CỦA RIÊNG THÁNG ĐÓ phủ >= MIN_COVER diện tích TP.HCM;
Chỗ còn mây KHÔNG lấp bằng ảnh tháng kề (thử nghiệm làm r giảm, có tháng lệch −9 °C); pipeline lấp bằng nội suy theo thời gian
và ghi rõ tỉ lệ pixel thật / pixel nội suy.

Ảnh ghi CÙNG LƯỚI với ảnh cũ (EPSG:32648, 30 m, 4609 x 4386, NoData -9999) vào
    D:/data tiff/GEE_bo_sung/<LST|NDVI|TDVI>/<chỉ số>_HCMC_YYYY_MM.tif
rồi chạy pipeline: python -m backend.pipeline all

Cách chạy (trong thư mục dự án):
    python -m backend.gee_tai_du_lieu --kiem-tra        # so sánh với ảnh cũ của nhóm (cùng tháng) trước khi tải
    python -m backend.gee_tai_du_lieu                    # tải mọi tháng còn thiếu
    python -m backend.gee_tai_du_lieu --thang 2019-07    # chỉ một tháng
Lần đầu cần đăng nhập: python -c "import ee; ee.Authenticate()"
"""
import argparse
import concurrent.futures as cf
import datetime
import json
import os
import sys
import time
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling

from . import config, raster

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

PROJECT = config.env('GEE_PROJECT', '')                   # mã dự án Google Cloud có bật Earth Engine (đặt trong backend/.env)
OUT_DIR = Path(config.RAW_TIFF_DIR) / 'GEE_bo_sung'
MIN_COVER = float(config.env('GEE_MIN_COVER', '0.15'))   # >= 15 % diện tích TP.HCM có pixel không mây trong riêng tháng đó
FILL_WINDOW = False                                       # lấp chỗ mây bằng ảnh ±1 tháng (thử nghiệm: làm LST lệch, nên tắt)
CRS = 'EPSG:32648'
X0, Y0, RES, W, H = 644580.0, 1272690.0, 30.0, 4609, 4386
TILES = 3                                                # chia 3 x 3 khối khi tải (mỗi khối ~27 MB)
WORKERS = int(config.env('GEE_WORKERS', '3'))            # Community Tier: giữ ít luồng song song
MONTH_WORKERS = int(config.env('GEE_MONTH_WORKERS', '3'))     # số tháng tải cùng lúc
FILE_NAME = {'LST': 'LST', 'NDVI': 'NDVI', 'TVDI': 'TDVI'}
# TVDI cũ của nhóm tính theo cách khác (so sánh cùng tháng: r ≈ 0,07) -> không trộn TVDI mới vào chuỗi,
# tháng thiếu TVDI vẫn nội suy như cũ. Muốn tải cả TVDI: --chi-so LST NDVI TVDI
DEFAULT_INDICES = ['LST', 'NDVI']


def _log(msg):
    print(f'[{datetime.datetime.now():%H:%M:%S}] {msg}', flush=True)


def init_ee():
    import ee
    if not PROJECT:
        raise SystemExit('Chưa có mã dự án GEE: thêm dòng GEE_PROJECT=<mã dự án> vào backend/.env '
                         '(xem ở code.earthengine.google.com, góc trên bên phải)')
    try:
        ee.Initialize(project=PROJECT)
    except Exception as e:
        raise SystemExit(f'Không kết nối được Earth Engine (dự án {PROJECT}): {e}\n'
                         'Đăng nhập lại: python -c "import ee; ee.Authenticate()"')
    return ee


def hcmc_geometry(ee):
    """Ranh giới TP.HCM (đơn giản hoá ~150 m để gửi lên GEE nhẹ hơn)."""
    from shapely.geometry import mapping, shape
    from shapely.ops import unary_union
    gj = json.loads(Path(config.PROVINCE_GEOJSON).read_text(encoding='utf-8'))
    geom = unary_union([shape(f['geometry']) for f in gj['features']]).simplify(0.0014, preserve_topology=True)
    return ee.Geometry(mapping(geom))


# ---------------------------------------------------------------------
# ẢNH GHÉP THEO THÁNG TRÊN GEE
# ---------------------------------------------------------------------
def build(ee, region):
    rect = ee.Geometry.Rectangle([X0, Y0 - H * RES, X0 + W * RES, Y0], CRS, False)

    def l89(img):
        qa = img.select('QA_PIXEL')
        cloud = (qa.bitwiseAnd(31).neq(0)                          # lấp đầy, mây giãn, mây ti, mây, bóng mây
                 .Or(qa.rightShift(8).bitwiseAnd(3).gte(2))        # độ tin cậy mây >= trung bình
                 .Or(qa.rightShift(14).bitwiseAnd(3).gte(2)))      # độ tin cậy mây ti >= trung bình
        cloud = cloud.focalMax(3, 'square', 'pixels')               # nới vùng mây 90 m
        clean = cloud.Not().And(img.select('QA_RADSAT').eq(0))
        sr = img.select(['SR_B4', 'SR_B5']).multiply(0.0000275).add(-0.2)
        ndvi = sr.normalizedDifference(['SR_B5', 'SR_B4']).rename('NDVI')
        lst = img.select('ST_B10').multiply(0.00341802).add(149.0).subtract(273.15).rename('LST')
        return ndvi.addBands(lst).toFloat().updateMask(clean).copyProperties(img, ['system:time_start'])

    landsat = (ee.ImageCollection('LANDSAT/LC08/C02/T1_L2').merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_L2'))
               .filterBounds(rect).map(l89))

    cs = ee.ImageCollection('GOOGLE/CLOUD_SCORE_PLUS/V1/S2_HARMONIZED')

    def s2(img):
        ok = img.select('cs_cdf').gte(0.60)
        red = img.select('B4').multiply(0.0001).multiply(0.9765).add(0.0009)    # HLS v2.0: S2 -> OLI
        nir = img.select('B8A').multiply(0.0001).multiply(0.9983).add(-0.0001)
        return nir.subtract(red).divide(nir.add(red)).rename('NDVI').toFloat().updateMask(ok).copyProperties(img, ['system:time_start'])

    sentinel = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED').filterBounds(rect).linkCollection(cs, ['cs_cdf']).map(s2)

    empty_l = ee.Image.constant([0, 0]).rename(['NDVI', 'LST']).toFloat().updateMask(0)
    empty_s = ee.Image.constant(0).rename('NDVI').toFloat().updateMask(0)

    def med(col, empty):
        # tháng không có cảnh nào -> ảnh rỗng đúng số băng (median của tập rỗng là ảnh 0 băng)
        return ee.Image(ee.Algorithms.If(col.size().gt(0), col.median(), empty))

    def month(ym):
        y, m = map(int, ym.split('-'))
        a = ee.Date.fromYMD(y, m, 1)
        b = a.advance(1, 'month')
        L = landsat.filterDate(a, b)
        S = sentinel.filterDate(a, b)
        lm = med(L, empty_l)
        sm = med(S.select('NDVI'), empty_s)
        lst0, ndvi_l0 = lm.select('LST'), lm.select('NDVI')          # chỉ ảnh của riêng tháng này
        ndvi0 = ndvi_l0.unmask(sm)
        lst, ndvi_l, ndvi = lst0, ndvi_l0, ndvi0
        if FILL_WINDOW:
            # chỗ còn mây: lấp bằng ảnh thật trong cửa sổ ±1 tháng (vẫn là ảnh vệ tinh, cùng cách che mây)
            lw = med(landsat.filterDate(a.advance(-1, 'month'), b.advance(1, 'month')), empty_l)
            sw = med(sentinel.filterDate(a.advance(-1, 'month'), b.advance(1, 'month')).select('NDVI'), empty_s)
            lst = lst0.unmask(lw.select('LST'), True)
            ndvi_l = ndvi_l0.unmask(lw.select('NDVI'), True)
            ndvi = ndvi0.unmask(lw.select('NDVI')).unmask(sw)
        return {'L': L, 'S': S, 'lst0': lst0, 'ndvi0': ndvi0, 'lst': lst, 'ndvi_l': ndvi_l, 'ndvi': ndvi.rename('NDVI_ALL')}

    def coverage(ym):
        """Độ phủ không mây trên TP.HCM: cl/cn = riêng tháng đó, clw/cnw = sau khi lấp ±1 tháng."""
        c = month(ym)
        img = ee.Image.cat([c['lst0'].mask().rename('cl'), c['ndvi0'].mask().rename('cn'),
                            c['lst'].mask().rename('clw'), c['ndvi'].mask().rename('cnw')]).unmask(0)
        st = img.reduceRegion(ee.Reducer.mean(), region, 300, maxPixels=1e9, bestEffort=True)
        return ee.Dictionary({'nL': c['L'].size(), 'nS': c['S'].size(), 'cl': st.get('cl'), 'cn': st.get('cn'),
                              'clw': st.get('clw'), 'cnw': st.get('cnw')})

    def edges_raw(ym):
        """Phân vị 1 % và 99 % LST theo từng khoảng NDVI 0,05 (0,05–0,80) – MỘT phép gộp nhóm duy nhất
        (hạng Community của GEE giới hạn số phép gộp chạy đồng thời)."""
        c = month(ym)
        ndvi, lst = c['ndvi_l'], c['lst']
        img = lst.addBands(ndvi.divide(0.05).floor().int().rename('bin')).updateMask(ndvi.gte(0.05).And(ndvi.lt(0.80)))
        return img.reduceRegion(ee.Reducer.percentile([1, 99]).group(groupField=1, groupName='bin'),
                                region, 90, maxPixels=1e10, bestEffort=True).get('groups')

    def edges(ym):
        """Cạnh khô / ướt TVDI (Sandholt et al., 2002): hồi quy tuyến tính phân vị 99 % (khô) và 1 % (ướt) theo NDVI."""
        groups = retry(lambda: ee.List(edges_raw(ym)).getInfo(), f'cạnh khô/ướt {ym}') or []
        pts = [(g['bin'] * 0.05 + 0.025, g.get('p1'), g.get('p99')) for g in groups if g.get('p1') is not None and g.get('p99') is not None]
        if len(pts) < 4:
            return {'n': len(pts)}
        x = np.array([p[0] for p in pts])
        sd, od = np.polyfit(x, [p[2] for p in pts], 1)
        sw, ow = np.polyfit(x, [p[1] for p in pts], 1)
        return {'n': len(pts), 'dry': {'scale': float(sd), 'offset': float(od)}, 'wet': {'scale': float(sw), 'offset': float(ow)}}

    def stack(ym, e):
        c = month(ym)
        ndvi_l, lst = c['ndvi_l'], c['lst']
        img = ee.Image.cat([lst.rename('LST'), c['ndvi'].rename('NDVI')])
        if e:
            lmax = ndvi_l.multiply(e['dry']['scale']).add(e['dry']['offset'])
            lmin = ndvi_l.multiply(e['wet']['scale']).add(e['wet']['offset'])
            tvdi = lst.subtract(lmin).divide(lmax.subtract(lmin)).clamp(-0.4, 1.1).rename('TVDI')
            img = img.addBands(tvdi)
        else:
            img = img.addBands(ee.Image.constant(0).updateMask(0).rename('TVDI'))
        return img.toFloat()

    return {'coverage': coverage, 'edges': edges, 'stack': stack}


def retry(fn, what, tries=5):
    for k in range(tries):
        try:
            return fn()
        except Exception as e:
            msg = str(e)
            if k == tries - 1:
                raise
            wait = 8 * (k + 1)
            _log(f'  thử lại {what} sau {wait} s ({msg[:90]})')
            time.sleep(wait)


def download(ee, img, scale=1):
    """Tải ảnh theo lưới chuẩn (scale = 1 -> 30 m, chia khối; scale > 1 -> ảnh thô để kiểm tra)."""
    res = RES * scale
    w, h = int(np.ceil(W / scale)), int(np.ceil(H / scale))
    # computePixels trả ô bị che (mây, ngoài ảnh) thành 0 -> phải đánh dấu rõ bằng NoData trước khi tải
    img = ee.Image(img).unmask(config.NODATA, False)
    out = np.full((3, h, w), np.nan, dtype='float32')
    nt = TILES if scale == 1 else 1
    xs = np.linspace(0, w, nt + 1).astype(int)
    ys = np.linspace(0, h, nt + 1).astype(int)
    jobs = [(xs[i], ys[j], xs[i + 1] - xs[i], ys[j + 1] - ys[j]) for j in range(nt) for i in range(nt)]

    def one(job):
        c0, r0, cw, rh = job
        req = {'expression': img, 'fileFormat': 'NUMPY_NDARRAY',
               'grid': {'dimensions': {'width': int(cw), 'height': int(rh)},
                        'affineTransform': {'scaleX': res, 'shearX': 0, 'translateX': X0 + c0 * res,
                                            'shearY': 0, 'scaleY': -res, 'translateY': Y0 - r0 * res},
                        'crsCode': CRS}}
        arr = retry(lambda: ee.data.computePixels(req), f'khối {c0},{r0}')
        for b, name in enumerate(['LST', 'NDVI', 'TVDI']):
            out[b, r0:r0 + rh, c0:c0 + cw] = np.ma.filled(arr[name].astype('float32'), np.nan) if np.ma.isMaskedArray(arr[name]) else arr[name]
        return job
    with cf.ThreadPoolExecutor(min(WORKERS, len(jobs))) as ex:
        list(ex.map(one, jobs))
    out[~np.isfinite(out) | (out <= config.NODATA + 1)] = np.nan
    return out


def reference_profile():
    raws = raster.find_raw_rasters(config.RAW_TIFF_DIR)
    p = next(iter(next(iter(raws.values())).values()))
    with rasterio.open(p) as s:
        prof = s.profile
    prof.update(driver='GTiff', dtype='float32', count=1, nodata=config.NODATA, tiled=True, blockxsize=256, blockysize=256, compress='deflate', predictor=3)
    assert (prof['width'], prof['height']) == (W, H) and abs(prof['transform'].c - X0) < 1e-6, 'Lưới ảnh cũ khác lưới khai báo'
    return prof


LST_FLOOR = 18.0          # °C: mặt đất TP.HCM không lạnh hơn mức này (ảnh cũ của nhóm thấp nhất ~17–18 °C) -> thấp hơn là đỉnh mây sót
LST_REJECT = 0.05         # > 5 % ô ảnh dưới ngưỡng -> mây sót nặng, bỏ cả tháng (để pipeline nội suy)


def clean_lst(arr):
    """Lọc hợp lý vật lý cho LST: trả (mảng đã lọc | None nếu bỏ cả tháng, tỉ lệ ô lạnh bất thường)."""
    ok = np.isfinite(arr)
    if not ok.any():
        return None, 0.0
    cold = ok & (arr < LST_FLOOR)
    frac = float(cold.sum() / ok.sum())
    if frac > LST_REJECT:
        return None, frac
    out = arr.copy()
    out[cold] = np.nan
    return out, frac


def filter_downloaded_lst(store=None):
    """Áp bộ lọc cho các ảnh LST đã tải trước đó; tháng bị loại đổi đuôi .bi_loai và xoá COG tương ứng trong Object Storage."""
    from .store import ObjectStore
    store = store or ObjectStore()
    kept, dropped = 0, []
    for p in sorted((OUT_DIR / 'LST').glob('LST_HCMC_*.tif')):
        with rasterio.open(p) as s:
            arr = raster.read_float(s)
            prof, tags = s.profile, s.tags()
        if tags.get('LST_COLD_FILTER'):
            kept += 1
            continue
        clean, frac = clean_lst(arr)
        ym = p.stem[-7:].replace('_', '-')
        if clean is None:
            p.rename(p.with_name(p.name + '.bi_loai'))
            for key in (config.cog_key('LST', ym), config.cog_key('LST', ym).replace('cog/', 'cog_raw/', 1)):
                if store.exists(key):
                    store.delete(key)
            dropped.append((ym, frac))
            _log(f'  LOẠI {p.name}: {frac:.1%} ô ảnh dưới {LST_FLOOR:.0f} °C (mây sót) -> tháng này sẽ nội suy')
            continue
        tags.update({'LST_COLD_FILTER': f'< {LST_FLOOR} °C -> NoData', 'LST_COLD_FRACTION': round(frac, 4)})
        data = np.where(np.isfinite(clean), clean, config.NODATA).astype('float32')
        tmp = p.with_suffix('.part.tif')
        with rasterio.open(tmp, 'w', **prof) as dst:
            dst.write(data, 1)
            dst.update_tags(**tags)
        os.replace(tmp, p)
        kept += 1
    _log(f'Lọc LST: giữ {kept} tháng, loại {len(dropped)} tháng ({", ".join(m for m, _ in dropped) or "không có"})')
    return dropped


def write_tif(arr, idx, ym, prof, tags):
    d = OUT_DIR / FILE_NAME[idx]
    d.mkdir(parents=True, exist_ok=True)
    y, m = ym.split('-')
    path = d / f'{FILE_NAME[idx]}_HCMC_{y}_{m}.tif'
    tmp = path.with_suffix('.part.tif')
    data = np.where(np.isfinite(arr), arr, config.NODATA).astype('float32')
    with rasterio.open(tmp, 'w', **prof) as dst:
        dst.write(data, 1)
        dst.update_tags(**tags)
    os.replace(tmp, path)
    return path


# ---------------------------------------------------------------------
def kiem_tra(ee, B, months):
    """So sánh ảnh GEE mới với ảnh cũ của nhóm ở cùng tháng (lưới 300 m) -> sai lệch, tương quan."""
    raws = raster.find_raw_rasters(config.RAW_TIFF_DIR)
    _log(f'KIỂM TRA: so sánh với ảnh cũ ở {len(months)} tháng (lưới thô 300 m)')
    rep = {}
    for ym in months:
        e = B['edges'](ym)
        e = e if e and e.get('n', 0) >= 4 else None
        new = download(ee, B['stack'](ym, e), scale=10)
        for b, idx in enumerate(['LST', 'NDVI', 'TVDI']):
            p = raws.get(idx, {}).get(ym)
            if not p:
                continue
            with rasterio.open(p) as s:
                old = s.read(1, out_shape=(new.shape[1], new.shape[2]), resampling=Resampling.average, masked=True).filled(np.nan).astype('float32')
                if s.nodata is not None:
                    old[old == s.nodata] = np.nan
            ok = np.isfinite(old) & np.isfinite(new[b])
            if ok.sum() < 200:
                _log(f'  {ym} {idx}: quá ít pixel chung ({ok.sum()})')
                continue
            a, c = new[b][ok], old[ok]
            r = float(np.corrcoef(a, c)[0, 1])
            rep.setdefault(idx, []).append((float(np.mean(a - c)), float(np.mean(np.abs(a - c))), r))
            _log(f'  {ym} {idx}: chênh TB {np.mean(a - c):+.3f} · sai số TB {np.mean(np.abs(a - c)):.3f} · r = {r:.3f} ({ok.sum()} pixel)')
    for idx, v in rep.items():
        v = np.array(v)
        _log(f'TỔNG {idx}: chênh TB {v[:, 0].mean():+.3f} · sai số TB {v[:, 1].mean():.3f} · r TB {v[:, 2].mean():.3f}')
    return rep


def main(argv=None):
    ap = argparse.ArgumentParser(description='Tải thêm ảnh thật LST/NDVI/TVDI từ Google Earth Engine cho tháng còn thiếu')
    ap.add_argument('--thang', nargs='*', help='Chỉ xử lý các tháng này (YYYY-MM)')
    ap.add_argument('--kiem-tra', action='store_true', help='So sánh với ảnh cũ trước, không tải')
    ap.add_argument('--chi-xem', action='store_true', help='Chỉ tính độ phủ mây từng tháng, không tải')
    ap.add_argument('--loc-lst', action='store_true', help='Chỉ áp bộ lọc LST < 18 °C cho ảnh đã tải (không cần GEE)')
    ap.add_argument('--chi-so', nargs='*', default=DEFAULT_INDICES, choices=config.INDICES,
                    help='Chỉ số cần tải. Mặc định chỉ những chỉ số đã kiểm chứng khớp với dữ liệu cũ của nhóm (xem --kiem-tra)')
    ap.add_argument('--lap-thang-ke', action='store_true', help='Lấp chỗ mây bằng ảnh ±1 tháng (mặc định TẮT: thử nghiệm cho thấy làm lệch LST)')
    a = ap.parse_args(argv)
    global FILL_WINDOW
    FILL_WINDOW = a.lap_thang_ke
    if a.loc_lst:
        return filter_downloaded_lst()
    ee = init_ee()
    region = hcmc_geometry(ee)
    B = build(ee, region)
    raws = raster.find_raw_rasters(config.RAW_TIFF_DIR)
    months = config.month_range(config.START_MONTH, config.END_MONTH)

    if a.kiem_tra:
        common = [m for m in months if all(m in raws.get(k, {}) for k in ['LST', 'NDVI', 'TVDI'])]
        pick = a.thang or [common[i] for i in np.linspace(0, len(common) - 1, 4).astype(int)]
        kiem_tra(ee, B, pick)
        return

    need = {m: [k for k in a.chi_so if m not in raws.get(k, {})] for m in (a.thang or months)}
    need = {m: v for m, v in need.items() if v}
    _log(f'Dự án GEE {PROJECT} · {len(need)} tháng còn thiếu ít nhất một chỉ số · ngưỡng phủ {MIN_COVER:.0%}')

    # 1) độ phủ không mây từng tháng (tính trên GEE, rất nhẹ)
    cov = {}
    def cv(m):
        return m, retry(lambda: B['coverage'](m).getInfo(), f'độ phủ {m}')
    with cf.ThreadPoolExecutor(WORKERS) as ex:
        for m, r in ex.map(cv, list(need)):
            cov[m] = r
            _log(f'  {m}: {r["nL"]:>2} cảnh Landsat, {r["nS"]:>3} cảnh Sentinel-2 · phủ LST {100 * (r["cl"] or 0):5.1f}% (lấp ±1 tháng: {100 * (r["clw"] or 0):5.1f}%)'
                 f' · phủ NDVI {100 * (r["cn"] or 0):5.1f}% ({100 * (r["cnw"] or 0):5.1f}%)')
    plan = {}
    for m, ks in need.items():
        r = cov[m]
        take = [k for k in ks if ((r['cn'] or 0) if k == 'NDVI' else (r['cl'] or 0)) >= MIN_COVER]
        if take:
            plan[m] = take
    n_img = sum(len(v) for v in plan.values())
    _log(f'Sẽ tải {n_img} ảnh thật mới ở {len(plan)} tháng: ' + ', '.join(f'{m}({"/".join(v)})' for m, v in plan.items()))
    if a.chi_xem or not plan:
        return plan

    # 2) tải nhiều tháng song song (mỗi tháng lại chia 3 x 3 khối tải song song)
    prof = reference_profile()
    done = 0
    t0 = time.time()
    import threading
    lock = threading.Lock()

    def do_month(item):
        nonlocal done
        m, ks = item
        e = None
        if 'TVDI' in ks:
            e = B['edges'](m)
            if not e or e.get('n', 0) < 4:
                _log(f'  {m}: không đủ điểm để dựng cạnh khô/ướt TVDI -> bỏ TVDI tháng này')
                ks = [k for k in ks if k != 'TVDI']
                e = None
            if not ks:
                return
        try:
            arr = download(ee, B['stack'](m, e))
        except Exception as ex:
            _log(f'  LỖI tải {m}: {str(ex)[:160]} – bỏ qua, chạy lại lệnh để thử tháng này')
            return
        r = cov[m]
        for k in ks:
            b = ['LST', 'NDVI', 'TVDI'].index(k)

            sensors = 'Landsat 8/9 + Sentinel-2' if k == 'NDVI' else 'Landsat 8/9'
            if FILL_WINDOW:
                sensors += ' (chỗ mây lấp bằng ảnh ±1 tháng)'
            tags = {'SOURCE': 'observed', 'SOURCE_SENSORS': sensors, 'GEE_PROJECT': PROJECT,
                    'N_LANDSAT_SCENES': r['nL'], 'N_SENTINEL2_SCENES': r['nS'] if k == 'NDVI' else 0,
                    'CLEAR_COVER_HCMC': round(float((r['cn'] if k == 'NDVI' else r['cl']) or 0), 4),
                    'COVER_AFTER_FILL': round(float((r['cnw'] if k == 'NDVI' else r['clw']) or 0), 4),
                    'METHOD': 'monthly per-pixel cloud-masked median composite'}
            if k == 'TVDI' and e:
                tags['TVDI_DRY_EDGE'] = f"{e['dry']['offset']:.3f} + {e['dry']['scale']:.3f}*NDVI"
                tags['TVDI_WET_EDGE'] = f"{e['wet']['offset']:.3f} + {e['wet']['scale']:.3f}*NDVI"
            band = arr[b]
            if k == 'LST':
                band, frac = clean_lst(band)
                if band is None:
                    _log(f'  BỎ {m} LST: {frac:.1%} ô ảnh dưới {LST_FLOOR:.0f} °C (mây sót nặng) -> để pipeline nội suy')
                    continue
                tags.update({'LST_COLD_FILTER': f'< {LST_FLOOR} °C -> NoData', 'LST_COLD_FRACTION': round(frac, 4)})
            valid = float(np.isfinite(band).mean())
            p = write_tif(band, k, m, prof, tags)
            with lock:
                done += 1
                _log(f'  ĐÃ LƯU {p.name} ({valid:.1%} khung có dữ liệu) · {done}/{n_img} · {time.time() - t0:.0f} s')

    with cf.ThreadPoolExecutor(MONTH_WORKERS) as ex:
        list(ex.map(do_month, list(plan.items())))
    _log(f'XONG: {done}/{n_img} ảnh thật mới trong {OUT_DIR}. Tiếp theo: python -m backend.pipeline all')
    return plan


if __name__ == '__main__':
    main()
