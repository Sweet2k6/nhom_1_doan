"""
XỬ LÝ ẢNH VIỄN THÁM (rasterio / GDAL)
====================================
- Chuẩn hoá GeoTIFF -> Cloud Optimized GeoTIFF (COG): khối 256x256, nén DEFLATE + predictor,
  kim tự tháp overview (2x, 4x, 8x, 16x) -> đọc được từng vùng / từng mức phân giải.
- Lấp tháng thiếu (gap-filling) theo phương pháp "khí hậu tháng + nội suy dị thường".
- Thống kê theo phường/xã (zonal statistics), ảnh PNG 8-bit cho web, cắt tile XYZ, đọc giá trị tại điểm/vùng.
"""
import glob
import io
import json
import math
import os
import re
import warnings
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio import shutil as rio_shutil
from rasterio.features import rasterize
from rasterio.io import MemoryFile
from rasterio.transform import from_bounds as transform_from_bounds
from rasterio.warp import Resampling, calculate_default_transform, reproject, transform_bounds, transform_geom
from rasterio.windows import Window, WindowError, from_bounds as window_from_bounds

from . import config

FILE_RE = re.compile(r'(LST|NDVI|TDVI|TVDI)_HCMC_(\d{4})_(\d{2})\.tif$', re.IGNORECASE)

COG_OPTIONS = dict(
    COMPRESS='DEFLATE', PREDICTOR='YES', LEVEL='6', BLOCKSIZE='256',
    OVERVIEWS='AUTO', OVERVIEW_RESAMPLING='AVERAGE', NUM_THREADS='ALL_CPUS', BIGTIFF='IF_SAFER',
)
WEB_MERCATOR_HALF = 20037508.342789244


def month_number(ym: str) -> int:
    """'2017-04' -> số tháng tuyệt đối (năm*12 + tháng-1); số dư cho 12 = tháng trong năm (0..11)."""
    y, m = map(int, ym.split('-'))
    return y * 12 + (m - 1)


def ym_of(n: int) -> str:
    return f'{n // 12:04d}-{n % 12 + 1:02d}'


# =====================================================================
# 1. TÌM ẢNH GỐC + CHUYỂN SANG COG
# =====================================================================
def find_raw_rasters(input_dir):
    """Quét đệ quy ảnh GEE: {chỉ số: {'YYYY-MM': đường dẫn}} (TDVI -> TVDI)."""
    found = {}
    for path in glob.glob(os.path.join(str(input_dir), '**', '*.tif'), recursive=True):
        m = FILE_RE.search(os.path.basename(path))
        if not m:
            continue
        idx = m.group(1).upper()
        idx = 'TVDI' if idx == 'TDVI' else idx
        found.setdefault(idx, {})[f'{m.group(2)}-{m.group(3)}'] = path
    return {k: dict(sorted(v.items())) for k, v in found.items()}


def read_float(src, window=None):
    """Đọc band 1 thành float32, nodata -> NaN."""
    arr = src.read(1, window=window).astype('float32', copy=False)
    if src.nodata is not None and not math.isnan(src.nodata):
        arr[arr == src.nodata] = np.nan
    arr[~np.isfinite(arr)] = np.nan
    return arr


def write_cog(arr, crs, transform, dst_path, tags, band_desc):
    """Ghi mảng float32 (NaN = không có dữ liệu) thành file COG hoàn chỉnh kèm metadata."""
    data = np.where(np.isfinite(arr), arr, config.NODATA).astype('float32')
    h, w = data.shape
    dst_path = Path(dst_path)
    dst_path.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst_path.with_name(dst_path.stem + '.tmp.tif')
    with MemoryFile() as mem:
        with mem.open(driver='GTiff', width=w, height=h, count=1, dtype='float32', crs=crs, transform=transform,
                      nodata=config.NODATA, tiled=True, blockxsize=256, blockysize=256) as ds:
            ds.write(data, 1)
            ds.update_tags(**{k: str(v) for k, v in tags.items()})
            ds.set_band_description(1, band_desc)
        with mem.open() as ds:
            rio_shutil.copy(ds, str(tmp), driver='COG', **COG_OPTIONS)
    os.replace(tmp, dst_path)
    return dst_path


