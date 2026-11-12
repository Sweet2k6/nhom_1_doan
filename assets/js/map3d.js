/* =====================================================================
   CHẾ ĐỘ NỔI KHỐI (deck.gl vẽ chung khung WebGL với MapLibre)
   - "Theo phường": mỗi phường/xã là một khối; màu theo chỉ số đang xem, chiều cao theo
     cùng chỉ số hoặc một chỉ số khác (ví dụ màu = nhiệt độ, cao = độ phủ xanh -> thấy ngay
     nơi nóng mà ít cây)
   - "Lưới 480 m": gộp ảnh vệ tinh 120 m thành ô 480 m, mỗi ô một cột -> thấy điểm nóng bên trong phường
   - Nhãn nổi cho 5 nơi nổi bật, tự xoay quanh thành phố, chỉnh độ cao khối
   - Chọn phường: khối nảy lên (lò xo), viền theo màu chỉ số, các phường khác nhạt đi
   ===================================================================== */
// phóng gần thì hạ chiều cao khối để không thành "bức tường"
const zoomScale = z => clamp(1 / (1 + 0.85 * Math.max(0, z - 9.6)), 0.2, 1);
// số mét ứng với 1 pixel màn hình tại TP.HCM (vĩ độ ~10.8°) ở mức zoom z
const metersPerPx = z => 153773 / Math.pow(2, z);
const GRID_BLOCK = 4;   // 4 x 4 ô ảnh 120 m = ô 480 m

