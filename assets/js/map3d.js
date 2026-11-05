/* =====================================================================
   CHẾ ĐỘ 3D (deck.gl vẽ chung khung WebGL với MapLibre)
   - Mỗi phường/xã là một khối, chiều cao + màu theo giá trị chỉ số
   - Viền tối trên đỉnh mỗi khối -> các phường tách bạch rõ ràng ở mọi mức zoom
   - Chọn phường: khối "nảy" lên cao hơn (hiệu ứng lò xo), viền vàng, các phường khác nhạt đi
   - Chiều cao giảm nhẹ khi phóng to để không thành "bức tường"
   ===================================================================== */
const zoomScale = z => clamp(1 / (1 + 0.5 * Math.max(0, z - 10.2)), 0.32, 1);
// số mét ứng với 1 pixel màn hình tại TP.HCM (vĩ độ ~10.8°) ở mức zoom z
const metersPerPx = z => 153773 / Math.pow(2, z);

const D3 = {
    PITCH: 52, BEARING: -16,
    ok: !!(window.deck && window.deck.MapboxOverlay),
    overlay: null, active: false, polys: [], rings: [], lift: null, liftRaf: 0, ver: 0, scale: 1, zoom: 10,

    init() {
        if (this.overlay) return true;
        if (!this.ok) return false;
        try {
            const light = new deck.LightingEffect({
                amb: new deck.AmbientLight({ color: [255, 255, 255], intensity: 1.15 }),
                sun: new deck.DirectionalLight({ color: [255, 255, 255], intensity: 1.5, direction: [-2, -6, -7] })
            });
            this.overlay = new deck.MapboxOverlay({ interleaved: true, layers: [], effects: [light] });
            map.addControl(this.overlay);
        } catch (e) {
            console.error(e);
            this.ok = false;
            return false;
        }
        this.build();
        return true;
    },
    build() {
        this.polys = []; this.rings = [];
        WARDS.features.forEach((f, i) => {
            const g = f.geometry;
            const polys = g.type === 'Polygon' ? [g.coordinates] : (g.type === 'MultiPolygon' ? g.coordinates : []);
            for (const p of polys) { this.polys.push({ i, polygon: p }); this.rings.push({ i, path: p[0] }); }
        });
        this.lift = new Float32Array(N);
    },
    height(i) {
        const h = TW.cur ? TW.cur.h[i] : 0, L = this.lift ? this.lift[i] : 0;
        return h + L * (h * 0.32 + 850);
    },
    color(i) {
        const r = TW.cur ? TW.cur.rgb : null;
        return r ? [r[i * 3], r[i * 3 + 1], r[i * 3 + 2], 255] : [226, 232, 240, 255];
    },
    // viền nằm ngay trên mặt đỉnh của khối; nâng thêm ~px pixel màn hình để không bị chính mặt đỉnh che (độ chính xác chiều sâu)
    ring(d, px = 0.8) {
        const z = this.height(d.i) * this.scale + px * metersPerPx(this.zoom);
        return d.path.map(p => [p[0], p[1], z]);
    },
    layers() {
        const v = this.ver, s = this.scale, sel = S.selected;
        const out = [
            new deck.SolidPolygonLayer({
                id: 'w3d', data: this.polys, extruded: true, pickable: true,
                getPolygon: d => d.polygon, getElevation: d => this.height(d.i), getFillColor: d => this.color(d.i),
                elevationScale: s,
                material: { ambient: 0.45, diffuse: 0.65, shininess: 28, specularColor: [40, 40, 40] },
                autoHighlight: true, highlightColor: [255, 255, 255, 80],
                updateTriggers: { getElevation: v, getFillColor: v }
            }),
            new deck.PathLayer({
                id: 'w3d-edge', data: this.rings, getPath: d => this.ring(d),
                getColor: [15, 23, 42, 200], getWidth: 1.1, widthUnits: 'pixels', widthMinPixels: 1,
                updateTriggers: { getPath: v }
            })
        ];
        if (sel != null) out.push(new deck.PathLayer({
            id: 'w3d-sel', data: this.rings.filter(r => r.i === sel), getPath: d => this.ring(d, 1.6),
            getColor: [245, 158, 11, 255], getWidth: 3.2, widthUnits: 'pixels', updateTriggers: { getPath: v }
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
            const info = this.overlay.pickObject({ x: pt.x, y: pt.y, radius: 2, layerIds: ['w3d'] });
            return info?.object ? info.object.i : null;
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
            this.liftRaf = p < 1 ? requestAnimationFrame(step) : 0;
        };
        this.liftRaf = requestAnimationFrame(step);
    },
    // camera: lướt nhẹ tới phường, giữ đủ xa để vẫn thấy các phường xung quanh
    flyTo(i, dur = 1200) {
        const b = META[i].bbox;
        const cam = map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 90 });
        const zoom = clamp((cam?.zoom ?? 10.5) - 1.5, 9.3, 11.2);
        map.easeTo({ center: META[i].c, zoom, pitch: this.PITCH, bearing: map.getBearing(), duration: dur, easing: easeInOut });
    }
};

// ---------- Chuyển 2D <-> 3D ----------
let viewTimer = 0;
function setView(v) {
    if (v === S.view) return;
    if (v === '3D' && !D3.init()) { toast('Không tải được thư viện 3D (deck.gl) – kiểm tra kết nối mạng.', 'err'); return; }
    S.view = v;
    clearTimeout(viewTimer);
    $$('#viewSeg button').forEach(b => b.classList.toggle('on', b.dataset.view === v));
    $('#mapcard').classList.toggle('is3d', v === '3D');
    $('#layerSeg [data-layer="pixel"]').disabled = v === '3D';
    $('#layerSeg [data-layer="pixel"]').title = v === '3D' ? 'Chế độ 3D hiển thị theo phường/xã' : 'Ảnh pixel';
    if (v === '3D') {
        D3.active = true;
        D3.zoom = map.getZoom();
        D3.scale = zoomScale(D3.zoom);
        map.dragRotate.enable(); map.touchZoomRotate.enableRotation();
        if (map.getLayer('labels')) map.setLayoutProperty('labels', 'visibility', 'none');
        if (S.selected != null) { D3.lift.fill(0); setTimeout(() => S.view === '3D' && S.selected != null && D3.animateLift(S.selected), 1300); }
        if (S.selected != null) D3.flyTo(S.selected, 1800);
        else map.easeTo({ pitch: D3.PITCH, bearing: D3.BEARING, duration: 1800, easing: easeInOut });
    } else {
        D3.animateLift(-1);
        map.easeTo({ pitch: 0, bearing: 0, duration: 1300, easing: easeInOut });
        viewTimer = setTimeout(() => {
            if (S.view !== '2D') return;
            D3.active = false;
            D3.overlay?.setProps({ layers: [] });
            if (map.getLayer('labels')) map.setLayoutProperty('labels', 'visibility', 'visible');
            map.dragRotate.disable(); map.touchZoomRotate.disableRotation();
        }, 1350);
    }
    applyBasePaint();
    applyLayerPaint();
    updateWardStyle(v === '3D' ? 1600 : 1100);
    updatePixels();
    scheduleGrid();
    renderTitle(true);
    Backend.log('Chuyển chế độ ' + v);
}