def cog_info(path):
    """Siêu dữ liệu của một ảnh COG để ghi vào bảng raster_metadata."""
    with rasterio.open(path) as src:
        b = transform_bounds(src.crs, 'EPSG:4326', *src.bounds, densify_pts=21)
        tags = src.tags()
        struct = src.tags(ns='IMAGE_STRUCTURE')
        return {
            'crs_epsg': src.crs.to_epsg(),
            'width': src.width, 'height': src.height,
            'pixel_size': float(abs(src.res[0])),
            'nodata': src.nodata,
            'dtype': src.dtypes[0],
            'compression': (src.compression.name if src.compression else None),
            'block_size': src.block_shapes[0][0],
            'overviews': src.overviews(1),
            'layout': struct.get('LAYOUT', ''),
            'bbox': b,
            'tags': tags,
            'band_desc': src.descriptions[0],
            'file_size': os.path.getsize(path),
        }


# =====================================================================
# 2. LẤP THÁNG THIẾU (GAP-FILLING)
# ---------------------------------------------------------------------
# Với mỗi pixel:
#   khí hậu tháng  C[m] = trung bình các ảnh thật cùng tháng-trong-năm m (thiếu -> lấy tháng lân cận)
#   dị thường      a(t) = giá trị thật(t) - C[tháng của t]
#   tháng thiếu t: â(t) = nội suy tuyến tính dị thường giữa ảnh thật gần nhất trước/sau
#                  (chỉ có một phía -> lấy dị thường phía đó), rồi suy giảm theo khoảng cách
#                  d = số tháng tới ảnh thật gần nhất:  giá trị = C[tháng của t] + â(t)·exp(-d/τ)
#   τ -> 0  : chỉ dùng khí hậu tháng;  τ -> ∞ : nội suy dị thường không suy giảm.
#   τ được chọn riêng cho từng chỉ số bằng kiểm định chéo (giấu ảnh thật rồi dự đoán lại).
# =====================================================================
def climatology(stack, moys):
    n, h, w = stack.shape
    clim = np.full((12, h, w), np.nan, dtype='float32')
    with warnings.catch_warnings():
        warnings.simplefilter('ignore', RuntimeWarning)
        for m in range(12):
            sel = [k for k, mo in enumerate(moys) if mo == m]
            if sel:
                clim[m] = np.nanmean(stack[sel], axis=0)
        filled = clim.copy()
        for m in range(12):
            miss = ~np.isfinite(filled[m])
            for k in range(1, 7):
                if not miss.any():
                    break
                cand = np.nanmean(np.stack([clim[(m - k) % 12], clim[(m + k) % 12]]), axis=0)
                upd = miss & np.isfinite(cand)
                filled[m][upd] = cand[upd]
                miss &= ~upd
        overall = np.nanmean(stack, axis=0)
        for m in range(12):
            miss = ~np.isfinite(filled[m])
            filled[m][miss] = overall[miss]
    return filled