const D3 = {
    PITCH: 55, BEARING: -18,
    ok: !!(window.deck && window.deck.MapboxOverlay),
    overlay: null, active: false, polys: [], rings: [], lift: null, liftRaf: 0, ver: 0, scale: 1, zoom: 10,
    grid: null, cells: [], gridVer: 0, tTok: 0, wardTop: null, orbitRaf: 0, pauseUntil: 0,

    init() {
        if (this.overlay) return true;
        if (!this.ok) return false;
        try {
            const light = new deck.LightingEffect({
                amb: new deck.AmbientLight({ color: [255, 255, 255], intensity: 1.05 }),
                sun: new deck.DirectionalLight({ color: [255, 244, 228], intensity: 1.6, direction: [-3, -6, -8] }),
                sky: new deck.DirectionalLight({ color: [200, 220, 255], intensity: 0.45, direction: [4, 5, -3] })
            });
            this.overlay = new deck.MapboxOverlay({ interleaved: true, layers: [], effects: [light] });
            map.addControl(this.overlay);
        } catch (e) {
            console.error(e);
            this.ok = false;
            return false;
        }
        this.build();
        // người dùng kéo / cuộn bản đồ -> tạm dừng tự xoay
        for (const ev of ['dragstart', 'wheel', 'touchstart', 'rotatestart', 'pitchstart']) map.on(ev, e => { if (e.originalEvent) this.pauseUntil = performance.now() + 2600; });
        return true;
    },
    build() {
        this.polys = []; this.rings = [];
        WARDS.features.forEach((f, i) => {
            for (const p of wardPolys(i)) { this.polys.push({ i, polygon: p }); this.rings.push({ i, path: p[0] }); }
        });
        this.lift = new Float32Array(N);
        this.grid = null; this.cells = [];
    },
    hKey() { return S.d3.h === 'same' ? S.idx : S.d3.h; },
    height(i) {
        const h = TW.cur ? TW.cur.h[i] : 0, L = this.lift ? this.lift[i] : 0;
        return h + L * (h * 0.32 + 850);
    },
    color(i) {
        const r = TW.cur ? TW.cur.rgb : null;
        return r ? [r[i * 3], r[i * 3 + 1], r[i * 3 + 2], 255] : [226, 232, 240, 255];
    },
    // độ cao đỉnh (m, đã nhân hệ số zoom) – để đặt nhãn và thẻ thông tin trên nóc khối
    topZ(i) {
        if (S.d3.mode === 'terrain') return (this.wardTop?.[i] || 0) * this.scale;
        return this.height(i) * this.scale;
    },
    // viền nằm ngay trên mặt đỉnh của khối; nâng thêm ~px pixel màn hình để không bị chính mặt đỉnh che
    ring(d, px = 0.8, flat = false) {
        const z = (flat ? 0 : this.height(d.i) * this.scale) + px * metersPerPx(this.zoom);
        return d.path.map(p => [p[0], p[1], z]);
    },
    labelIds() {
        if (!S.d3.labels || !CUR) return [];
        const k = S.idx, V = CUR.V[k];
        // xét 15 nơi nổi bật nhất, đặt tối đa 5 nhãn không đè nhau (các phường nội thành nhỏ, nằm sát nhau)
        const ids = [...Array(N).keys()].filter(i => isFinite(V[i])).sort((a, b) => CFG[k].order === 'desc' ? V[b] - V[a] : V[a] - V[b]).slice(0, 15);
        if (S.selected != null) { const j = ids.indexOf(S.selected); if (j >= 0) ids.splice(j, 1); ids.unshift(S.selected); }
        // bỏ nhãn đè lên nhãn đã đặt (ước lượng khung chữ trên màn hình)
        const placed = [], out = [];
        for (const i of ids) {
            if (out.length >= (S.selected != null ? 6 : 5)) break;
            const p = this.projectTop(i);
            if (!p) { out.push(i); continue; }
            const w = (META[i].ten_xa.length + 8) * 7.2, h = 24;
            const box = [p.x - w / 2, p.y - h - 6, p.x + w / 2, p.y - 6];
            if (placed.some(b => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
            placed.push(box); out.push(i);
        }
        return out;
    },
    layers() {
        const v = this.ver, s = this.scale, sel = S.selected, dk = THEME.dark;
        const out = [];
        const idxRGB = hexToRgb(CFG[S.idx].color);
        if (S.d3.mode === 'terrain' && this.cells.length) {
            const fade = dk ? [28, 37, 35] : FADE_RGB;
            out.push(new deck.ColumnLayer({
                id: 'w3d-grid', data: this.cells, diskResolution: 4, angle: 45, radius: this.cellRadius, extruded: true, pickable: true,
                getPosition: d => d.p, getElevation: d => d.e, elevationScale: s,
                getFillColor: d => sel != null && d.i !== sel ? [...mix(d.c, fade, 0.55), 255] : [...d.c, 255],
                material: { ambient: 0.5, diffuse: 0.6, shininess: 20, specularColor: [30, 30, 30] },
                autoHighlight: true, highlightColor: [255, 255, 255, 90],
                transitions: { getElevation: { duration: 650, easing: easeInOut }, getFillColor: 450 },
                updateTriggers: { getElevation: this.gridVer, getFillColor: [this.gridVer, sel] }
            }));
            out.push(new deck.PathLayer({
                id: 'w3d-edge', data: this.rings, getPath: d => this.ring(d, 0.6, true),
                getColor: dk ? [229, 235, 233, 70] : [29, 39, 37, 90], getWidth: 0.8, widthUnits: 'pixels', widthMinPixels: 0.6,
                updateTriggers: { getPath: v }
            }));
            if (sel != null) out.push(new deck.PathLayer({
                id: 'w3d-sel', data: this.rings.filter(r => r.i === sel), getPath: d => d.path.map(p => [p[0], p[1], this.topZ(sel) + 2 * metersPerPx(this.zoom)]),
                getColor: [...idxRGB, 255], getWidth: 3, widthUnits: 'pixels', updateTriggers: { getPath: v }
            }));
        } else {
            out.push(new deck.SolidPolygonLayer({
                id: 'w3d', data: this.polys, extruded: true, pickable: true,
                getPolygon: d => d.polygon, getElevation: d => this.height(d.i), getFillColor: d => this.color(d.i),
                elevationScale: s,
                material: { ambient: 0.45, diffuse: 0.65, shininess: 28, specularColor: [40, 40, 40] },
                autoHighlight: true, highlightColor: [255, 255, 255, 80],
                updateTriggers: { getElevation: v, getFillColor: v }
            }));
            out.push(new deck.PathLayer({
                id: 'w3d-edge', data: this.rings, getPath: d => this.ring(d),
                getColor: dk ? [17, 24, 22, 220] : [29, 39, 37, 200], getWidth: 1.1, widthUnits: 'pixels', widthMinPixels: 1,
                updateTriggers: { getPath: v }
            }));
            if (sel != null) out.push(new deck.PathLayer({
                id: 'w3d-sel', data: this.rings.filter(r => r.i === sel), getPath: d => this.ring(d, 1.6),
                getColor: [...idxRGB, 255], getWidth: 3.4, widthUnits: 'pixels', updateTriggers: { getPath: v }
            }));
        }
        const lab = this.labelIds();
        if (lab.length && CUR) out.push(new deck.TextLayer({
            id: 'w3d-label', data: lab, characterSet: 'auto',
            fontFamily: '"Source Sans 3", system-ui, sans-serif', fontWeight: 600, fontSettings: { sdf: true, fontSize: 56, buffer: 6, radius: 10 },
            getText: i => `${META[i].ten_xa}  ${fmtViU(S.idx, CUR.V[S.idx][i])}`,
            getPosition: i => { const p = META[i].lp || META[i].c; return [p[0], p[1], this.topZ(i) + 4 * metersPerPx(this.zoom)]; },
            getSize: i => i === sel ? 14 : 12.5, sizeUnits: 'pixels',
            getColor: dk ? [229, 235, 233, 255] : [29, 39, 37, 255],
            background: true, backgroundPadding: [7, 4, 7, 4],
            getBackgroundColor: dk ? [23, 31, 29, 235] : [255, 255, 255, 240],
            getBorderColor: i => i === sel ? [...idxRGB, 255] : (dk ? [56, 68, 64, 255] : [196, 204, 201, 255]),
            getBorderWidth: i => i === sel ? 2 : 1,
            getTextAnchor: 'middle', getAlignmentBaseline: 'bottom', getPixelOffset: [0, -4],
            updateTriggers: { getText: [CUR.ver, S.idx], getPosition: v, getSize: sel, getBorderColor: [sel, S.idx], getBorderWidth: sel }
        }));
        return out;
    },
    update() {
        if (!this.active || !this.overlay) return;
        this.ver++;
        this.overlay.setProps({ layers: this.layers() });
    },
    onZoom() {
        if (!this.active) return;
        const z = map.getZoom(), s = zoomScale(z);
        if (Math.abs(s - this.scale) > 0.015 || Math.abs(z - this.zoom) > 0.2) { this.scale = s; this.zoom = z; this.update(); }
    },
    pick(pt) {
        if (!this.active || !this.overlay) return null;
        try {
            const info = this.overlay.pickObject({ x: pt.x, y: pt.y, radius: 2, layerIds: ['w3d', 'w3d-grid'] });
            return info?.object ? info.object.i : null;
        } catch (e) { return null; }
    },
    // toạ độ màn hình của nóc khối phường i (để thẻ thông tin chỉ đúng vào khối)
    projectTop(i) {
        try {
            const vp = this.overlay?._deck?.getViewports?.()[0];
            if (!vp) return null;
            const p = META[i].lp || META[i].c;
            const [x, y] = vp.project([p[0], p[1], this.topZ(i)]);
            return isFinite(x) && isFinite(y) ? { x, y } : null;
        } catch (e) { return null; }
    },
    // hiệu ứng nảy: phường được chọn bật lên (lò xo), phường cũ hạ xuống
    animateLift(target) {
        cancelAnimationFrame(this.liftRaf);
        if (!this.lift) return;
        const from = this.lift.slice(), t0 = performance.now(), dur = 1000;
        const step = now => {
            const p = clamp((now - t0) / dur, 0, 1);
            for (let k = 0; k < N; k++) {
                if (k === target) this.lift[k] = from[k] + (1 - from[k]) * springOut(p);
                else if (from[k]) this.lift[k] = from[k] * (1 - easeOutCubic(Math.min(1, p * 1.8)));
            }
            this.update();
            placePin();
            this.liftRaf = p < 1 ? requestAnimationFrame(step) : 0;
        };
        this.liftRaf = requestAnimationFrame(step);
    },
    // camera: lướt nhẹ tới phường, giữ đủ xa để vẫn thấy các phường xung quanh
    flyTo(i, dur = 1200) {
        const b = META[i].bbox;
        const cam = map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 90 });
        const zoom = clamp((cam?.zoom ?? 10.5) - 2.1, 9.2, 10.8);
        map.easeTo({ center: META[i].lp || META[i].c, zoom, pitch: this.PITCH, bearing: map.getBearing(), duration: dur, easing: easeInOut });
    },

    // ---------- Lưới 480 m từ ảnh vệ tinh ----------
    gridGeometry() {
        if (this.grid) return this.grid;
        const { width: w, height: h, bounds: [W0, S0, E0, N0] } = DATA.overlay, B = GRID_BLOCK;
        const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
        const nw = maplibregl.MercatorCoordinate.fromLngLat([W0, N0]), se = maplibregl.MercatorCoordinate.fromLngLat([E0, S0]);
        const pos = [], ward = [], cell = [];
        for (let gy = 0; gy < gh; gy++) {
            const my = nw.y + (se.y - nw.y) * Math.min(1, (gy * B + B / 2) / h);
            const lat = new maplibregl.MercatorCoordinate(0.5, my, 0).toLngLat().lat;
            for (let gx = 0; gx < gw; gx++) {
                const lng = W0 + (E0 - W0) * Math.min(1, (gx * B + B / 2) / w);
                const wi = wardAtLngLat(lng, lat);
                if (wi == null) continue;
                pos.push([lng, lat]); ward.push(wi); cell.push(gy * gw + gx);
            }
        }
        const lat0 = (S0 + N0) / 2, mercRes = ((se.x - nw.x) * 40075016.686) / w;    // m (EPSG:3857) mỗi ô ảnh
        this.cellRadius = mercRes * B * Math.cos(lat0 * Math.PI / 180) * 0.93 / Math.SQRT2;
        this.grid = { gw, gh, B, pos, ward, cell };
        return this.grid;
    },
    async refreshTerrain() {
        if (!this.active || S.view !== '3D' || S.d3.mode !== 'terrain' || !DATA.overlay || !CUR) return;
        const tok = pxToken, my = ++this.tTok;
        const ck = S.idx, hk = this.hKey();
        try {
            busy(true, 'Đang dựng lưới 480 m từ ảnh vệ tinh…');
            const g = this.gridGeometry();
            const vc = await pixelValues(ck, CUR.M[ck], tok);
            const vh = hk === ck ? vc : await pixelValues(hk, CUR.M[hk], tok);
            if (my !== this.tTok || tok !== pxToken) return;
            const { width: w, height: h } = DATA.overlay, B = g.B;
            const agg = vals => {
                const out = new Float32Array(g.cell.length).fill(NaN);
                g.cell.forEach((c, j) => {
                    const gx = c % g.gw, gy = (c / g.gw) | 0;
                    let s = 0, n = 0;
                    for (let y = gy * B; y < Math.min(h, gy * B + B); y++) for (let x = gx * B; x < Math.min(w, gx * B + B); x++) { const v = vals[y * w + x]; if (v === v) { s += v; n++; } }
                    if (n >= 3) out[j] = s / n;
                });
                return out;
            };
            if (S.view !== '3D' || S.d3.mode !== 'terrain') return;
            const ac = agg(vc), ah = hk === ck ? ac : agg(vh);
            const hc = CFG[hk], hmax = HMAX * 0.85 * S.d3.exag;
            const top = new Float32Array(N);
            this.cells = g.pos.map((p, j) => {
                const v = ac[j], hv = ah[j];
                const e = isFinite(hv) ? (0.04 + clamp((hv - hc.min) / (hc.max - hc.min), 0, 1)) * hmax : 0;
                if (e > top[g.ward[j]]) top[g.ward[j]] = e;
                return { p, i: g.ward[j], c: colorAt(ck, v) || NODATA_RGB, e: isFinite(v) ? e : 0, v };
            });
            this.wardTop = top;
            this.gridVer++;
            this.update();
            placePin();
        } catch (e) {
            if (e.message !== 'stale') { console.error(e); toast('Không dựng được lưới 480 m: ' + esc(e.message), 'err'); }
        } finally {
            if (my === this.tTok) busy(false);
        }
    },
    setMode(m) {
        S.d3.mode = m;
        $$('#d3Mode button').forEach(b => b.classList.toggle('on', b.dataset.m === m));
        if (m === 'terrain') this.refreshTerrain();
        else { this.tTok++; busy(false); this.update(); }
        renderTitle(true); renderLegend();
        Backend.log('Nổi khối: ' + (m === 'terrain' ? 'lưới 480 m' : 'theo phường'));
    },
    // ---------- Tự xoay quanh thành phố ----------
    orbit(on) {
        S.d3.orbit = on;
        $('#d3Orbit').checked = on;
        cancelAnimationFrame(this.orbitRaf);
        if (!on) return;
        let t0 = performance.now();
        const step = now => {
            if (!S.d3.orbit || S.view !== '3D') return;
            const dt = Math.min(64, now - t0); t0 = now;
            if (now > this.pauseUntil && !document.hidden) map.setBearing(map.getBearing() + dt * 0.0055);
            this.orbitRaf = requestAnimationFrame(step);
        };
        this.orbitRaf = requestAnimationFrame(step);
    }
};

