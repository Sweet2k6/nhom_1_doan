"""
PIPELINE DỮ LIỆU GEO BIG DATA
=============================
    GeoTIFF (GEE)  --cog-->  Object Storage (COG)  --fill-->  tháng thiếu (nội suy, gắn nhãn)
                   --db--->  PostgreSQL/PostGIS (metadata + chuỗi thống kê phân vùng theo năm)
                   --web-->  bản chụp tĩnh data/ (chế độ offline / GitHub Pages)

Cách chạy (trong thư mục dự án):
    python -m backend.pipeline all  --input "D:/data tiff"    # chạy toàn bộ
    python -m backend.pipeline cog  --input "D:/data tiff"    # 1. chuẩn hoá COG -> object storage
    python -m backend.pipeline fill                           # 2. lấp tháng thiếu + kiểm định chéo
    python -m backend.pipeline db                             # 3. nạp PostgreSQL/PostGIS
    python -m backend.pipeline web                            # 4. xuất dữ liệu tĩnh cho web
    python -m backend.pipeline clip                           # cắt lại ảnh web theo ranh giới TP.HCM + xuất web
Thêm --force để làm lại từ đầu.
"""
import argparse
import datetime
import hashlib
import json
import os
import shutil
import sys
import time

import numpy as np
import rasterio

from . import config, raster
from .store import ObjectStore

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

GAPFILL_VERSION = 'v3'
PARTIAL_LIMIT = 0.90     # tháng ảnh thật phủ < 90 % TP.HCM (mây che một phần) -> lấp chỗ mây bằng nội suy, giữ pixel thật
RAW_PREFIX = 'cog_raw'   # bản gốc (chưa lấp) của tháng ảnh thật bị mây che một phần


def raw_key(idx, ym):
    return config.cog_key(idx, ym).replace('cog/', RAW_PREFIX + '/', 1)
CV_FOLDS = 4                                   # kiểm định chéo K-fold trên toàn bộ tháng ảnh thật
TAU_GRID = [0.25, 0.5, 1, 2, 3, 6, 12, None]   # các hằng số suy giảm (tháng) thử khi kiểm định chéo; None = không suy giảm
MIN_VALID_RAW = 0.01     # ảnh gốc có < 1% pixel hợp lệ trên toàn khung -> coi như không có ảnh


def _log(msg):
    print(f'[{datetime.datetime.now():%H:%M:%S}] {msg}', flush=True)


def source_of(path):
    with rasterio.open(path) as d:
        return d.tags().get('SOURCE'), d.tags()


# =====================================================================
# BƯỚC 1: GeoTIFF -> COG trong Object Storage
# =====================================================================
def step_cog(input_dir=config.RAW_TIFF_DIR, force=False, log=_log):
    store = ObjectStore()
    raws = raster.find_raw_rasters(input_dir)
    if not raws:
        raise SystemExit(f'Không tìm thấy ảnh dạng LST_HCMC_YYYY_MM.tif trong "{input_dir}"')
    for k, v in raws.items():
        log(f'{k}: {len(v)} ảnh gốc ({next(iter(v))} -> {list(v)[-1]})')
    grid = None
    n_new = n_skip = 0
    t0 = time.time()
    with rasterio.Env(GDAL_CACHEMAX=512):
        for idx, months in raws.items():
            for ym, path in months.items():
                key = config.cog_key(idx, ym)
                dst = store.path(key)
                st = os.stat(path)
                sig = f'{os.path.basename(path)}|{st.st_size}|{int(st.st_mtime)}'
                with rasterio.open(path) as src:
                    g = (src.crs.to_string(), tuple(src.transform)[:6], src.width, src.height)
                    if grid is None:
                        grid = g
                    elif g != grid:
                        raise SystemExit(f'LỖI: {path} khác lưới ảnh (CRS/độ phân giải/phạm vi) so với các ảnh khác. '
                                         'Hãy xuất lại từ GEE cùng crs, scale và region.')
                    if dst.exists() and not force:
                        src_tag, tags = source_of(dst)
                        if src_tag == 'observed' and tags.get('SOURCE_SIGNATURE') == sig:
                            n_skip += 1
                            continue
                    arr = raster.read_float(src)
                    valid = float(np.isfinite(arr).mean())
                    if valid < MIN_VALID_RAW:
                        # ảnh xuất từ GEE gần như toàn mây/trống -> không coi là ảnh thật, để bước fill nội suy
                        log(f'  BỎ QUA {os.path.basename(path)}: chỉ {valid:.2%} pixel hợp lệ (mây che) -> tháng này sẽ được nội suy')
                        n_skip += 1
                        continue
                    raw_tags = src.tags()
                    sensors = raw_tags.get('SOURCE_SENSORS', 'Landsat 8/9')     # ảnh tải bổ sung ghi rõ vệ tinh dùng
                    tags = {
                        'INDEX': idx, 'ACQ_MONTH': ym, 'SOURCE': 'observed',
                        'SOURCE_FILE': os.path.basename(path), 'SOURCE_SIGNATURE': sig,
                        'UNIT': config.UNITS[idx] or '-', 'DESCRIPTION': config.DESCRIPTIONS[idx],
                        'PRODUCER': f'GEO BIG DATA pipeline - {sensors} (Google Earth Engine)',
                        'SOURCE_SENSORS': sensors,
                    }
                    for k in ('N_LANDSAT_SCENES', 'N_SENTINEL2_SCENES', 'CLEAR_COVER_HCMC', 'GEE_PROJECT'):
                        if k in raw_tags:
                            tags[k] = raw_tags[k]
                    raster.write_cog(arr, src.crs, src.transform, dst, tags, idx)
                n_new += 1
                log(f'  COG {key}  ({dst.stat().st_size / 1e6:.1f} MB)')
    log(f'Xong bước COG: {n_new} ảnh mới, {n_skip} ảnh không đổi ({time.time() - t0:.0f} s)')
    return n_new