def gapfill_block(stack, obs_t, targets, index, mode='clim_anom', tau=config.GAPFILL_TAU, clim=None):
    """
    stack  : (n_obs, h, w) float32, NaN = mây/không có dữ liệu
    obs_t  : số tháng tuyệt đối của từng lớp trong stack (tăng dần)
    targets: các tháng cần ước lượng
    mode   : 'clim_anom' (đề xuất) | 'linear' (nội suy tuyến tính thuần) | 'clim' (chỉ khí hậu tháng)
    tau    : hằng số suy giảm dị thường (tháng); None = không suy giảm
    clim   : khí hậu tháng tính sẵn (tuỳ chọn, để thử nhiều tau không phải tính lại)
    -> sinh ra (t, mảng ước lượng)
    """
    lo, hi = config.VALID_RANGE[index]
    n, h, w = stack.shape
    ever = np.isfinite(stack).any(axis=0)
    moys = [t % 12 for t in obs_t]
    if mode == 'linear':
        clim = np.zeros((12, h, w), dtype='float32')
    elif clim is None:
        clim = climatology(stack, moys)

    if mode == 'clim':
        for t in targets:
            est = clim[t % 12].copy()
            est[~ever] = np.nan
            np.clip(est, lo, hi, out=est)
            yield t, est
        return

    anom = np.empty_like(stack)
    for k, mo in enumerate(moys):
        np.subtract(stack[k], clim[mo], out=anom[k])
    obs_pos = {t: k for k, t in enumerate(obs_t)}
    tset = set(targets)
    timeline = sorted(set(obs_t) | tset)

    last_v = np.full((h, w), np.nan, 'float32')
    last_t = np.full((h, w), np.nan, 'float32')
    prev = {}
    for t in timeline:
        if t in tset:
            prev[t] = (last_v.copy(), last_t.copy())
        if t in obs_pos:
            a = anom[obs_pos[t]]
            m = np.isfinite(a)
            last_v[m] = a[m]
            last_t[m] = t

    next_v = np.full((h, w), np.nan, 'float32')
    next_t = np.full((h, w), np.nan, 'float32')
    for t in reversed(timeline):
        if t in tset:
            pv, pt = prev.pop(t)
            hp, hn = np.isfinite(pv), np.isfinite(next_v)
            a = np.zeros((h, w), 'float32')
            both = hp & hn
            if both.any():
                wgt = (t - pt[both]) / (next_t[both] - pt[both])
                a[both] = pv[both] + (next_v[both] - pv[both]) * wgt
            op, on = hp & ~hn, hn & ~hp
            a[op] = pv[op]
            a[on] = next_v[on]
            if mode != 'linear' and tau is not None:
                # khoảng cách (tháng) tới ảnh thật gần nhất -> dị thường càng xa càng suy giảm về khí hậu tháng
                d = np.fmin(np.where(hp, t - pt, np.inf), np.where(hn, next_t - t, np.inf))
                a *= np.exp(-np.where(np.isfinite(d), d, 0) / max(tau, 1e-6)).astype('float32')
            est = clim[t % 12] + a
            est[~ever] = np.nan
            np.clip(est, lo, hi, out=est)
            yield t, est
        if t in obs_pos:
            a = anom[obs_pos[t]]
            m = np.isfinite(a)
            next_v[m] = a[m]
            next_t[m] = t


def row_windows(height, width, rows=128):
    for r0 in range(0, height, rows):
        yield Window(0, r0, width, min(rows, height - r0))


class ErrAcc:
    """Cộng dồn sai số để tính MAE, RMSE, bias, hệ số tương quan r."""

    def __init__(self):
        self.n = 0
        self.sx = self.sy = self.sxx = self.syy = self.sxy = 0.0
        self.se = self.sae = self.se2 = 0.0

    def add(self, est, obs):
        m = np.isfinite(est) & np.isfinite(obs)
        if not m.any():
            return
        x = obs[m].astype('float64')
        y = est[m].astype('float64')
        e = y - x
        self.n += x.size
        self.se += e.sum()
        self.sae += np.abs(e).sum()
        self.se2 += (e * e).sum()
        self.sx += x.sum()
        self.sy += y.sum()
        self.sxx += (x * x).sum()
        self.syy += (y * y).sum()
        self.sxy += (x * y).sum()

    def result(self):
        if not self.n:
            return None
        n = self.n
        cov = self.sxy / n - (self.sx / n) * (self.sy / n)
        vx = self.sxx / n - (self.sx / n) ** 2
        vy = self.syy / n - (self.sy / n) ** 2
        r = cov / math.sqrt(vx * vy) if vx > 0 and vy > 0 else None
        return {'n': int(n), 'mae': self.sae / n, 'rmse': math.sqrt(self.se2 / n), 'bias': self.se / n,
                'r': r}