// ---------- Chuyển phẳng <-> nổi khối ----------
let viewTimer = 0;
function setView(v) {
    if (v === S.view) return;
    if (v === '3D' && !D3.init()) { toast('Không tải được thư viện vẽ khối (deck.gl) – kiểm tra kết nối mạng.', 'err'); return; }
    S.view = v;
    clearTimeout(viewTimer);
    $$('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
    $('#mapcard').classList.toggle('is3d', v === '3D');
    $('#d3Panel').hidden = v !== '3D';
    $('#layerSeg [data-layer="pixel"]').disabled = v === '3D';
    $('#layerSeg [data-layer="pixel"]').title = v === '3D' ? 'Khi nổi khối, chọn "Lưới 480 m" trong bảng nổi khối để xem chi tiết bên trong phường' : 'Tô từng ô ảnh vệ tinh 120 m';
    if (v === '3D') {
        D3.active = true;
        D3.zoom = map.getZoom();
        D3.scale = zoomScale(D3.zoom);
        map.dragRotate.enable(); map.touchZoomRotate.enableRotation();
        applyLabels();
        if (S.selected != null) { D3.lift.fill(0); setTimeout(() => S.view === '3D' && S.selected != null && D3.animateLift(S.selected), 1300); }
        if (S.selected != null) D3.flyTo(S.selected, 1800);
        else map.easeTo({ pitch: D3.PITCH, bearing: D3.BEARING, duration: 1800, easing: easeInOut });
        if (S.d3.mode === 'terrain') setTimeout(() => D3.refreshTerrain(), 50);
        if (S.d3.orbit) D3.orbit(true);
    } else {
        D3.orbit(false);
        D3.tTok++;
        D3.animateLift(-1);
        map.easeTo({ pitch: 0, bearing: 0, duration: 1300, easing: easeInOut });
        viewTimer = setTimeout(() => {
            if (S.view !== '2D') return;
            D3.active = false;
            D3.overlay?.setProps({ layers: [] });
            applyLabels();
            map.dragRotate.disable(); map.touchZoomRotate.disableRotation();
        }, 1350);
    }
    applyBasePaint();
    applyLayerPaint();
    updateWardStyle(v === '3D' ? 1600 : 1100);
    updatePixels();
    scheduleGrid();
    renderTitle(true);
    renderLegend();
    setTimeout(placePin, 60);
    syncHash();
    Backend.log('Chuyển sang bản đồ ' + (v === '3D' ? 'nổi khối' : 'phẳng'));
}
function bindD3Panel() {
    $$('#d3Mode button').forEach(b => b.onclick = () => D3.setMode(b.dataset.m));
    $$('#d3Height button').forEach(b => b.onclick = () => {
        S.d3.h = b.dataset.h;
        $$('#d3Height button').forEach(x => x.classList.toggle('on', x === b));
        updateWardStyle(900);
        if (S.d3.mode === 'terrain') D3.refreshTerrain();
        renderLegend(); renderTitle(true);
    });
    let exT = 0;
    $('#d3Exag').oninput = e => {
        S.d3.exag = +e.target.value;
        updateWardStyle(120);
        clearTimeout(exT);
        if (S.d3.mode === 'terrain') exT = setTimeout(() => D3.refreshTerrain(), 160);
    };
    $('#d3Labels').onchange = e => { S.d3.labels = e.target.checked; D3.update(); };
    $('#d3Orbit').onchange = e => D3.orbit(e.target.checked);
    $('#d3Collapse').onclick = () => {
        const p = $('#d3Panel'); p.classList.toggle('min');
        $('#d3Collapse i').className = `fa-solid fa-${p.classList.contains('min') ? 'plus' : 'minus'}`;
    };
}
