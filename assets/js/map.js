/* =====================================================================
   MÔ HÌNH DỮ LIỆU THEO THỜI GIAN + BẢN ĐỒ 2D (MapLibre GL)
   ===================================================================== */

// ---------- Nạp dữ liệu (kiểm tra hết rồi mới thay, file lỗi không làm hỏng dữ liệu đang dùng) ----------
function applyData(d, w) {
    const wards = w || WARDS;
    if (!d || !d.series || !Array.isArray(d.wards) || !d.indices) throw new Error('File dữ liệu không đúng định dạng (thiếu series/wards/indices).');
    if (d.wards.length !== wards.features.length) throw new Error(`Số phường trong dữ liệu (${d.wards.length}) khác ranh giới (${wards.features.length}).`);
    for (const k of IDX) for (const m of d.indices[k]?.months || [])
        if (!d.series[k]?.[m]?.mean || d.series[k][m].mean.length !== d.wards.length) throw new Error(`Thiếu/sai số liệu ${k} tháng ${m}.`);
    WARDS = wards;
    DATA = d;
    N = WARDS.features.length;
    pxToken++;
    for (const k of IDX) {
        if (!DATA.indices[k]) DATA.indices[k] = { months: [], files: {} };
        DATA.indices[k].sources = DATA.indices[k].sources || {};
    }
    META = WARDS.features.map((f, i) => {
        const p = f.properties;
        let x0 = 999, y0 = 999, x1 = -999, y1 = -999;
        const walk = c => { if (typeof c[0] === 'number') { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); y0 = Math.min(y0, c[1]); y1 = Math.max(y1, c[1]); } else c.forEach(walk); };
        walk(f.geometry.coordinates);
        return { i, ...p, name: `${p.loai} ${p.ten_xa}`, bbox: [x0, y0, x1, y1], c: [(x0 + x1) / 2, (y0 + y1) / 2], key: fold(`${p.loai} ${p.ten_xa}`), nkey: fold(p.ten_xa) };
    });
    META.forEach(m => m.lp = labelPoint(m.i));
    if (typeof D3 !== 'undefined' && D3.overlay) D3.build();
    ALL_MONTHS = [...new Set(IDX.flatMap(k => DATA.indices[k]?.months || []))].sort();
    if (!S.from || !ALL_MONTHS.includes(S.from)) S.from = ALL_MONTHS[0];
    if (!S.to || !ALL_MONTHS.includes(S.to)) S.to = ALL_MONTHS[ALL_MONTHS.length - 1];
    valCache.clear(); pxCache.clear(); imgCache.clear();
    wardKey = statsKey = null;
    fillMonthSelects();
    renderDataNote();
}

// ---------- Giá trị theo khung thời gian ----------
const valCache = new Map();
function availMonths(idx) {
    const ms = DATA.indices[idx]?.months || [];
    return S.obsOnly ? ms.filter(m => !isFilled(idx, m)) : ms;
}
function ctx() {
    if (S.mode === 'period' || !S.frames.length) return { type: 'period', from: S.from, to: S.to };
    const fr = S.frames[S.frameI];
    return S.mode === 'year' ? { type: 'year', year: fr, from: S.from, to: S.to } : { type: 'month', ym: fr };
}
function monthsFor(idx, c) {
    const ms = availMonths(idx);
    if (c.type === 'period') return ms.filter(m => m >= c.from && m <= c.to);
    if (c.type === 'year') return ms.filter(m => m.slice(0, 4) === c.year && m >= c.from && m <= c.to);
    if (ms.includes(c.ym)) return [c.ym];
    let best = null, bd = 99;   // chỉ số khác không có đúng tháng -> lấy tháng gần nhất (±2 tháng)
    for (const m of ms) { const d = Math.abs(monthDiff(c.ym, m)); if (d < bd) { bd = d; best = m; } }
    return bd <= 2 ? [best] : [];
}
function wardValues(idx, months) {
    const key = idx + '|' + months.join(',');
    if (valCache.has(key)) return valCache.get(key);
    const sum = new Float64Array(N), cnt = new Uint16Array(N), out = new Float64Array(N).fill(NaN);
    for (const m of months) {
        const arr = DATA.series[idx][m].mean;
        for (let i = 0; i < N; i++) { const v = arr[i]; if (v != null) { sum[i] += v; cnt[i]++; } }
    }
    for (let i = 0; i < N; i++) if (cnt[i]) out[i] = sum[i] / cnt[i];
    valCache.set(key, out);
    return out;
}
function cityMean(idx, months) {
    const v = months.map(m => DATA.series[idx][m].city?.mean).filter(x => x != null);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN;
}
function computeAll() {
    const c = ctx(), V = {}, M = {}, rank = {};
    for (const k of IDX) { M[k] = monthsFor(k, c); V[k] = wardValues(k, M[k]); }
    const anyF = IDX.some(k => S.filters[k].on);
    const match = new Int8Array(N).fill(-1);
    let nMatch = 0;
    if (anyF) for (let i = 0; i < N; i++) {
        let ok = true;
        for (const k of IDX) {
            const f = S.filters[k]; if (!f.on) continue;
            const v = V[k][i];
            if (!isFinite(v) || (f.op === '>' ? !(v > f.val) : !(v < f.val))) { ok = false; break; }
        }
        match[i] = ok ? 1 : 0; if (ok) nMatch++;
    }
    for (const k of IDX) {      // thứ hạng: LST cao->thấp, NDVI thấp->cao, TVDI cao->thấp
        const ids = [...Array(N).keys()].filter(i => isFinite(V[k][i]));
        ids.sort((a, b) => CFG[k].order === 'desc' ? V[k][b] - V[k][a] : V[k][a] - V[k][b]);
        const r = new Int16Array(N).fill(0);
        ids.forEach((i, j) => r[i] = j + 1);
        rank[k] = { r, n: ids.length };
    }
    CUR = { c, V, M, match, anyF, nMatch, rank, ver: (CUR?.ver || 0) + 1 };
    return CUR;
}
function ctxLabel(c = CUR.c, idx = S.idx) {
    const n = CUR.M[idx].length;
    if (c.type === 'period') return `Trung bình <b>${ymLabel(c.from)}–${ymLabel(c.to)}</b> (${n} tháng)`;
    if (c.type === 'year') return `Năm <b>${c.year}</b>, trung bình ${n} tháng`;
    const used = CUR.M[idx][0];
    return used && used !== c.ym ? `Tháng <b>${ymLabel(c.ym)}</b> (dùng tháng gần nhất ${ymLabel(used)})` : `Tháng <b>${ymLabel(c.ym)}</b>`;
}
const plainCtx = () => ctxLabel().replace(/<\/?b>/g, '');
// số tháng ảnh thật / nội suy trong các tháng đang dùng
function srcCount(idx = S.idx, months = CUR.M[idx]) {
    let obs = 0;
    for (const m of months) if (!isFilled(idx, m)) obs++;
    return { obs, fill: months.length - obs };
}