# =====================================================================
# 3. THỐNG KÊ THEO PHƯỜNG/XÃ
# =====================================================================
def ward_label_grid(features, crs, transform, shape):
    """Raster hoá ranh giới phường lên đúng lưới ảnh (nhãn = thứ tự phường + 1, 0 = ngoài vùng)."""
    shapes = [(transform_geom('EPSG:4326', crs, f['geometry']), i + 1) for i, f in enumerate(features)]
    return rasterize(shapes, out_shape=shape, transform=transform, fill=0, dtype='int16', all_touched=False)


def zonal_stats(arr, labels, n, ward_pixels):
    valid = np.isfinite(arr) & (labels > 0)
    lab = labels[valid]
    vals = arr[valid].astype('float64')
    cnt = np.bincount(lab, minlength=n + 1)[1:]
    s = np.bincount(lab, weights=vals, minlength=n + 1)[1:]
    s2 = np.bincount(lab, weights=vals * vals, minlength=n + 1)[1:]
    with np.errstate(invalid='ignore', divide='ignore'):
        mean = s / cnt
        std = np.sqrt(np.maximum(s2 / cnt - mean * mean, 0))
        cov = np.where(ward_pixels > 0, cnt / np.maximum(ward_pixels, 1), 0)
    city = {'mean': None, 'p05': None, 'p95': None, 'min': None, 'max': None,
            'cov': float(vals.size / max(int(ward_pixels.sum()), 1))}
    if vals.size:
        p05, p95 = np.percentile(vals, [5, 95])
        city.update(mean=float(vals.mean()), p05=float(p05), p95=float(p95), min=float(vals.min()), max=float(vals.max()))
    return cnt, mean, std, cov, city


# =====================================================================
# 4. CẮT THEO RANH GIỚI TP.HCM
# ---------------------------------------------------------------------
# Ảnh GEE có tháng xuất theo đúng ranh giới thành phố, có tháng xuất cả khung chữ nhật
# (lộ biển và tỉnh lân cận, thấy rõ đường ghép giữa các cảnh Landsat chụp khác ngày).
# Mọi ảnh hiển thị trên web (PNG 120 m, tile 30 m) đều cắt theo hợp 168 phường/xã cho đồng nhất.
# Thống kê theo phường không đổi vì vốn chỉ tính các ô ảnh nằm trong phường.
# =====================================================================
_CLIP = {}


def _geom_bounds(g):
    xs, ys = [], []

    def walk(c):
        if isinstance(c[0], (int, float)):
            xs.append(c[0])
            ys.append(c[1])
        else:
            for cc in c:
                walk(cc)
    walk(g['coordinates'])
    return min(xs), min(ys), max(xs), max(ys)


def clip_shapes(crs='EPSG:3857'):
    """Ranh giới 168 phường/xã chiếu sang hệ toạ độ crs (lưu đệm, kèm hộp bao để lọc nhanh)."""
    key = str(crs)
    if key not in _CLIP:
        with open(config.WARDS_GEOJSON, encoding='utf-8') as f:
            feats = json.load(f)['features']
        out = []
        for ft in feats:
            g = transform_geom('EPSG:4326', crs, ft['geometry'])
            out.append((g, _geom_bounds(g)))
        _CLIP[key] = out
    return _CLIP[key]


def clip_mask(transform, shape, crs='EPSG:3857'):
    """Mặt nạ True = ô nằm trong TP.HCM (ô chạm ranh giới cũng tính).
    Trả về None nếu cả lưới nằm ngoài thành phố."""
    h, w = shape
    xa, ya = transform * (0, 0)
    xb, yb = transform * (w, h)
    minx, maxx, miny, maxy = min(xa, xb), max(xa, xb), min(ya, yb), max(ya, yb)
    sel = [g for g, b in clip_shapes(crs) if b[0] <= maxx and b[2] >= minx and b[1] <= maxy and b[3] >= miny]
    if not sel:
        return None
    return rasterize([(g, 1) for g in sel], out_shape=shape, transform=transform, fill=0, dtype='uint8',
                     all_touched=True).astype(bool)