# =====================================================================
# BƯỚC 2: LẤP THÁNG THIẾU + KIỂM ĐỊNH CHÉO
# =====================================================================
def step_fill(start=config.START_MONTH, end=config.END_MONTH, force=False, validate=True, log=_log):
    store = ObjectStore()
    months = config.month_range(start, end)
    report_key = 'reports/gapfill_validation.json'
    report = json.loads(store.path(report_key).read_text(encoding='utf-8')) if store.exists(report_key) else {}
    with rasterio.Env(GDAL_CACHEMAX=1024):
        for idx in config.INDICES:
            obs, filled, partial = {}, {}, {}
            for ym in months:
                key = config.cog_key(idx, ym)
                if store.exists(key):
                    src_tag, tags = source_of(store.path(key))
                    if src_tag == 'observed':
                        # tháng đã lấp chỗ mây: dùng BẢN GỐC làm quan sát (không lấy pixel nội suy làm ảnh thật)
                        rk = tags.get('RAW_KEY')
                        obs[ym] = store.path(rk) if rk and store.exists(rk) else store.path(key)
                        cover = tags.get('CLEAR_COVER_HCMC')
                        if cover is not None and float(cover) < PARTIAL_LIMIT:
                            partial[ym] = tags.get('FILL_SIGNATURE')
                    else:
                        filled[ym] = tags.get('FILL_SIGNATURE')
            if len(obs) < 3:
                log(f'{idx}: chỉ có {len(obs)} ảnh thật – không đủ để nội suy, bỏ qua')
                continue
            missing = [ym for ym in months if ym not in obs]
            sig = hashlib.sha1(f'{",".join(sorted(obs))}|{start}|{end}|{GAPFILL_VERSION}'.encode()).hexdigest()[:16]
            if not missing and not partial:
                log(f'{idx}: đủ {len(months)}/{len(months)} tháng ảnh thật – không cần nội suy')
                continue
            if (not force and all(filled.get(ym) == sig for ym in missing) and all(v == sig for v in partial.values())
                    and idx in report):
                log(f'{idx}: {len(missing)} tháng nội suy + {len(partial)} tháng lấp chỗ mây đã cập nhật – bỏ qua')
                continue
            log(f'{idx}: {len(obs)} tháng ảnh thật ({len(partial)} tháng mây che một phần), cần nội suy {len(missing)} tháng …')
            report[idx] = _fill_index(store, idx, obs, missing, sig, validate, log, partial=sorted(partial))
            store.put_bytes(report_key, json.dumps(report, ensure_ascii=False, indent=1).encode('utf-8'))
    return report