// =====================================================================
// BẢN ĐỒ
// =====================================================================
const ESRI = s => [`https://server.arcgisonline.com/ArcGIS/rest/services/${s}/MapServer/tile/{z}/{y}/{x}`];
// Google Maps: lyrs=m bản đồ đường phố (chữ tiếng Việt), lyrs=h chỉ lớp tên đường/địa danh
const GOOGLE = lyrs => [0, 1, 2, 3].map(i => `https://mt${i}.google.com/vt/lyrs=${lyrs}&hl=vi&gl=VN&x={x}&y={y}&z={z}`);
const BASEMAPS = {
    light: { name: 'Bản đồ trắng', base: ESRI('Canvas/World_Light_Gray_Base'), labels: ESRI('Canvas/World_Light_Gray_Reference'), maxzoom: 16, attr: 'Bản đồ nền © Esri, HERE, Garmin, © OpenStreetMap' },
    google: { name: 'Google Maps', base: GOOGLE('m'), labels: null, maxzoom: 20, attr: 'Bản đồ nền © Google' },
    street: { name: 'Đường phố', base: ESRI('World_Street_Map'), labels: null, maxzoom: 19, attr: 'Bản đồ nền © Esri, HERE, Garmin, © OpenStreetMap' },
    topo: { name: 'Địa hình', base: ESRI('World_Topo_Map'), labels: null, maxzoom: 19, attr: 'Bản đồ nền © Esri, HERE, Garmin, © OpenStreetMap' }
};
const EMPTY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const HOME_BOUNDS = [[106.33, 10.33], [107.6, 11.52]];
const PAGE_BASE = location.href.replace(/[?#].*$/, '').replace(/[^/]*$/, '');

const mapBg = () => THEME.dark ? '#19211f' : '#e6eae8';
const map = new maplibregl.Map({
    container: 'map',
    style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': mapBg() } }] },
    center: [106.9, 12.4], zoom: 5.4, maxPitch: 75,
    preserveDrawingBuffer: true, antialias: true, attributionControl: { compact: true }, dragRotate: false,
    renderWorldCopies: false, fadeDuration: 200
});
map.touchZoomRotate.disableRotation();
map.addControl(new maplibregl.ScaleControl({ maxWidth: 120, unit: 'metric' }), 'bottom-right');
const mapLoaded = new Promise(r => map.on('load', r));

function addBasemap(key) {
    const b = BASEMAPS[key] || BASEMAPS.light;
    const before = map.getLayer('px-a') ? 'px-a' : undefined;
    for (const id of ['base', 'labels']) { if (map.getLayer(id)) map.removeLayer(id); if (map.getSource(id)) map.removeSource(id); }
    map.addSource('base', { type: 'raster', tiles: b.base, tileSize: 256, attribution: b.attr, maxzoom: b.maxzoom });
    map.addLayer({ id: 'base', type: 'raster', source: 'base', paint: { 'raster-fade-duration': 250, ...basePaint() } }, before);
    if (b.labels) {
        map.addSource('labels', { type: 'raster', tiles: b.labels, tileSize: 256, maxzoom: b.maxzoom });
        map.addLayer({ id: 'labels', type: 'raster', source: 'labels', paint: { 'raster-opacity': 0.95 }, layout: { visibility: labelsVisible() ? 'visible' : 'none' } });
    }
}
const labelsVisible = () => S.labels && S.view !== '3D';
function applyLabels() { if (map.getLayer('labels')) map.setLayoutProperty('labels', 'visibility', labelsVisible() ? 'visible' : 'none'); }
// Ở chế độ 3D làm nhạt bản đồ nền để các khối phường nổi bật; giao diện tối: hạ độ sáng nền để không chói
function basePaint() {
    const d3 = S.view === '3D', dk = THEME.dark;
    return { 'raster-saturation': d3 ? -0.65 : (dk ? -0.35 : 0), 'raster-brightness-max': d3 ? (dk ? 0.5 : 0.84) : (dk ? 0.62 : 1), 'raster-contrast': d3 ? -0.1 : (dk ? -0.05 : 0) };
}
// màu viền / nét theo giao diện sáng-tối
const inkRGB = () => THEME.dark ? '#e5ebe9' : '#1d2725';
function applyThemeToMap() {
    if (!map.getLayer('bg')) return;
    map.setPaintProperty('bg', 'background-color', mapBg());
    applyBasePaint();
    if (map.getLayer('province-line')) map.setPaintProperty('province-line', 'line-color', inkRGB());
    if (map.getLayer('graticule')) map.setPaintProperty('graticule', 'line-color', THEME.dark ? '#8f9c98' : '#3e4b48');
    if (map.getLayer('ward-sel')) map.setPaintProperty('ward-sel', 'line-color', inkRGB());
    if (map.getLayer('ward-line')) applyLayerPaint();
}
function applyBasePaint() {
    if (!map.getLayer('base')) return;
    for (const [k, v] of Object.entries(basePaint())) map.setPaintProperty('base', k, v);
}

function overlayCoords() {
    const [w, s, e, n] = DATA.overlay.bounds;
    return [[w, n], [e, n], [e, s], [w, s]];
}

function setupLayers() {
    addBasemap(S.basemap);
    const hasPx = !!DATA.overlay;
    const beforeLabels = () => map.getLayer('labels') ? 'labels' : undefined;
    for (const id of ['px-a', 'px-b']) {
        map.addSource(id, { type: 'image', url: EMPTY_PNG, coordinates: hasPx ? overlayCoords() : [[106, 11], [107, 11], [107, 10], [106, 10]] });
        map.addLayer({ id, type: 'raster', source: id, paint: { 'raster-opacity': 0, 'raster-opacity-transition': { duration: 550 }, 'raster-resampling': pxResampling(), 'raster-fade-duration': 0 } }, beforeLabels());
    }
    // tile XYZ cắt trực tiếp từ COG (máy chủ API) – hiện khi phóng to ở chế độ từng tháng
    map.addSource('cog-tiles', { type: 'raster', tiles: [EMPTY_PNG], tileSize: 256, minzoom: 10, maxzoom: 16 });
    map.addLayer({ id: 'cog-tiles', type: 'raster', source: 'cog-tiles', minzoom: 11, layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.95, 'raster-resampling': 'nearest', 'raster-fade-duration': 200 } }, beforeLabels());

    map.addSource('wards', { type: 'geojson', data: WARDS, promoteId: 'idx' });
    map.addLayer({
        id: 'ward-fill', type: 'fill', source: 'wards',
        paint: { 'fill-color': ['to-color', ['coalesce', ['feature-state', 'c'], '#e2e8f0']], 'fill-opacity': wardFillOpacity(), 'fill-opacity-transition': { duration: 500 } }
    }, beforeLabels());
    map.addLayer({ id: 'ward-line', type: 'line', source: 'wards', paint: wardLinePaint() }, beforeLabels());
    map.addLayer({ id: 'ward-sel-glow', type: 'line', source: 'wards', filter: ['==', ['get', 'idx'], -1], paint: { 'line-color': CFG[S.idx].color, 'line-width': 10, 'line-blur': 7, 'line-opacity': 0.6 } });
    map.addLayer({ id: 'ward-sel', type: 'line', source: 'wards', filter: ['==', ['get', 'idx'], -1], paint: { 'line-color': inkRGB(), 'line-width': 2.6 } });
    if (PROVINCE) {
        map.addSource('province', { type: 'geojson', data: PROVINCE });
        map.addLayer({ id: 'province-line', type: 'line', source: 'province', paint: { 'line-color': inkRGB(), 'line-width': 1.8, 'line-opacity': 0.85 } });
    }
    map.addSource('graticule', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
    map.addLayer({ id: 'graticule', type: 'line', source: 'graticule', layout: { visibility: 'none' }, paint: { 'line-color': '#334155', 'line-width': 0.7, 'line-opacity': 0.45, 'line-dasharray': [3, 3] } });
    bindMapEvents();
}

function wardFillOpacity() {
    if (S.view === '3D') return 0;
    // Pixel: phường không thoả ngưỡng phủ xám; phường khác gần như trong suốt (vẫn bắt sự kiện chuột)
    if (S.layer === 'pixel') return ['case', ['==', ['feature-state', 'm'], 0], 0.78, 0.001];
    return ['case', ['==', ['feature-state', 'm'], 0], 0.45, 0.84];
}
function wardLinePaint() {
    const pixel = S.layer === 'pixel', dk = THEME.dark;
    const thin = pixel ? (dk ? 'rgba(229,235,233,0.4)' : 'rgba(29,39,37,0.45)') : (dk ? 'rgba(17,24,22,0.75)' : 'rgba(255,255,255,0.9)');
    return {
        'line-color': ['case', ['boolean', ['feature-state', 'hover'], false], inkRGB(), ['==', ['feature-state', 'm'], 1], dk ? '#5ab4bd' : '#0d6e78', thin],
        'line-width': ['case', ['boolean', ['feature-state', 'hover'], false], 2.6, ['==', ['feature-state', 'm'], 1], 1.8, 0.6]
    };
}
// ô ảnh 120 m: nhìn xa thì nội suy mượt, phóng gần thì giữ ô vuông rõ nét
const pxResampling = () => map.getZoom() < 10.5 ? 'linear' : 'nearest';
function applyLayerPaint() {
    map.setPaintProperty('ward-fill', 'fill-opacity', wardFillOpacity());
    const p = wardLinePaint();
    map.setPaintProperty('ward-line', 'line-color', p['line-color']);
    map.setPaintProperty('ward-line', 'line-width', p['line-width']);
    const show2d = S.view === '2D' ? 'visible' : 'none';
    for (const id of ['ward-line', 'ward-sel', 'ward-sel-glow']) map.setLayoutProperty(id, 'visibility', show2d);
    map.setPaintProperty('ward-sel-glow', 'line-color', CFG[S.idx].color);
}

// ---------- Tween màu + chiều cao (chuyển cảnh mượt cho cả 2D và 3D) ----------
const TW = { cur: null, from: null, to: null, delay: null, t0: 0, dur: 0, raf: 0, last: [] };
const HMAX = 4200;   // chiều cao khối 3D tối đa (m)
function tweenTo(rgb, h, dur, delay = null) {
    if (!TW.cur) {
        TW.cur = { rgb: new Float32Array(N * 3).fill(240), h: new Float32Array(N) };
        TW.last = new Array(N).fill('');
    }
    TW.from = { rgb: TW.cur.rgb.slice(), h: TW.cur.h.slice() };
    TW.to = { rgb, h }; TW.dur = Math.max(dur, 1); TW.delay = delay; TW.t0 = performance.now();
    if (!TW.raf) TW.raf = requestAnimationFrame(tweenStep);
}
function tweenStep(now) {
    let done = true;
    for (let i = 0; i < N; i++) {
        const d = TW.delay ? TW.delay[i] : 0;
        const p = clamp((now - TW.t0 - d) / TW.dur, 0, 1);
        if (p < 1) done = false;
        const e = easeInOut(p);
        for (let k = 0; k < 3; k++) TW.cur.rgb[i * 3 + k] = TW.from.rgb[i * 3 + k] + (TW.to.rgb[i * 3 + k] - TW.from.rgb[i * 3 + k]) * e;
        TW.cur.h[i] = TW.from.h[i] + (TW.to.h[i] - TW.from.h[i]) * e;
        const c = `rgb(${TW.cur.rgb[i * 3] | 0},${TW.cur.rgb[i * 3 + 1] | 0},${TW.cur.rgb[i * 3 + 2] | 0})`;
        if (c !== TW.last[i]) { TW.last[i] = c; map.setFeatureState({ source: 'wards', id: i }, { c }); }
    }
    D3.update();
    TW.raf = done ? 0 : requestAnimationFrame(tweenStep);
}

const NODATA_RGB = [200, 207, 204], FADE_RGB = [228, 232, 230];
function updateWardStyle(dur = 600, wave = false) {
    const V = CUR.V[S.idx], c = CFG[S.idx];
    const rgb = new Float32Array(N * 3), h = new Float32Array(N);
    const d3 = S.view === '3D', focus = d3 && S.selected != null;
    // nổi khối: chiều cao có thể theo chỉ số khác với màu (ví dụ màu = nhiệt độ, cao = độ phủ xanh)
    const hk = S.d3.h === 'same' ? S.idx : S.d3.h, HV = CUR.V[hk], hc = CFG[hk], hmax = HMAX * S.d3.exag;
    for (let i = 0; i < N; i++) {
        let col = colorAt(S.idx, V[i]), hh = 0;
        if (!col) col = NODATA_RGB;
        if (d3 && isFinite(HV[i])) hh = (0.06 + clamp((HV[i] - hc.min) / (hc.max - hc.min), 0, 1)) * hmax;
        if (CUR.match[i] === 0) { col = mix(col, FADE_RGB, 0.72); hh *= 0.12; }
        if (focus && i !== S.selected) col = mix(col, THEME.dark ? [28, 37, 35] : FADE_RGB, 0.3);    // 3D: làm nhạt các phường khác để phường đang chọn nổi bật
        rgb.set(col, i * 3); h[i] = hh;
        map.setFeatureState({ source: 'wards', id: i }, { m: CUR.match[i] });
    }
    let delay = null;
    if (wave) {
        const xs = META.map(m => m.c[0] + m.c[1] * 0.6);
        const lo = Math.min(...xs), hi = Math.max(...xs);
        delay = xs.map(x => (x - lo) / (hi - lo) * 1100);
    }
    tweenTo(rgb, h, dur, delay);
}

// ---------- Lớp ảnh pixel (giải mã PNG 8-bit -> giá trị thật) ----------
const imgCache = new Map(), pxCache = new Map();
let pxFront = 'px-a', pxToken = 0;
const pxUrls = { 'px-a': null, 'px-b': null };
function lruSet(m, k, v, max) { m.set(k, v); while (m.size > max) m.delete(m.keys().next().value); }

async function decodePng(idx, ym) {
    const key = idx + '|' + ym;
    if (imgCache.has(key)) return imgCache.get(key);
    const file = DATA.indices[idx].files?.[ym];
    if (!file) throw new Error(`Không có ảnh ${idx} ${ym}`);
    const data = DATA;
    const src = file + (file.includes('?') ? '&' : '?') + 'v=' + encodeURIComponent((DATA.generated || '') + (DATA.png_rev ? '-' + DATA.png_rev : ''));
    const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Không tải được ' + file)); i.src = src; });
    if (data !== DATA) throw new Error('stale');
    const cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(im, 0, 0);
    const d = cx.getImageData(0, 0, cv.width, cv.height).data;
    const out = new Uint8Array(cv.width * cv.height);
    for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = d[i];
    if (data === DATA) lruSet(imgCache, key, out, 40);
    return out;
}
async function pixelValues(idx, months, tok) {
    const key = idx + '|' + months.join(',');
    if (pxCache.has(key)) return pxCache.get(key);
    const data = DATA;
    const { width: w, height: h } = DATA.overlay, n = w * h;
    const [lo, hi] = DATA.indices[idx].encode, sc = (hi - lo) / 254;
    const sum = new Float32Array(n), cnt = new Uint16Array(n);
    let k = 0;
    for (const m of months) {
        if (tok !== pxToken) throw new Error('stale');
        if (months.length > 3) busy(true, `Đang tổng hợp ảnh ${idx}: ${++k}/${months.length}`);
        const enc = await decodePng(idx, m);
        for (let i = 0; i < n; i++) { const e = enc[i]; if (e) { sum[i] += lo + (e - 1) * sc; cnt[i]++; } }
    }
    const vals = new Float32Array(n);
    for (let i = 0; i < n; i++) vals[i] = cnt[i] ? sum[i] / cnt[i] : NaN;
    if (data === DATA) lruSet(pxCache, key, vals, 8);
    return vals;
}
const pxCanvas = document.createElement('canvas');
function colorizePixels(idx, vals) {
    const { width: w, height: h } = DATA.overlay;
    pxCanvas.width = w; pxCanvas.height = h;
    const cx = pxCanvas.getContext('2d');
    const img = cx.createImageData(w, h), d = img.data;
    const c = CFG[idx];
    const L = 512, lut = new Uint8Array(L * 3);
    for (let i = 0; i < L; i++) lut.set(colorAt(idx, c.min + (c.max - c.min) * i / (L - 1)), i * 3);
    const span = c.max - c.min;
    for (let i = 0, j = 0; i < vals.length; i++, j += 4) {
        const v = vals[i];
        if (v !== v) continue;
        const t = clamp(Math.round((v - c.min) / span * (L - 1)), 0, L - 1) * 3;
        d[j] = lut[t]; d[j + 1] = lut[t + 1]; d[j + 2] = lut[t + 2]; d[j + 3] = 235;
    }
    cx.putImageData(img, 0, 0);
    return new Promise(res => pxCanvas.toBlob(b => res(URL.createObjectURL(b)), 'image/png'));
}
function waitSourceLoaded(id) {
    return new Promise(res => {
        const done = () => { clearTimeout(t); map.off('sourcedata', h); res(); };
        const h = e => { if (e.sourceId === id && e.isSourceLoaded) done(); };
        const t = setTimeout(done, 900);
        map.on('sourcedata', h);
    });
}
function busy(on, text) {
    if (text) $('#busyT').textContent = text;
    $('#busy').hidden = !on;
}
async function updatePixels() {
    const tok = ++pxToken;
    updateCogTiles();
    if (S.layer !== 'pixel' || S.view === '3D' || !DATA.overlay || !CUR.M[S.idx].length) {
        for (const id of ['px-a', 'px-b']) map.setPaintProperty(id, 'raster-opacity', 0);
        if (CUR) CUR.px = null;
        busy(false);
        return;
    }
    const months = CUR.M[S.idx];
    busy(true, `Đang xử lý ảnh pixel ${S.idx}…`);
    try {
        const vals = await pixelValues(S.idx, months, tok);
        if (tok !== pxToken) return;
        const url = await colorizePixels(S.idx, vals);
        if (tok !== pxToken) { URL.revokeObjectURL(url); return; }
        CUR.px = { vals, idx: S.idx };
        const back = pxFront === 'px-a' ? 'px-b' : 'px-a';
        const wait = waitSourceLoaded(back);
        map.getSource(back).updateImage({ url, coordinates: overlayCoords() });
        await wait;
        if (pxUrls[back]) URL.revokeObjectURL(pxUrls[back]);
        pxUrls[back] = url;
        if (tok !== pxToken) return;
        map.setPaintProperty(back, 'raster-opacity', 0.93);
        map.setPaintProperty(pxFront, 'raster-opacity', 0);
        pxFront = back;
    } catch (e) {
        if (e.message !== 'stale') { console.error(e); toast('Lỗi ảnh pixel: ' + e.message, 'err'); }
    } finally {
        if (tok === pxToken) busy(false);
    }
}
// Tile 30 m từ COG: chỉ khi có máy chủ API, xem từng tháng và phóng to (≥ zoom 11)
function updateCogTiles() {
    if (!map.getLayer('cog-tiles')) return;
    const want = Backend.online && S.layer === 'pixel' && S.view === '2D' && CUR?.c.type === 'month' && CUR.M[S.idx].length === 1;
    if (!want) { map.setLayoutProperty('cog-tiles', 'visibility', 'none'); return; }
    const c = CFG[S.idx], ym = CUR.M[S.idx][0];
    const url = `${PAGE_BASE}api/tiles/${S.idx}/${ym}/{z}/{x}/{y}.png?vmin=${c.min}&vmax=${c.max}&pal=${c.palette.map(p => p.replace('#', '')).join(',')}`;
    const src = map.getSource('cog-tiles');
    if (src.tiles?.[0] !== url) src.setTiles([url]);
    map.setLayoutProperty('cog-tiles', 'visibility', 'visible');
}
function pixelAt(lngLat) {
    if (!CUR?.px || !DATA.overlay) return NaN;
    const [w, s, e, n] = DATA.overlay.bounds;
    const p = maplibregl.MercatorCoordinate.fromLngLat(lngLat);
    const nw = maplibregl.MercatorCoordinate.fromLngLat([w, n]), se = maplibregl.MercatorCoordinate.fromLngLat([e, s]);
    const col = Math.floor((p.x - nw.x) / (se.x - nw.x) * DATA.overlay.width);
    const row = Math.floor((p.y - nw.y) / (se.y - nw.y) * DATA.overlay.height);
    if (col < 0 || row < 0 || col >= DATA.overlay.width || row >= DATA.overlay.height) return NaN;
    return CUR.px.vals[row * DATA.overlay.width + col];
}

// ---------- Lưới toạ độ + khung bản đồ ----------
function niceStep(span) {
    for (const s of [0.01, 0.02, 0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5]) if (span / s <= 6) return s;
    return 10;
}
function dms(v, isLat) {
    const hemi = isLat ? (v >= 0 ? 'N' : 'S') : (v >= 0 ? 'E' : 'W');
    v = Math.abs(v);
    let d = Math.floor(v), m = Math.round((v - d) * 60);
    if (m === 60) { d++; m = 0; }
    return `${d}°${String(m).padStart(2, '0')}'${hemi}`;
}
function graticuleTicks() {
    const b = map.getBounds();
    const sx = niceStep(b.getEast() - b.getWest()), sy = niceStep(b.getNorth() - b.getSouth());
    const lngs = [], lats = [];
    for (let x = Math.ceil(b.getWest() / sx) * sx; x <= b.getEast(); x += sx) lngs.push(+x.toFixed(6));
    for (let y = Math.ceil(b.getSouth() / sy) * sy; y <= b.getNorth(); y += sy) lats.push(+y.toFixed(6));
    return { b, lngs, lats };
}
let gridRaf = 0;
function scheduleGrid() { if (!gridRaf) gridRaf = requestAnimationFrame(() => { gridRaf = 0; drawGrid(); }); }
function drawGrid() {
    const frame = $('#frame');
    const show = S.grid && S.view === '2D';
    if (map.getLayer('graticule')) map.setLayoutProperty('graticule', 'visibility', show ? 'visible' : 'none');
    frame.classList.toggle('on', show);
    if (!show) { frame.innerHTML = ''; return; }
    const { b, lngs, lats } = graticuleTicks();
    const W = frame.clientWidth, H = frame.clientHeight;
    const feats = [];
    lngs.forEach(x => feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[x, b.getSouth() - 1], [x, b.getNorth() + 1]] } }));
    lats.forEach(y => feats.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [[b.getWest() - 1, y], [b.getEast() + 1, y]] } }));
    map.getSource('graticule')?.setData({ type: 'FeatureCollection', features: feats });
    let html = '';
    const cy = (b.getNorth() + b.getSouth()) / 2, cx = (b.getEast() + b.getWest()) / 2;
    for (const x of lngs) {
        const px = map.project([x, cy]).x;
        if (px < 60 || px > W - 60) continue;
        html += `<span class="tk t" style="left:${px}px">${dms(x, false)}</span><span class="tk b" style="left:${px}px">${dms(x, false)}</span>`;
        html += `<i class="tick" style="left:${px}px;top:0;width:1px;height:18px"></i><i class="tick" style="left:${px}px;bottom:0;width:1px;height:18px"></i>`;
    }
    for (const y of lats) {
        const py = map.project([cx, y]).y;
        if (py < 60 || py > H - 60) continue;
        html += `<span class="tk l" style="top:${py}px;left:-14px">${dms(y, true)}</span><span class="tk r" style="top:${py}px;right:-14px">${dms(y, true)}</span>`;
        html += `<i class="tick" style="top:${py}px;left:0;height:1px;width:18px"></i><i class="tick" style="top:${py}px;right:0;height:1px;width:18px"></i>`;
    }
    frame.innerHTML = html;
}