def clip_png_bytes(data, mask):
    """Xoá (đặt 0 = không có dữ liệu) các ô ngoài TP.HCM trong ảnh PNG 8-bit đã mã hoá.
    Trả về None nếu ảnh vốn đã được cắt."""
    arr = np.array(Image.open(io.BytesIO(data)))
    if arr.shape != mask.shape:
        raise ValueError(f'Ảnh {arr.shape} khác lưới web {mask.shape}')
    if not (arr[~mask] != 0).any():
        return None
    arr = arr.copy()
    arr[~mask] = 0
    buf = io.BytesIO()
    Image.fromarray(arr.astype('uint8')).save(buf, format='PNG', optimize=True)
    return buf.getvalue()


# =====================================================================
# 5. ẢNH PNG 8-BIT CHO WEB (đọc từ overview 4x của COG ≈ 120 m)
# =====================================================================
class WebGrid:
    """Lưới ảnh hiển thị chung (EPSG:3857, ~120 m) cho mọi ảnh trên web."""

    def __init__(self, src_crs, src_bounds, src_width, src_height, res=config.WEB_RES):
        t, w, h = calculate_default_transform(src_crs, 'EPSG:3857', src_width, src_height, *src_bounds, resolution=res)
        self.transform, self.width, self.height = t, w, h
        west, south, east, north = transform_bounds('EPSG:3857', 'EPSG:4326', t.c, t.f + t.e * h, t.c + t.a * w, t.f)
        self.bounds = [round(west, 6), round(south, 6), round(east, 6), round(north, 6)]

    def as_dict(self):
        return {'width': self.width, 'height': self.height, 'bounds': self.bounds}

    def clip_mask(self):
        return clip_mask(self.transform, (self.height, self.width))


def best_overview_level(path, target_res):
    """Chọn mức overview (kim tự tháp) có độ phân giải gần nhất nhưng không thô hơn target_res."""
    with rasterio.open(path) as src:
        base = abs(src.res[0])
        factors = src.overviews(1)
    level = None
    for i, f in enumerate(factors):
        if base * f <= target_res * 1.001:
            level = i
    return level


def web_png_bytes(path, grid: WebGrid, index, mask=None):
    """mask: mặt nạ TP.HCM trên lưới web (grid.clip_mask()); ô ngoài mặt nạ = không có dữ liệu."""
    lo, hi = config.ENCODE_RANGE[index]
    level = best_overview_level(path, config.WEB_RES)
    kw = {'overview_level': level} if level is not None else {}
    with rasterio.open(path, **kw) as src:
        arr = read_float(src)
        dst = np.full((grid.height, grid.width), np.nan, dtype='float32')
        reproject(arr, dst, src_transform=src.transform, src_crs=src.crs, dst_transform=grid.transform,
                  dst_crs='EPSG:3857', resampling=Resampling.average, src_nodata=np.nan, dst_nodata=np.nan)
    enc = np.zeros(dst.shape, dtype='uint8')
    good = np.isfinite(dst)
    if mask is not None:
        good &= mask
    enc[good] = np.clip(np.round((dst[good] - lo) / (hi - lo) * 254) + 1, 1, 255).astype('uint8')
    buf = io.BytesIO()
    Image.fromarray(enc, mode='L').save(buf, format='PNG', optimize=True)
    return buf.getvalue()


# =====================================================================
# 6. TILE XYZ (kim tự tháp phục vụ WebGIS) + TRUY VẤN ĐIỂM / VÙNG
# =====================================================================
def tile_bounds(z, x, y):
    size = 2 * WEB_MERCATOR_HALF / (2 ** z)
    minx = -WEB_MERCATOR_HALF + x * size
    maxy = WEB_MERCATOR_HALF - y * size
    return minx, maxy - size, minx + size, maxy


def palette_lut(colors, n=256):
    """Bảng tra màu n mức từ danh sách màu HEX."""
    rgb = np.array([[int(c[i:i + 2], 16) for i in (0, 2, 4)] for c in colors], dtype='float64')
    pos = np.linspace(0, 1, len(rgb))
    t = np.linspace(0, 1, n)
    return np.stack([np.interp(t, pos, rgb[:, k]) for k in range(3)], axis=1).astype('uint8')