def _fill_index(store, idx, obs_paths, missing, sig, validate, log, partial=()):
    t0 = time.time()
    obs_months = sorted(obs_paths)
    paths = [obs_paths[ym] for ym in obs_months]
    obs_t = [raster.month_number(ym) for ym in obs_months]
    targets = [raster.month_number(ym) for ym in missing]
    part_t = [raster.month_number(ym) for ym in partial]
    pos_of = {t: k for k, t in enumerate(obs_t)}
    tmpdir = store.tmp_dir() / f'fill_{idx}'
    if tmpdir.exists():
        shutil.rmtree(tmpdir)
    tmpdir.mkdir(parents=True)

    srcs = [rasterio.open(p) for p in paths]
    ref = srcs[0]
    H, W = ref.height, ref.width
    wins = list(raster.row_windows(H, W, 128))
    mode, tau = 'clim_anom', config.GAPFILL_TAU
    res = {'observed': len(obs_t), 'gap_filled': len(targets), 'validation': {}, 'search': {}}
    try:
        # ---- LƯỢT 1: kiểm định chéo K-fold -> chọn phương pháp + tau ----
        # Chia các tháng ảnh thật thành K nhóm xen kẽ theo thời gian; lần lượt giấu từng nhóm,
        # nội suy lại từ các tháng còn lại rồi so sánh từng pixel (lấy mẫu 1/4 số khối ảnh).
        if validate:
            K = CV_FOLDS
            configs = [('linear', None), ('clim', None)] + [('clim_anom', tv) for tv in TAU_GRID]
            acc = {c: raster.ErrAcc() for c in configs}
            pos = {t: k for k, t in enumerate(obs_t)}
            folds = [[t for j, t in enumerate(obs_t) if j % K == f] for f in range(K)]
            log(f'  kiểm định chéo {K}-fold trên {len(obs_t)} tháng ảnh thật, thử {len(configs)} cấu hình …')
            for bi, win in enumerate(wins):
                if bi % 4 != 1:
                    continue
                stack = np.stack([raster.read_float(s, window=win) for s in srcs])
                for hold in folds:
                    keep = [k for k, t in enumerate(obs_t) if t not in set(hold)]
                    sub, sub_t = stack[keep], [obs_t[k] for k in keep]
                    clim = raster.climatology(sub, [t % 12 for t in sub_t])
                    for m, tv in configs:
                        for t, est in raster.gapfill_block(sub, sub_t, hold, idx, mode=m, tau=tv, clim=clim):
                            acc[(m, tv)].add(est, stack[pos[t]])
            results = {c: a.result() for c, a in acc.items() if a.n}
            if results:
                res['search'] = {f'{m}' + ('' if m != 'clim_anom' else f'(tau={"inf" if tv is None else tv})'): round(r['rmse'], 5)
                                 for (m, tv), r in results.items()}
                mode, tau = min(results, key=lambda c: results[c]['rmse'])
                anom = {tv: results[('clim_anom', tv)] for tv in TAU_GRID if ('clim_anom', tv) in results}
                best_tau = min(anom, key=lambda tv: anom[tv]['rmse'])
                res['validation'] = {'clim_anom': {**anom[best_tau], 'tau': best_tau},
                                     'linear': results[('linear', None)], 'clim': results[('clim', None)]}
                res['chosen'] = mode
                ch = res['validation'][mode]
                log(f'  {idx}: RMSE  tuyến tính {results[("linear", None)]["rmse"]:.3f} · khí hậu tháng {results[("clim", None)]["rmse"]:.3f}'
                    f' · dị thường suy giảm (tau={"∞" if best_tau is None else best_tau}) {anom[best_tau]["rmse"]:.3f}')
                log(f'  {idx}: CHỌN {mode}  (RMSE {ch["rmse"]:.3f}, MAE {ch["mae"]:.3f}, r {ch["r"]:.3f})')
                if mode == 'clim_anom':
                    tau = best_tau
        res['chosen'] = mode
        res['tau'] = tau if mode == 'clim_anom' else None
        res['method'] = {'linear': 'linear-interpolation', 'clim': 'monthly-climatology',
                         'clim_anom': f'climatology+damped-anomaly(tau={"inf" if tau is None else tau})'}[mode]

        # ---- LƯỢT 2: nội suy toàn bộ ảnh bằng phương pháp đã chọn ----
        writers = {t: rasterio.open(tmpdir / f'{raster.ym_of(t)}.tif', 'w', driver='GTiff', width=W, height=H, count=1,
                                    dtype='float32', crs=ref.crs, transform=ref.transform) for t in targets + part_t}
        n_real = {t: 0 for t in part_t}
        n_all = {t: 0 for t in part_t}
        try:
            for bi, win in enumerate(wins):
                stack = np.stack([raster.read_float(s, window=win) for s in srcs])
                # tháng mây che một phần cũng là "đích": gapfill_block ước lượng mỗi tháng chỉ từ các tháng KHÁC
                # (lượt xuôi lấy giá trị trước khi gặp tháng đó, lượt ngược sau khi qua) -> giữ pixel thật, lấp pixel mây
                for t, est in raster.gapfill_block(stack, obs_t, targets + part_t, idx, mode=mode, tau=tau):
                    if t in n_real:
                        real = stack[pos_of[t]]
                        ok = np.isfinite(real)
                        est = np.where(ok, real, est).astype('float32')
                        n_real[t] += int(ok.sum())
                        n_all[t] += int(np.isfinite(est).sum())
                    writers[t].write(est, 1, window=win)
                if bi % 6 == 0 or bi == len(wins) - 1:
                    log(f'  {idx}: khối {bi + 1}/{len(wins)}')
        finally:
            for w in writers.values():
                w.close()
    finally:
        for s in srcs:
            s.close()

    # tháng ảnh thật bị mây che một phần: cất bản gốc sang cog_raw/, ảnh chính = pixel thật + pixel mây đã lấp
    for t in part_t:
        ym = raster.ym_of(t)
        key, rk = config.cog_key(idx, ym), raw_key(idx, ym)
        main = store.path(key)
        _, mtags = source_of(main)
        if not mtags.get('RAW_KEY'):
            store.path(rk).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(main, store.path(rk))
        with rasterio.open(tmpdir / f'{ym}.tif') as s:
            arr = raster.read_float(s)
            crs, tr = s.crs, s.transform
        frac = n_real[t] / max(n_all[t], 1)
        tags = {k: v for k, v in mtags.items() if k != 'AREA_OR_POINT'}
        tags.update({'SOURCE': 'observed', 'RAW_KEY': rk, 'FILL_SIGNATURE': sig, 'OBSERVED_FRACTION': round(frac, 4),
                     'CLOUD_FILL_METHOD': res['method']})
        raster.write_cog(arr, crs, tr, main, tags, idx)
        os.remove(tmpdir / f'{ym}.tif')
        log(f'  {idx} {ym}: ảnh thật {frac:.0%} diện tích, phần mây che lấp bằng nội suy')

    # chuyển ảnh nội suy sang COG + gắn nhãn nguồn
    obs_sorted = sorted(obs_t)
    for t in targets:
        ym = raster.ym_of(t)
        prev = max([o for o in obs_sorted if o < t], default=None)
        nxt = min([o for o in obs_sorted if o > t], default=None)
        with rasterio.open(tmpdir / f'{ym}.tif') as s:
            arr = raster.read_float(s)
            crs, tr = s.crs, s.transform
        tags = {
            'INDEX': idx, 'ACQ_MONTH': ym, 'SOURCE': 'gap_filled', 'METHOD': res['method'],
            'FILL_SIGNATURE': sig, 'PREV_OBSERVED': raster.ym_of(prev) if prev is not None else '-',
            'NEXT_OBSERVED': raster.ym_of(nxt) if nxt is not None else '-', 'N_OBSERVED_USED': len(obs_t),
            'UNIT': config.UNITS[idx] or '-', 'DESCRIPTION': config.DESCRIPTIONS[idx],
            'PRODUCER': 'GEO BIG DATA pipeline - gap-filling',
        }
        raster.write_cog(arr, crs, tr, store.path(config.cog_key(idx, ym)), tags, idx)
        os.remove(tmpdir / f'{ym}.tif')
    shutil.rmtree(tmpdir, ignore_errors=True)
    log(f'  {idx}: đã tạo {len(targets)} ảnh COG nội suy ({time.time() - t0:.0f} s)')
    return res