// ---------- Điểm nằm trong phường nào (thuật toán tia, dùng cho chế độ nổi khối và điểm đặt nhãn) ----------
function inRing(x, y, r) {
    let ins = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
        const xi = r[i][0], yi = r[i][1], xj = r[j][0], yj = r[j][1];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) ins = !ins;
    }
    return ins;
}
function wardPolys(i) { const g = WARDS.features[i].geometry; return g.type === 'Polygon' ? [g.coordinates] : (g.type === 'MultiPolygon' ? g.coordinates : []); }
function inWard(i, x, y) { return wardPolys(i).some(p => inRing(x, y, p[0]) && !p.slice(1).some(h => inRing(x, y, h))); }
function wardAtLngLat(x, y) {
    for (const m of META) {
        const b = m.bbox;
        if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) continue;
        if (inWard(m.i, x, y)) return m.i;
    }
    return null;
}
// điểm đặt thẻ/nhãn: tâm khung bao nếu nằm trong phường, nếu không lấy điểm bên trong gần tâm nhất
function labelPoint(i) {
    const m = META[i], b = m.bbox;
    if (inWard(i, m.c[0], m.c[1])) return m.c;
    let best = null, bd = Infinity;
    for (let a = 1; a < 14; a++) for (let c = 1; c < 14; c++) {
        const x = b[0] + (b[2] - b[0]) * a / 14, y = b[1] + (b[3] - b[1]) * c / 14;
        if (!inWard(i, x, y)) continue;
        const d = (x - m.c[0]) ** 2 + (y - m.c[1]) ** 2;
        if (d < bd) { bd = d; best = [x, y]; }
    }
    return best || m.c;
}