def render_tile(path, z, x, y, vmin, vmax, colors, size=256):
    """Cắt 1 tile 256x256 từ COG: chọn mức overview phù hợp, chỉ đọc cửa sổ cần thiết."""
    tb = tile_bounds(z, x, y)
    res = (tb[2] - tb[0]) / size
    level = best_overview_level(path, res)
    kw = {'overview_level': level} if level is not None else {}
    with rasterio.open(path, **kw) as src:
        ub = transform_bounds('EPSG:3857', src.crs, *tb, densify_pts=21)
        try:
            win = window_from_bounds(*ub, transform=src.transform)
            win = Window(math.floor(win.col_off) - 2, math.floor(win.row_off) - 2,
                         math.ceil(win.width) + 4, math.ceil(win.height) + 4)
            win = win.intersection(Window(0, 0, src.width, src.height))
        except WindowError:
            return None
        if win.width < 1 or win.height < 1:
            return None
        arr = read_float(src, window=win)
        if not np.isfinite(arr).any():
            return None
        dst = np.full((size, size), np.nan, dtype='float32')
        tile_tr = transform_from_bounds(*tb, size, size)
        reproject(arr, dst, src_transform=src.window_transform(win), src_crs=src.crs,
                  dst_transform=tile_tr, dst_crs='EPSG:3857',
                  resampling=Resampling.nearest, src_nodata=np.nan, dst_nodata=np.nan)
    inside = clip_mask(tile_tr, (size, size))
    if inside is None:
        return None
    good = np.isfinite(dst) & inside
    if not good.any():
        return None
    lut = palette_lut(colors)
    t = np.clip(np.round((dst - vmin) / (vmax - vmin) * 255), 0, 255)
    t[~good] = 0
    rgba = np.zeros((size, size, 4), dtype='uint8')
    rgba[..., :3] = lut[t.astype('int32')]
    rgba[..., 3] = np.where(good, 235, 0)
    buf = io.BytesIO()
    Image.fromarray(rgba, mode='RGBA').save(buf, format='PNG', compress_level=6)
    return buf.getvalue()


def read_point(path, x, y):
    """Đọc 1 pixel tại toạ độ (hệ toạ độ của ảnh) – chỉ giải nén 1 khối 256x256 chứa điểm đó."""
    with rasterio.open(path) as src:
        row, col = src.index(x, y)
        if not (0 <= row < src.height and 0 <= col < src.width):
            return None
        v = float(src.read(1, window=Window(col, row, 1, 1))[0, 0])
        if (src.nodata is not None and v == src.nodata) or not math.isfinite(v):
            return None
        return v


def read_region(path, geom, bounds):
    """Thống kê pixel trong một vùng (geom, bounds ở hệ toạ độ ảnh) – chỉ đọc cửa sổ bao vùng."""
    with rasterio.open(path) as src:
        try:
            win = window_from_bounds(*bounds, transform=src.transform)
            win = Window(math.floor(win.col_off), math.floor(win.row_off), math.ceil(win.width) + 1,
                         math.ceil(win.height) + 1).intersection(Window(0, 0, src.width, src.height))
        except WindowError:
            return None
        arr = read_float(src, window=win)
        mask = rasterize([(geom, 1)], out_shape=arr.shape, transform=src.window_transform(win), fill=0, dtype='uint8')
    inside = mask == 1
    vals = arr[inside & np.isfinite(arr)]
    total = int(inside.sum())
    if not vals.size:
        return {'count': 0, 'total': total, 'coverage': 0.0, 'mean': None, 'std': None, 'min': None, 'max': None,
                'window': [int(win.width), int(win.height)]}
    return {'count': int(vals.size), 'total': total, 'coverage': vals.size / max(total, 1),
            'mean': float(vals.mean()), 'std': float(vals.std()), 'min': float(vals.min()), 'max': float(vals.max()),
            'window': [int(win.width), int(win.height)]}