# =====================================================================
# ĐIỀU PHỐI
# =====================================================================
def main(argv=None):
    ap = argparse.ArgumentParser(description='Pipeline dữ liệu GEO BIG DATA (COG -> PostGIS -> WebGIS)')
    ap.add_argument('step', choices=['cog', 'fill', 'db', 'web', 'all', 'clip'])
    ap.add_argument('--input', default=config.RAW_TIFF_DIR, help='Thư mục ảnh GeoTIFF gốc (quét đệ quy)')
    ap.add_argument('--end', default=config.END_MONTH, help='Tháng cuối của chuỗi (YYYY-MM)')
    ap.add_argument('--force', action='store_true', help='Làm lại kể cả khi dữ liệu không đổi')
    ap.add_argument('--no-validate', action='store_true', help='Bỏ qua kiểm định chéo khi nội suy')
    a = ap.parse_args(argv)
    t0 = time.time()
    if a.step in ('cog', 'all'):
        step_cog(a.input, a.force)
    if a.step in ('fill', 'all'):
        step_fill(end=a.end, force=a.force, validate=not a.no_validate)
    if a.step in ('db', 'all'):
        from . import loader
        loader.step_db(end=a.end, force=a.force, log=_log)
    if a.step == 'clip':
        from . import loader
        loader.clip_web_pngs(log=_log)
    if a.step in ('web', 'all', 'clip'):
        from . import loader
        loader.step_web(log=_log)
    _log(f'HOÀN TẤT ({time.time() - t0:.0f} s)')


if __name__ == '__main__':
    main()