// ---------- Sự kiện chuột ----------
function wardAtPoint(pt) {
    if (S.view === '3D') return D3.pick(pt);
    const f = map.queryRenderedFeatures(pt, { layers: ['ward-fill'] })[0];
    return f ? f.properties.idx : null;
}
function setHover(i) {
    if (i === S.hover) return;
    if (S.hover != null) map.setFeatureState({ source: 'wards', id: S.hover }, { hover: false });
    if (i != null) map.setFeatureState({ source: 'wards', id: i }, { hover: true });
    S.hover = i;
}
function bindMapEvents() {
    map.on('move', () => { scheduleGrid(); $('#northSvg').style.transform = `rotate(${-map.getBearing()}deg)`; placePin(); });
    map.on('zoom', () => D3.onZoom());
    // xoay / kéo xong thì chọn lại nhãn nổi không đè nhau
    map.on('moveend', () => { if (D3.active && S.d3.labels) D3.update(); });
    map.on('zoomend', () => {
        const r = pxResampling();
        for (const id of ['px-a', 'px-b']) if (map.getLayer(id) && map.getPaintProperty(id, 'raster-resampling') !== r) map.setPaintProperty(id, 'raster-resampling', r);
    });
    // gom sự kiện rê chuột theo khung hình -> mượt hơn khi rê nhanh
    let hovRaf = 0, lastEv = null;
    map.on('mousemove', e => { lastEv = e; if (!hovRaf) hovRaf = requestAnimationFrame(() => { hovRaf = 0; onHover(lastEv); }); });
    map.getCanvas().addEventListener('mouseleave', () => {
        cancelAnimationFrame(hovRaf); hovRaf = 0;
        setHover(null);
        $('#hov').hidden = true; $('#readout').hidden = true; legendMarker(NaN);
    });
    map.on('dragstart', () => { $('#hov').hidden = true; });
    map.on('click', e => {
        if (!CUR) return;
        if (S.picking) { runPointQuery(e.lngLat); return; }
        const i = wardAtPoint(e.point);
        if (i == null) { if (S.pin) closePin(); return; }
        if (S.pin && S.pin.i === i) { closePin(true); return; }   // bấm lại đúng phường đang mở -> đóng thẻ
        openPin(i, e.lngLat);
    });
    $('#pin').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b || !S.pin) return;
        const i = S.pin.i;
        if (b.classList.contains('x')) closePin(true);
        else if (b.dataset.k) setIndex(b.dataset.k);
        else if (b.dataset.act === 'detail') showDetail();
        else if (b.dataset.act === 'cmp') toggleCompare(i);
        else if (b.dataset.act === 'fly') S.view === '3D' ? D3.flyTo(i) : flyToWard2D(i);
        else if (b.dataset.act === 'plant') openPlant('calc', { ward: i });
    });
}
function onHover(e) {
    if (!CUR || !e) return;
    const i = wardAtPoint(e.point);
    setHover(i);
    map.getCanvas().style.cursor = S.picking ? 'crosshair' : (i != null ? 'pointer' : '');
    const pv = S.layer === 'pixel' && S.view === '2D' ? pixelAt(e.lngLat) : NaN;
    const shown = isFinite(pv) ? pv : (i != null ? CUR.V[S.idx][i] : NaN);
    const ro = $('#readout');
    ro.hidden = false;
    ro.textContent = `${fmtNum(e.lngLat.lat, 4)}° B  ${fmtNum(e.lngLat.lng, 4)}° Đ` + (isFinite(shown) ? `   ${fmtViU(S.idx, shown)}` : '');
    legendMarker(shown);
    showHov(e.point, i, pv);
}

// ---------- Nhãn nhỏ khi rê chuột ----------
let hovKey = '';
function showHov(pt, i, pv) {
    const el = $('#hov');
    if (i == null || S.picking || (S.pin && S.pin.i === i && !isFinite(pv))) { el.hidden = true; hovKey = ''; return; }
    const v = isFinite(pv) ? pv : CUR.V[S.idx][i];
    const key = `${i}|${S.idx}|${CUR.ver}|${isFinite(pv) ? pv.toFixed(2) : ''}|${S.pin?.i}`;
    if (key !== hovKey) {
        hovKey = key;
        const col = colorAt(S.idx, v), r = CUR.rank[S.idx];
        el.innerHTML = `<i class="sw" style="background:${col ? rgbStr(col) : '#64748b'}"></i>
            <span><b>${esc(META[i].name)}</b><small>${isFinite(pv) ? 'ô ảnh tại chuột' : `hạng ${r.r[i] || '–'}/${r.n}`}, ${(classOf(S.idx, v) || 'chưa có số liệu').toLowerCase()}</small></span>
            <span class="v">${fmtViU(S.idx, v)}</span>
            <span class="hint">${S.pin?.i === i ? 'Bấm để đóng thẻ' : 'Bấm để mở thẻ'}</span>`;
    }
    el.hidden = false;
    const W = $('#mapwrap').clientWidth, w = el.offsetWidth;
    el.style.left = (pt.x + 14 + w > W - 8 ? pt.x - w - 28 : pt.x) + 'px';
    el.style.top = pt.y + 'px';
}

// ---------- Thẻ thông tin ghim: bấm phường để mở, bấm lại đúng phường đó để đóng ----------
function openPin(i, ll) {
    const fresh = !S.pin || S.pin.i !== i;
    S.pin = { i, ll: ll ? [ll.lng, ll.lat] : (META[i].lp || META[i].c) };
    $('#hov').hidden = true; hovKey = '';
    if (S.selected !== i) selectWard(i, false, { keepPin: true });
    renderPin(fresh);
}
function closePin(deselect) {
    if (!S.pin) return;
    S.pin = null; hovKey = '';
    const el = $('#pin');
    el.classList.add('out');
    setTimeout(() => { if (!S.pin) { el.hidden = true; el.classList.remove('out'); } }, 190);
    if (deselect && S.selected != null) selectWard(null);
}
function wardAvg(k) {
    const V = CUR.V[k];
    let s = 0, n = 0;
    for (let j = 0; j < N; j++) if (isFinite(V[j])) { s += V[j]; n++; }
    return n ? s / n : NaN;
}
// chênh lệch so với trung bình các phường: tăng là xấu với nhiệt độ, khô hạn; là tốt với phủ xanh
function deltaClass(k, d) { if (!isFinite(d) || Math.abs(d) < 1e-9) return ''; const worse = CFG[k].order === 'desc' ? d > 0 : d < 0; return worse ? 'up' : 'down'; }
function wardTrend(k, i) {
    const ms = availMonths(k).filter(m => m >= S.from && m <= S.to);
    return trendPerYear(ms, ms.map(m => DATA.series[k][m].mean[i]));
}
function renderPin(anim) {
    const el = $('#pin'), P = S.pin;
    if (!P || !CUR) { el.hidden = true; return; }
    const i = P.i, m = META[i], k = S.idx;
    const vals = IDX.map(kk => {
        const v = CUR.V[kk][i], r = CUR.rank[kk], col = colorAt(kk, v);
        return `<button class="${kk === k ? 'cur' : ''}" data-k="${kk}" style="--c:${col ? rgbStr(col) : '#475569'}" title="Tô bản đồ theo ${CFG[kk].name.toLowerCase()}"><small>${CFG[kk].name}</small><b>${fmtVi(kk, v)}</b><em>hạng ${r.r[i] || '–'}/${r.n}</em></button>`;
    }).join('');
    const v = CUR.V[k][i], d = v - wardAvg(k), tr = wardTrend(k, i);
    const unit = CFG[k].unit ? ' ' + CFG[k].unit : '';
    const badge = CUR.c.type === 'month' && CUR.M[k].length ? ', ' + srcText(k, CUR.M[k][0]) : '';
    const merge = m.sap_nhap ? (m.sap_nhap.length > 110 ? m.sap_nhap.slice(0, 107) + '…' : m.sap_nhap) : '';
    const inCmp = S.compare.includes(i);
    el.innerHTML = `<div class="ph"><div style="min-width:0"><h4>${esc(m.name)}</h4><p>Mã ${esc(m.ma_xa || '–')}, ${plainCtx().replace(/^./, c => c.toLowerCase())}${badge}</p></div>
            <button class="x" title="Đóng (hoặc bấm lại vào phường)"><i class="fa-solid fa-xmark"></i></button></div>
        <div class="vals">${vals}</div>
        <div class="delta"><span>So với trung bình<b class="${deltaClass(k, d)}">${signed(k, d)}${unit}</b></span><span title="Hồi quy tuyến tính trên chuỗi đã bỏ dao động mùa">Xu hướng mỗi năm<b class="${deltaClass(k, tr)}">${signed(k, tr, k === 'LST' ? 2 : 3)}${unit}</b></span></div>
        <canvas class="spark"></canvas>
        <div class="info">
            <span>Diện tích</span><span>${m.dtich_km2 != null ? m.dtich_km2.toLocaleString('vi-VN') + ' km²' : '–'}</span>
            <span>Dân số</span><span>${fmtInt(m.dan_so)} người</span>
            <span>Mật độ</span><span>${fmtInt(m.matdo_km2)} người/km²</span>
        </div>
        ${merge ? `<div class="merge">Sáp nhập từ: ${esc(merge)}</div>` : ''}
        <div class="acts">
            <button class="main" data-act="detail">Xem chi tiết</button>
            <button data-act="cmp" class="${inCmp ? 'done' : ''}"><i class="fa-solid ${inCmp ? 'fa-check' : 'fa-plus'}"></i>${inCmp ? 'Đang so sánh' : 'So sánh'}</button>
            <button data-act="plant" title="Tính lợi ích trồng cây xanh ở phường này"><i class="fa-solid fa-seedling"></i></button>
            <button data-act="fly" title="Phóng tới phường này"><i class="fa-solid fa-location-arrow"></i></button>
        </div>`;
    el.hidden = false;
    if (anim) { el.classList.remove('out'); el.style.animation = 'none'; void el.offsetWidth; el.style.animation = ''; }
    drawSpark($('canvas.spark', el), i);
    placePin();
}
function pinAnchorPx() {
    const P = S.pin;
    if (!P) return null;
    if (S.view === '3D') { const p = D3.projectTop(P.i); if (p) return p; }
    const p = map.project(P.ll);
    return { x: p.x, y: p.y };
}
function placePin() {
    const el = $('#pin');
    if (!S.pin || el.hidden) return;
    const a = pinAnchorPx();
    if (!a) return;
    const wrap = $('#mapwrap'), W = wrap.clientWidth, H = wrap.clientHeight, w = el.offsetWidth, h = el.offsetHeight;
    let x = a.x + 20, side = 'l';
    if (x + w > W - 10) { x = a.x - w - 20; side = 'r'; }
    x = clamp(x, 8, Math.max(8, W - w - 8));
    const y = clamp(a.y - 46, 8, Math.max(8, H - h - 8));
    el.style.left = x + 'px'; el.style.top = y + 'px';
    const ay = clamp(a.y - y - 6, 16, h - 28);
    el.style.setProperty('--ay', ay + 'px');
    el.style.setProperty('--ax', side === 'l' ? '-6px' : (w - 6) + 'px');
    el.style.setProperty('--ox', side === 'l' ? '0px' : w + 'px');
    el.style.setProperty('--oy', ay + 'px');
    const off = a.x < -30 || a.y < -30 || a.x > W + 30 || a.y > H + 30;
    el.style.opacity = off ? 0 : '';
    el.style.pointerEvents = off ? 'none' : '';
}
function showDetail() {
    setTab('ward');
    openPanel();
}

// biểu đồ mini trong thẻ: diễn biến chỉ số của phường trong khoảng thời gian đang chọn
function drawSpark(cv, i) {
    const k = S.idx, ms = availMonths(k).filter(m => m >= S.from && m <= S.to);
    const dpr = window.devicePixelRatio || 1, Wc = cv.clientWidth || 276, Hc = cv.clientHeight || 46;
    cv.width = Wc * dpr; cv.height = Hc * dpr;
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, Wc, Hc);
    const ys = ms.map(m => DATA.series[k][m].mean[i]);
    const ok = ys.filter(v => v != null);
    if (ok.length < 2) { g.fillStyle = '#8f9c98'; g.font = "12px 'Source Sans 3', sans-serif"; g.fillText('Chưa đủ số liệu theo thời gian', 2, Hc / 2 + 4); return; }
    const lo = Math.min(...ok), hi = Math.max(...ok), span = (hi - lo) || 1, P = 4, L = 34;
    const X = j => L + (Wc - L - P) * j / Math.max(1, ms.length - 1);
    const Y = v => Hc - P - (Hc - 2 * P) * (v - lo) / span;
    // vùng tô dưới đường
    const grd = g.createLinearGradient(0, 0, 0, Hc);
    grd.addColorStop(0, CFG[k].color + '66'); grd.addColorStop(1, CFG[k].color + '00');
    g.beginPath();
    let first = -1, last = -1;
    ys.forEach((v, j) => { if (v == null) return; if (first < 0) { g.moveTo(X(j), Y(v)); first = j; } else g.lineTo(X(j), Y(v)); last = j; });
    g.lineTo(X(last), Hc); g.lineTo(X(first), Hc); g.closePath(); g.fillStyle = grd; g.fill();
    g.lineWidth = 1.6; g.strokeStyle = CFG[k].color; g.lineJoin = 'round'; g.beginPath();
    let pen = false;
    ys.forEach((v, j) => { if (v == null) { pen = false; return; } pen ? g.lineTo(X(j), Y(v)) : g.moveTo(X(j), Y(v)); pen = true; });
    g.stroke();
    const mean = ok.reduce((a, b) => a + b, 0) / ok.length;
    g.setLineDash([3, 3]); g.lineWidth = 1; g.strokeStyle = THEME.dark ? 'rgba(229,235,233,.35)' : 'rgba(29,39,37,.35)';
    g.beginPath(); g.moveTo(L, Y(mean)); g.lineTo(Wc - P, Y(mean)); g.stroke(); g.setLineDash([]);
    if (CUR.c.type === 'month') {
        const j = ms.indexOf(CUR.M[k][0]);
        if (j >= 0 && ys[j] != null) { g.fillStyle = THEME.dark ? '#fff' : '#1d2725'; g.beginPath(); g.arc(X(j), Y(ys[j]), 3.2, 0, 7); g.fill(); }
    }
    g.fillStyle = '#8f9c98'; g.font = "600 11px 'Source Sans 3', sans-serif"; g.textAlign = 'left';
    g.fillText(fmtVi(k, hi), 0, 10); g.fillText(fmtVi(k, lo), 0, Hc - 1);
}

function legendMarker(v) {
    const mk = $('#legMarker');
    if (!isFinite(v)) { mk.style.opacity = 0; return; }
    const c = CFG[S.idx];
    mk.style.left = clamp((v - c.min) / (c.max - c.min), 0, 1) * 100 + '%';
    mk.style.opacity = 1;
    $('#legMarkerV').textContent = fmt(S.idx, v);
}

// ---------- Camera ----------
const HOME_PAD = { top: 60, bottom: 40, left: 40, right: 64 };
function flyHome(dur = 1600) {
    const d3 = S.view === '3D';
    map.fitBounds(HOME_BOUNDS, { padding: HOME_PAD, duration: dur, pitch: d3 ? D3.PITCH : 0, bearing: d3 ? D3.BEARING : 0 });
}
function flyToWard2D(i) {
    const b = META[i].bbox;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 110, bottom: 90, left: 90, right: 90 }, maxZoom: 13, duration: 1300, pitch: 0, bearing: 0 });
}
