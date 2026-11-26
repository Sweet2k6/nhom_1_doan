/* =====================================================================
   TRỒNG CÂY XANH – đánh giá lợi ích theo kịch bản trồng cây
   - 9 chỉ tiêu: CO2, O2, sinh khối, bóng mát, nước mưa, 3 giá trị quy đổi và tổng lợi ích trừ chi phí
   - Chọn kịch bản trồng cây -> thông số điền sẵn, đổi số nào tính lại ngay số đó
   - Gắn với WebGIS: chọn phường -> tỉ lệ phủ tán, NDVI, nhiệt độ bề mặt ước tính từ số liệu Landsat;
     rắc cây lên đúng ranh giới phường trên bản đồ
   - Cảnh cây mọc theo năm, xuất Excel, sao chép công thức sang Word
   ===================================================================== */
const PLANT_KEY = 'gbd_plant_v1';
const O2_RATIO = 32 / 44;      // tấn O2 sinh ra trên 1 tấn CO2 hấp thụ (tỉ lệ khối lượng phân tử, ≈ 0,727)
const CANOPY_NDVI = 0.7;       // NDVI của tán cây trưởng thành (giả định để ước tính)

// ---------- Kịch bản trồng cây: thông số tham khảo, người dùng chỉnh được ----------
// p: N số cây · T số năm · C kg CO2/cây/năm · B kg sinh khối/cây/năm · S m² tán/cây · f hệ số không chồng lấn
//    R lít nước mưa/cây/năm · P1 đ/tấn CO2 · P2 đ/kg · P3 đ/m³ · ct đ/cây (trồng) · cb đ/cây/năm (bảo dưỡng)
// use: lợi ích nào được cộng vào tổng (G1 carbon, G2 sinh khối, G3 nước)
const PLANT_SCN = [
    {
        id: 'thamchieu', name: 'Kịch bản tham chiếu', scene: 'row',
        note: 'Bộ số liệu chuẩn để kiểm tra công thức: 1.000 cây trong 10 năm, tổng 210.000.000 đ.',
        p: { N: 1000, T: 10, C: 20, B: 12, S: 15, f: 1, R: 300, P1: 300000, P2: 1000, P3: 10000, ct: 0, cb: 0 },
        use: { G1: true, G2: true, G3: true }
    },
    {
        id: 'pho', name: 'Hàng cây đường phố', scene: 'street',
        note: 'Cây bóng mát lớn (dầu, sao, lim xẹt) trồng dọc vỉa hè. Không khai thác gỗ nên không tính giá trị sinh khối.',
        p: { N: 400, T: 20, C: 22, B: 15, S: 40, f: 0.8, R: 500, P1: 300000, P2: 1000, P3: 10000, ct: 1500000, cb: 150000 },
        use: { G1: true, G2: false, G3: true }
    },
    {
        id: 'congvien', name: 'Công viên, mảng xanh', scene: 'park',
        note: 'Nhiều loài, tán đan xen nên hệ số không chồng lấn thấp hơn.',
        p: { N: 1500, T: 15, C: 18, B: 12, S: 25, f: 0.7, R: 400, P1: 300000, P2: 1000, P3: 10000, ct: 800000, cb: 80000 },
        use: { G1: true, G2: false, G3: true }
    },
    {
        id: 'ngapman', name: 'Rừng ngập mặn Cần Giờ', scene: 'mangrove', place: 'can gio',
        note: 'Đước trồng dày, cây nhỏ nhưng số lượng lớn; chi phí cây giống thấp.',
        p: { N: 10000, T: 10, C: 6, B: 5, S: 1.5, f: 0.9, R: 50, P1: 300000, P2: 1000, P3: 10000, ct: 15000, cb: 2000 },
        use: { G1: true, G2: true, G3: true }
    },
    {
        id: 'mainha', name: 'Mái nhà, ban công xanh', scene: 'roof',
        note: 'Cây bụi trồng chậu trên mái và ban công ở khu nội thành đông dân.',
        p: { N: 200, T: 5, C: 4, B: 2, S: 2, f: 1, R: 60, P1: 300000, P2: 1000, P3: 10000, ct: 250000, cb: 60000 },
        use: { G1: true, G2: false, G3: true }
    }
];
// ô nhập: k khoá · sym ký hiệu (HTML) · name tên · unit đơn vị · dec số lẻ · min/max giới hạn hợp lệ
const PLANT_FIELDS = [
    { grp: 'Cây trồng' },
    { k: 'N', sym: '<i>N</i>', name: 'Số cây', unit: 'cây', dec: 0, min: 1, max: 1e7 },
    { k: 'T', sym: '<i>T</i>', name: 'Số năm', unit: 'năm', dec: 0, min: 1, max: 100 },
    { k: 'C', sym: '<i>C</i>', name: 'CO₂ hấp thụ', unit: 'kg/cây/năm', dec: 2, min: 0, max: 1000 },
    { k: 'B', sym: '<i>B</i>', name: 'Sinh khối tăng', unit: 'kg/cây/năm', dec: 2, min: 0, max: 5000 },
    { k: 'S', sym: '<i>S</i>', name: 'Diện tích tán', unit: 'm²/cây', dec: 2, min: 0, max: 2000 },
    { k: 'f', sym: '<i>f</i>', name: 'Hệ số tán không chồng lấn', unit: 'từ 0 đến 1', dec: 2, min: 0, max: 1 },
    { k: 'R', sym: '<i>R</i>', name: 'Nước mưa giữ lại', unit: 'lít/cây/năm', dec: 0, min: 0, max: 1e5 },
    { grp: 'Giá quy đổi' },
    { k: 'P1', sym: '<i>P</i><sub>1</sub>', name: 'Giá carbon', unit: 'đ/tấn CO₂', dec: 0, min: 0, max: 1e9 },
    { k: 'P2', sym: '<i>P</i><sub>2</sub>', name: 'Giá sinh khối', unit: 'đ/kg', dec: 0, min: 0, max: 1e8 },
    { k: 'P3', sym: '<i>P</i><sub>3</sub>', name: 'Giá trị nước', unit: 'đ/m³', dec: 0, min: 0, max: 1e8 },
    { grp: 'Chi phí' },
    { k: 'ct', sym: '<i>c</i><sub>t</sub>', name: 'Trồng mới', unit: 'đ/cây', dec: 0, min: 0, max: 1e10 },
    { k: 'cb', sym: '<i>c</i><sub>b</sub>', name: 'Bảo dưỡng', unit: 'đ/cây/năm', dec: 0, min: 0, max: 1e9 }
];
const PF = Object.fromEntries(PLANT_FIELDS.filter(f => f.k).map(f => [f.k, f]));

// ---------- Số kiểu Việt Nam: 1.000 · 0,85 ----------
const viN = (x, d = 0) => (x == null || !isFinite(x)) ? '–' : x.toLocaleString('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d });
const viS = (x, d = 0) => (x == null || !isFinite(x)) ? '–' : (x < 0 ? '−' : '') + viN(Math.abs(x), d);     // dấu trừ đúng kiểu chữ
const viD = x => viS(Math.round(x)) + ' đ';
function viWords(x) {
    const a = Math.abs(x), s = x < 0 ? '−' : '';
    if (a >= 1e9) return `${s}${viN(a / 1e9, a >= 1e11 ? 0 : 2)} tỷ đồng`;
    if (a >= 1e6) return `${s}${viN(a / 1e6, a >= 1e8 ? 0 : 1)} triệu đồng`;
    if (a >= 1e3) return `${s}${viN(a / 1e3, 0)} nghìn đồng`;
    return `${s}${viN(a)} đồng`;
}
// đọc số gõ theo kiểu Việt (1.000 · 300.000 · 0,85) lẫn kiểu Anh (0.85)
function parseVi(str) {
    let s = String(str ?? '').trim().replace(/\s|đ$/g, '');
    if (!s) return NaN;
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s) || s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return /^-?\d*\.?\d+$/.test(s) ? parseFloat(s) : NaN;
}
// số ngẫu nhiên có hạt giống: cùng kịch bản luôn ra cùng một cảnh
function seeded(seed) {
    let a = seed >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// =====================================================================
// TRẠNG THÁI + CÔNG THỨC
// =====================================================================
const PLANT = {
    scn: 'mau', v: { ...PLANT_SCN[0].p }, use: { ...PLANT_SCN[0].use }, ward: null, page: 'calc', edited: false,
    year: 0, bad: {}
};
(function loadPlant() {
    const s = store.get(PLANT_KEY);
    if (!s || !PLANT_SCN.some(x => x.id === s.scn)) return;
    PLANT.scn = s.scn;
    for (const k in PF) if (isFinite(s.v?.[k])) PLANT.v[k] = s.v[k];
    for (const k of ['G1', 'G2', 'G3']) if (typeof s.use?.[k] === 'boolean') PLANT.use[k] = s.use[k];
    PLANT.edited = !!s.edited;
    PLANT.wardCode = s.ward || null;
})();
const plantScn = () => PLANT_SCN.find(x => x.id === PLANT.scn) || PLANT_SCN[0];
function savePlant() {
    store.set(PLANT_KEY, { scn: PLANT.scn, v: PLANT.v, use: PLANT.use, edited: PLANT.edited, ward: PLANT.ward != null ? META[PLANT.ward]?.ma_xa : null });
}

// 9 công thức tính lợi ích; t = số năm tính tới (mặc định T)
function plantCalc(v = PLANT.v, use = PLANT.use, t = v.T) {
    const { N, C, B, S: Sz, f, R, P1, P2, P3, ct, cb } = v;
    const CO2 = N * C * t / 1000;               // tấn CO2
    const O2 = CO2 * O2_RATIO;                  // tấn O2
    const Bt = N * B * t;                       // kg sinh khối
    const St = N * Sz * f;                      // m² bóng mát
    const V = N * R * t / 1000;                 // m³ nước mưa
    const G1 = CO2 * P1, G2 = N * B * t * P2, G3 = V * P3;
    const Cdt = N * ct, Cbd = N * cb * t;
    const gain = (use.G1 ? G1 : 0) + (use.G2 ? G2 : 0) + (use.G3 ? G3 : 0);
    return { t, CO2, O2, Bt, St, V, G1, G2, G3, Cdt, Cbd, gain, G: gain - Cdt - Cbd };
}
// năm hoà vốn: lợi ích ròng mỗi năm (đã trừ bảo dưỡng) bù được chi phí trồng
function breakEven(v = PLANT.v, use = PLANT.use) {
    const y1 = plantCalc(v, use, 1), perYear = y1.gain - v.N * v.cb;
    const inv = v.N * v.ct;
    if (inv <= 0) return perYear >= 0 ? 0 : Infinity;
    return perYear > 0 ? inv / perYear : Infinity;
}

// ---------- Gắn với bản đồ: tác động tại một phường ----------
// hồi quy nhiệt độ bề mặt theo NDVI giữa các phường (cùng khung thời gian đang xem trên bản đồ)
function lstNdviFit() {
    let n = 0, sx = 0, sy = 0;
    const pts = [];
    for (let i = 0; i < N; i++) { const x = CUR.V.NDVI[i], y = CUR.V.LST[i]; if (isFinite(x) && isFinite(y)) { pts.push([x, y]); sx += x; sy += y; n++; } }
    if (n < 3) return null;
    const mx = sx / n, my = sy / n;
    let sxy = 0, sxx = 0, syy = 0;
    for (const [x, y] of pts) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
    return { b: sxy / sxx, a: my - sxy / sxx * mx, r: sxy / Math.sqrt(sxx * syy), n };
}
function wardImpact(i, r = plantCalc()) {
    if (i == null || !CUR || !META[i]) return null;
    const m = META[i], area = (m.dtich_km2 || 0) * 1e6;
    const ndvi0 = CUR.V.NDVI[i], lst0 = CUR.V.LST[i];
    const p = area ? r.St / area : NaN, pc = clamp(p || 0, 0, 1);
    const ok = isFinite(ndvi0);
    const ndvi1 = ok ? ndvi0 + Math.max(0, pc * (CANOPY_NDVI - ndvi0)) : NaN;
    const fit = lstNdviFit();
    const dT = fit && ok ? fit.b * (ndvi1 - ndvi0) : NaN;
    // vượt thêm bao nhiêu phường về độ phủ xanh
    let passed = 0;
    if (ok) for (let j = 0; j < N; j++) { const x = CUR.V.NDVI[j]; if (j !== i && isFinite(x) && x > ndvi0 && x <= ndvi1) passed++; }
    // cần bao nhiêu cây để NDVI phường bằng trung bình các phường
    const target = wardAvg('NDVI');
    let need = null;
    if (ok && ndvi0 < target && v_ok(PLANT.v)) {
        const pNeed = (target - ndvi0) / (CANOPY_NDVI - ndvi0);
        const n = pNeed * area / (PLANT.v.S * PLANT.v.f);
        const mag = 10 ** Math.max(0, Math.floor(Math.log10(n)) - 1);
        need = Math.ceil(n / mag) * mag;          // làm tròn lên 2 chữ số có nghĩa
    }
    return { i, m, area, p, ndvi0, ndvi1, lst0, dT, fit, passed, target, need, perCap: m.dan_so ? r.St / m.dan_so : NaN };
}
const v_ok = v => v.S > 0 && v.f > 0;

// =====================================================================
// CẢNH CÂY MỌC (SVG): cây lớn dần theo năm, kéo thanh năm để xem từng giai đoạn
// =====================================================================
const SCENE_W = 960, SCENE_H = 214, GROUND = 168;
const TREE_SVG = {
    round: `<path class="tk" d="M0 0V-30M0-17l-8-9M0-22l7-8"/><g class="cn"><circle cx="-12" cy="-38" r="15"/><circle cx="12" cy="-40" r="14"/><circle cx="0" cy="-53" r="18"/></g><path class="lf" d="M-15-40l3 4M10-43l3 4M-3-58l3 4M6-52l3 4"/>`,
    tall: `<path class="tk" d="M0 0V-46M0-30l-9-10M0-36l8-9"/><g class="cn"><circle cx="-11" cy="-50" r="11"/><circle cx="11" cy="-52" r="11"/><ellipse cx="0" cy="-66" rx="18" ry="23"/></g><path class="lf" d="M-5-74l3 4M5-64l3 4M-8-58l3 4"/>`,
    mangrove: `<path class="tk" d="M0-6V-28M0-10q-10 4-14 16M0-10q-4 6-6 16M0-10q4 6 6 16M0-10q10 4 14 16"/><g class="cn"><ellipse cx="0" cy="-33" rx="21" ry="11"/><ellipse cx="2" cy="-42" rx="14" ry="9"/></g><path class="lf" d="M-11-34l3 3M6-44l3 3"/>`,
    shrub: `<rect class="pot" x="-9" y="-8" width="18" height="8" rx="1.5"/><g class="cn"><circle cx="-5" cy="-14" r="7"/><circle cx="5" cy="-15" r="7"/><circle cx="0" cy="-21" r="8"/></g>`
};
const Scene = {
    trees: [], key: '', raf: 0, playing: false, t0: 0, dur: 2800, svg: null, parts: [],

    // số cây vẽ: tăng theo log số cây thật (1 cây vẽ đại diện cho nhiều cây)
    count(Nt) { return clamp(Math.round(3.2 * Math.log10(Math.max(Nt, 1)) + 3), 4, 22); },
    layout(kind, Nt) {
        const n = this.count(Nt), rnd = seeded(kind.length * 977 + n), out = [];
        const tree = (x, y, s, type) => out.push({ x, y, s, type, d: rnd() * 0.16 });
        let ground = '';
        const hatch = (y0, y1) => { let h = ''; for (let x = 6; x < SCENE_W; x += 11) h += `M${x} ${y1}l8-${y1 - y0}`; return `<path class="hatch" d="${h}"/>`; };
        if (kind === 'street') {
            const gap = (SCENE_W - 120) / Math.max(1, n - 1);
            for (let j = 0; j < n; j++) tree(60 + j * gap, GROUND, 1.12 + rnd() * 0.08, 'tall');
            ground = `<path class="gl" d="M0 ${GROUND}H${SCENE_W}M0 ${GROUND + 9}H${SCENE_W}M0 ${SCENE_H - 6}H${SCENE_W}"/><path class="road" d="M0 ${GROUND + 9}H${SCENE_W}V${SCENE_H - 6}H0Z"/><path class="dash" d="M10 ${(GROUND + SCENE_H + 3) / 2}H${SCENE_W}"/>`;
            for (let j = 0; j < n; j++) ground += `<path class="kerb" d="M${60 + j * gap - 9} ${GROUND + 0.5}h18"/>`;
        } else if (kind === 'park') {
            const cell = (SCENE_W - 100) / n;
            for (let j = 0; j < n; j++) tree(50 + (j + 0.15 + rnd() * 0.7) * cell, GROUND - 10 + rnd() * 14, 0.8 + rnd() * 0.6, 'round');
            out.sort((a, b) => a.y - b.y);
            ground = `<path class="hill" d="M0 ${GROUND - 4}C180 ${GROUND - 22} 330 ${GROUND + 6} 520 ${GROUND - 8}S820 ${GROUND - 18} ${SCENE_W} ${GROUND - 2}V${SCENE_H}H0Z"/><path class="path" d="M300 ${SCENE_H}C340 ${GROUND + 24} 470 ${GROUND + 14} 520 ${GROUND + 4}"/>`;
            let tufts = '';
            for (let j = 0; j < 30; j++) { const x = rnd() * SCENE_W, y = GROUND + 8 + rnd() * 30; tufts += `M${x.toFixed(0)} ${y.toFixed(0)}l1.5-4M${(x + 3).toFixed(0)} ${y.toFixed(0)}l-.5-5`; }
            ground += `<path class="tuft" d="${tufts}"/>`;
        } else if (kind === 'mangrove') {
            const cell = (SCENE_W - 80) / n;
            for (let j = 0; j < n; j++) tree(40 + (j + 0.15 + rnd() * 0.7) * cell, GROUND + 2 + rnd() * 8, 0.95 + rnd() * 0.45, 'mangrove');
            out.sort((a, b) => a.y - b.y);
            let waves = '';
            for (let y = GROUND + 16; y < SCENE_H; y += 9) for (let x = (y % 2) * 30; x < SCENE_W; x += 62) waves += `M${x} ${y}q7-4 14 0t14 0`;
            ground = `<path class="water" d="M0 ${GROUND + 6}H${SCENE_W}V${SCENE_H}H0Z"/><path class="gl" d="M0 ${GROUND + 6}H${SCENE_W}"/><path class="wave" d="${waves}"/>`;
        } else if (kind === 'roof') {
            let x = 18, roofs = [];
            while (x < SCENE_W - 60) {
                const w = 74 + rnd() * 70, h = 34 + rnd() * 50;
                roofs.push({ x, w, h }); x += w + 8 + rnd() * 14;
            }
            let b = '';
            roofs.forEach(r => {
                b += `<rect class="bld" x="${r.x.toFixed(0)}" y="${(GROUND - r.h).toFixed(0)}" width="${r.w.toFixed(0)}" height="${r.h.toFixed(0)}"/>`;
                for (let wy = GROUND - r.h + 12; wy < GROUND - 10; wy += 15) for (let wx = r.x + 9; wx < r.x + r.w - 12; wx += 15) b += `<rect class="win" x="${wx.toFixed(0)}" y="${wy.toFixed(0)}" width="7" height="8"/>`;
            });
            for (let j = 0; j < n; j++) { const r = roofs[j % roofs.length], k = Math.floor(j / roofs.length); tree(r.x + 16 + ((k * 27 + rnd() * 10) % Math.max(10, r.w - 30)), GROUND - r.h, 1.15 + rnd() * 0.3, 'shrub'); }
            ground = `${b}<path class="gl" d="M0 ${GROUND}H${SCENE_W}"/>${hatch(GROUND, GROUND + 10)}`;
        } else {
            const gap = (SCENE_W - 140) / Math.max(1, n - 1);
            for (let j = 0; j < n; j++) tree(70 + j * gap + (rnd() - 0.5) * gap * 0.4, GROUND, 1.0 + rnd() * 0.36, 'round');
            ground = `<path class="gl" d="M0 ${GROUND}H${SCENE_W}"/>${hatch(GROUND, GROUND + 12)}`;
        }
        return { trees: out, ground };
    },
    // dấu chữ thập toạ độ như trên bản đồ khảo sát (cùng kiểu màn hình đăng nhập)
    crosses() { let d = ''; for (let y = 34; y < GROUND - 30; y += 56) for (let x = 40; x < SCENE_W; x += 96) { if (y < 80 && (x < 300 || x > SCENE_W - 300)) continue; d += `M${x - 4} ${y}h8M${x} ${y - 4}v8`; } return `<path class="cross" d="${d}"/>`; },
    build(box) {
        const sc = plantScn(), key = `${sc.scene}|${this.count(PLANT.v.N)}`;
        if (this.svg && this.key === key && box.contains(this.svg)) return;
        this.key = key;
        const L = this.layout(sc.scene, PLANT.v.N);
        this.trees = L.trees;
        const parts = this.trees.map((t, j) => `<g class="tr t-${t.type}" data-j="${j}" transform="translate(${t.x.toFixed(1)} ${t.y.toFixed(1)}) scale(0)">${TREE_SVG[t.type]}</g>`).join('');
        let co2 = '';
        for (let j = 0; j < 16; j++) co2 += `<circle class="co2" r="2.2" cx="-20" cy="-20"/>`;
        box.innerHTML = `<svg class="pl-svg" viewBox="0 0 ${SCENE_W} ${SCENE_H}" preserveAspectRatio="xMidYMax slice" role="img" aria-label="Minh hoạ cây lớn dần theo năm">
            ${this.crosses()}<g class="gnd">${L.ground}</g><g class="co2s">${co2}</g><g class="trees">${parts}</g></svg>`;
        this.svg = box.querySelector('svg');
        this.parts = [...this.svg.querySelectorAll('.tr')];
        this.dots = [...this.svg.querySelectorAll('.co2')];
        this.svg.classList.add('is-' + sc.scene);
    },
    // độ lớn của cây ở năm y (0..T): mọc nhanh lúc đầu rồi chậm dần
    grow(tr, y, T) {
        const u = clamp((y / T - tr.d) / (1 - tr.d), 0, 1);
        if (y / T < tr.d || u <= 0) return 0;
        return 0.16 + 0.84 * (1 - Math.exp(-3.2 * u)) / (1 - Math.exp(-3.2));
    },
    draw(y, now = performance.now()) {
        const T = PLANT.v.T || 1;
        this.parts.forEach((g, j) => {
            const tr = this.trees[j];
            let s = this.grow(tr, y, T) * tr.s;
            // lúc mới nhú: nảy lên một chút (chỉ khi đang chạy)
            if (this.playing && s > 0) {
                if (tr.born == null) tr.born = now;
                s *= springOut(Math.min(1, (now - tr.born) / 520));
            }
            g.setAttribute('transform', `translate(${tr.x.toFixed(1)} ${tr.y.toFixed(1)}) scale(${s.toFixed(3)})`);
        });
        this.drawCo2(now);
        PLANT.year = y;
        renderYearReadout(y);
    },
    // CO2 trong không khí bị tán cây hút vào (chỉ khi đang chạy)
    drawCo2(now) {
        if (!this.dots) return;
        if (!this.playing || !this.trees.length) { this.dots.forEach(d => d.setAttribute('opacity', 0)); return; }
        this.dots.forEach((d, j) => {
            const tr = this.trees[(j * 7) % this.trees.length], per = 1300, ph = ((now / per) + j / this.dots.length) % 1;
            const sx = tr.x + Math.sin(j * 12.9) * 70, sy = 14 + (j % 5) * 9;
            const tx = tr.x, ty = tr.y - 46 * tr.s;
            const e = easeInOut(ph);
            d.setAttribute('cx', (sx + (tx - sx) * e).toFixed(1));
            d.setAttribute('cy', (sy + (ty - sy) * e).toFixed(1));
            d.setAttribute('opacity', (Math.sin(ph * Math.PI) * 0.55).toFixed(2));
        });
    },
    play() {
        cancelAnimationFrame(this.raf);
        this.trees.forEach(t => t.born = null);
        const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const T = PLANT.v.T;
        if (reduce) { this.playing = false; this.draw(T); setYearInput(T); return; }
        this.playing = true; this.t0 = performance.now();
        $('#plScene')?.classList.add('playing');
        const tick = now => {
            const p = clamp((now - this.t0) / this.dur, 0, 1), y = T * easeInOut(p);
            this.draw(y, now); setYearInput(y);
            if (p < 1) this.raf = requestAnimationFrame(tick);
            else { this.playing = false; this.draw(T); $('#plScene')?.classList.remove('playing'); }
        };
        this.raf = requestAnimationFrame(tick);
    },
    stop() { cancelAnimationFrame(this.raf); this.playing = false; $('#plScene')?.classList.remove('playing'); this.drawCo2(0); }
};
// số chạy tới giá trị mới; from = 0 khi "Tính lợi ích" để số liệu lớn dần cùng hàng cây
function rollNum(el, to, dec, dur, from) {
    const a = from ?? parseFloat(el.dataset.v);
    el.dataset.v = to;
    const tok = el._plTok = (el._plTok || 0) + 1;
    if (!isFinite(a) || a === to || !dur || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { el.textContent = viS(to, dec); return; }
    const t0 = performance.now();
    const tick = now => {
        if (tok !== el._plTok) return;
        const p = clamp((now - t0) / dur, 0, 1);
        el.textContent = viS(a + (to - a) * easeInOut(p), dec);
        if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}
function setYearInput(y) { const r = $('#plYear'); if (r) { r.max = PLANT.v.T; r.value = y; r.style.setProperty('--p', (y / (PLANT.v.T || 1) * 100).toFixed(1) + '%'); } }
function renderYearReadout(y) {
    const el = $('#plYearNow'); if (!el) return;
    const yr = Math.min(PLANT.v.T, Math.round(y * 10) / 10), r = plantCalc(PLANT.v, PLANT.use, yr);
    const whole = Math.floor(yr + 1e-6);
    el.querySelector('b').textContent = yr <= 0 ? 'Lúc trồng' : `Năm thứ ${whole}`;
    $('#plYearCo2').textContent = `${viN(r.CO2, 1)} tấn CO₂ đã hấp thụ`;
    const g = $('#plYearNet');
    g.textContent = `lợi ích ròng ${viWords(r.G)}`;
    g.classList.toggle('neg', r.G < 0);
}

// =====================================================================
// GIAO DIỆN
// =====================================================================
function openPlant(page = PLANT.page, opt = {}) {
    if (!CUR) return;
    closeMenu(); closePalette();
    if (opt.ward !== undefined) PLANT.ward = opt.ward;
    else if (PLANT.ward == null) PLANT.ward = S.selected ?? wardFromCode(PLANT.wardCode) ?? leastGreenWard();
    $('#plantModal').hidden = false;
    showPlantPage(page, true);
    Backend.log('Mở mục Trồng cây xanh');
}
function closePlant() { if ($('#plantModal').hidden) return false; Scene.stop(); $('#plantModal').hidden = true; return true; }
const wardFromCode = code => { if (!code) return null; const m = META.find(x => String(x.ma_xa) === String(code)); return m ? m.i : null; };
function leastGreenWard() {
    const V = CUR.V.NDVI; let best = null;
    for (let i = 0; i < N; i++) if (isFinite(V[i]) && (best == null || V[i] < V[best])) best = i;
    return best;
}
function showPlantPage(p, fresh, keepScroll) {
    PLANT.page = p;
    $$('#plantNav button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
    const el = $('#plantMain'), top = el.scrollTop;
    Scene.stop(); Scene.svg = null;
    el.onclick = null;
    if (p === 'formula') el.innerHTML = formulaPage();
    else if (p === 'spec') el.innerHTML = specPage();
    else { el.innerHTML = calcPage(); bindCalc(); }
    el.scrollTop = keepScroll ? top : 0;
    if (!keepScroll) { el.classList.remove('pl-in'); void el.offsetWidth; el.classList.add('pl-in'); }
    if (p === 'calc') { Scene.build($('#plScene .stage-svg')); if (fresh !== false) replay(); else { updatePlant(); Scene.draw(PLANT.v.T); setYearInput(PLANT.v.T); } }
    if (p === 'formula') bindFormula();
    if (p === 'spec') bindSpec();
}

// ---------- Trang "Tính lợi ích" ----------
function scnGlyph(kind) {
    const t = { row: 'round', street: 'tall', park: 'round', mangrove: 'mangrove', roof: 'shrub' }[kind];
    const ground = kind === 'mangrove' ? '<path class="water" d="M-30 2H30V14H-30Z"/>' : kind === 'roof' ? '<rect class="bld" x="-16" y="0" width="32" height="14"/>' : '<path class="gl" d="M-26 0H26"/>';
    return `<svg viewBox="-28 -78 56 92" aria-hidden="true">${ground}<g class="tr t-${t}" transform="${kind === 'roof' ? 'translate(0 0) scale(1.5)' : 'scale(1)'}">${TREE_SVG[t]}</g></svg>`;
}
function wardOptions() {
    const groups = {};
    META.forEach(m => (groups[m.loai] = groups[m.loai] || []).push(m));
    return `<option value="">Không gắn với phường, xã</option>` + Object.keys(groups).map(g => `<optgroup label="${esc(g)}">${groups[g].sort((a, b) => a.ten_xa.localeCompare(b.ten_xa, 'vi')).map(m => `<option value="${m.i}" ${m.i === PLANT.ward ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</optgroup>`).join('');
}
function calcPage() {
    const sc = plantScn();
    const fields = PLANT_FIELDS.map(f => f.grp ? `<div class="pl-grp">${f.grp}</div>` :
        `<label class="pl-fld" data-k="${f.k}"><span class="nm">${f.name} <span class="sym">${f.sym}</span></span>
            <span class="in"><input inputmode="decimal" autocomplete="off" data-k="${f.k}" value="${viN(PLANT.v[f.k], decOf(PLANT.v[f.k]))}" aria-label="${f.name}"><em>${f.unit}</em></span></label>`).join('');
    return `
    <div class="pl-head">
        <div><h3>Lợi ích trồng cây xanh</h3><p class="d">Chọn kịch bản, đổi số nào kết quả tính lại ngay số đó. Gắn với một phường để xem tác động trên bản đồ.</p></div>
    </div>
    <div class="pl-scene" id="plScene">
        <div class="stage-svg"></div>
        <div class="pl-now" id="plYearNow"><b>Lúc trồng</b><span id="plYearCo2"></span><span id="plYearNet"></span></div>
        <div class="pl-where" id="plWhere"></div>
        <div class="pl-scrub">
            <button class="pl-play" id="plPlay" title="Trồng lại từ đầu"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 4l10 6-10 6z"/></svg></button>
            <span class="lo">Năm 0</span>
            <input type="range" id="plYear" min="0" max="${PLANT.v.T}" step="0.05" value="0" aria-label="Kéo để xem cây ở từng năm">
            <span class="hi" id="plYearMax">Năm ${PLANT.v.T}</span>
        </div>
    </div>
    <div class="pl-cols">
        <section class="pl-left">
            <div class="pl-h">Kịch bản trồng cây</div>
            <div class="pl-scns" id="plScns" role="radiogroup" aria-label="Kịch bản trồng cây">
                ${PLANT_SCN.map(s => `<button role="radio" aria-checked="${s.id === sc.id}" class="pl-scn ${s.id === sc.id ? 'on' : ''}" data-id="${s.id}">${scnGlyph(s.scene)}<span><b>${s.name}</b><small>${s.note}</small></span></button>`).join('')}
            </div>
            <div class="pl-edited" id="plEdited" hidden>Đã chỉnh thông số của kịch bản này. <button class="lnk" id="plReset">Khôi phục số mặc định</button></div>
            <div class="pl-h">Nơi trồng</div>
            <select class="sel pl-ward" id="plWard" aria-label="Phường, xã nơi trồng">${wardOptions()}</select>
            <div class="pl-h">Thông số <span>giá trị tham khảo, nên thay bằng số khảo sát thực tế</span></div>
            <div class="pl-fields" id="plFields">${fields}</div>
            <div class="pl-err" id="plErr" role="alert"></div>
            <button class="btn primary pl-go" id="plGo"><i class="fa-solid fa-seedling"></i>Tính lợi ích</button>
        </section>
        <section class="pl-right">
            <div class="pl-h">Kết quả ước tính <span id="plAfter"></span></div>
            <div class="pl-res" id="plRes"></div>
            <div class="pl-total" id="plTotal"></div>
            <div class="pl-h">Lợi ích ròng theo năm <span id="plBeTxt"></span></div>
            <canvas class="pl-be" id="plBe" height="120"></canvas>
            <p class="note pl-negnote" id="plNegNote" hidden>Công thức chỉ quy đổi ra tiền phần carbon, sinh khối và nước mưa. Lợi ích làm mát, sức khoẻ, cảnh quan của cây đô thị chưa được tính, nên với chi phí trồng và chăm sóc ở thành phố, tổng có thể âm.</p>
            <div class="pl-h">Tác động tại phường, xã <span>theo số liệu Landsat đang xem</span></div>
            <div class="pl-gis" id="plGis"></div>
            <div class="pl-acts">
                <button class="btn idx-green" id="plMap"><i class="fa-solid fa-map-location-dot"></i>Xem cây trên bản đồ</button>
                <button class="btn" id="plXlsx"><i class="fa-solid fa-file-excel"></i>Tải Excel</button>
            </div>
        </section>
    </div>`;
}
const RES_ROWS = [
    { k: 'CO2', ic: 'fa-cloud', name: 'CO₂ hấp thụ', unit: 'tấn', dec: 2 },
    { k: 'O2', ic: 'fa-wind', name: 'O₂ tạo ra', unit: 'tấn', dec: 2 },
    { k: 'Bt', ic: 'fa-tree', name: 'Sinh khối tăng thêm', unit: 'kg', dec: 0 },
    { k: 'St', ic: 'fa-umbrella', name: 'Diện tích bóng mát', unit: 'm²', dec: 0 },
    { k: 'V', ic: 'fa-droplet', name: 'Nước mưa giữ lại', unit: 'm³', dec: 0 },
    { k: 'G1', ic: 'fa-coins', name: 'Giá trị carbon', sym: '<i>G</i><sub>1</sub>', unit: 'đ', dec: 0, use: 'G1' },
    { k: 'G2', ic: 'fa-coins', name: 'Giá trị sinh khối', sym: '<i>G</i><sub>2</sub>', unit: 'đ', dec: 0, use: 'G2' },
    { k: 'G3', ic: 'fa-coins', name: 'Giá trị nước mưa giữ lại', sym: '<i>G</i><sub>3</sub>', unit: 'đ', dec: 0, use: 'G3' },
    { k: 'Cdt', ic: 'fa-trowel', name: 'Chi phí trồng', sym: '<i>C</i><sub>đầu tư</sub>', unit: 'đ', dec: 0, cost: true },
    { k: 'Cbd', ic: 'fa-screwdriver-wrench', name: 'Chi phí bảo dưỡng', sym: '<i>C</i><sub>bảo dưỡng</sub>', unit: 'đ', dec: 0, cost: true }
];
function bindCalc() {
    $('#plScns').onclick = e => { const b = e.target.closest('.pl-scn'); if (b) setScenario(b.dataset.id); };
    $('#plScns').onkeydown = e => {
        if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
        e.preventDefault();
        const j = PLANT_SCN.findIndex(s => s.id === PLANT.scn), n = PLANT_SCN.length;
        setScenario(PLANT_SCN[(j + (e.key === 'ArrowDown' ? 1 : n - 1)) % n].id);
        $('#plScns .pl-scn.on')?.focus();
    };
    $('#plReset').onclick = () => setScenario(PLANT.scn, true);
    $('#plWard').onchange = e => { PLANT.ward = e.target.value === '' ? null : +e.target.value; savePlant(); updatePlant(); };
    let deb = 0;
    $('#plFields').addEventListener('input', e => {
        const inp = e.target.closest('input[data-k]'); if (!inp) return;
        clearTimeout(deb);
        deb = setTimeout(() => readField(inp), 120);
    });
    $('#plFields').addEventListener('focusout', e => {
        const inp = e.target.closest('input[data-k]'); if (!inp) return;
        clearTimeout(deb); readField(inp);
        const f = PF[inp.dataset.k];
        if (!PLANT.bad[f.k]) inp.value = viN(PLANT.v[f.k], f.dec === 0 ? 0 : decOf(PLANT.v[f.k]));
    });
    $('#plFields').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); if (!Object.keys(PLANT.bad).length) replay(); } });
    $('#plGo').onclick = () => { if (Object.keys(PLANT.bad).length) { $('#plFields .bad input')?.focus(); return; } replay(); };
    $('#plPlay').onclick = replay;
    $('#plYear').oninput = e => { Scene.stop(); Scene.draw(+e.target.value); setYearInput(+e.target.value); };
    $('#plRes').onchange = e => { const c = e.target.closest('input[data-use]'); if (!c) return; PLANT.use[c.dataset.use] = c.checked; PLANT.edited = true; savePlant(); updatePlant(); };
    $('#plMap').onclick = () => { if (PLANT.ward == null) { toast('Chọn phường, xã ở mục Nơi trồng để rắc cây lên bản đồ.', 'info'); $('#plWard').focus(); return; } closePlant(); PlantMap.show(PLANT.ward); };
    $('#plXlsx').onclick = e => btnRun(e.currentTarget, plantXlsx);
    $('#plGis').onclick = e => {
        const b = e.target.closest('[data-need]');
        if (b) { PLANT.v.N = +b.dataset.need; PLANT.edited = true; $(`#plFields input[data-k="N"]`).value = viN(PLANT.v.N); savePlant(); Scene.build($('#plScene .stage-svg')); replay(); }
        const w = e.target.closest('[data-show]');
        if (w) { closePlant(); PlantMap.show(PLANT.ward); }
    };
}
// một nhịp duy nhất: cây mọc từ hạt, năm chạy 0 -> T, mọi con số chạy từ 0 tới kết quả cùng lúc
function replay() { updatePlant('play'); Scene.play(); }
const decOf = x => Number.isInteger(x) ? 0 : Math.min(3, (String(x).split('.')[1] || '').length);
function readField(inp) {
    const f = PF[inp.dataset.k], v = parseVi(inp.value), wrap = inp.closest('.pl-fld');
    let msg = '';
    if (!isFinite(v)) msg = `${f.name}: nhập một số, ví dụ ${viN(PLANT_SCN[0].p[f.k], f.dec === 0 ? 0 : 2)}`;
    else if (v < f.min || v > f.max) msg = `${f.name} phải từ ${viN(f.min, decOf(f.min))} đến ${viN(f.max, decOf(f.max))} ${f.k === 'f' ? '' : f.unit}`.trim();
    else if (f.dec === 0 && f.k === 'T' && !Number.isInteger(v)) msg = 'Số năm phải là số nguyên';
    wrap.classList.toggle('bad', !!msg);
    let tip = wrap.querySelector('.msg');
    if (msg && !tip) { tip = document.createElement('small'); tip.className = 'msg'; wrap.appendChild(tip); }
    if (tip) { tip.textContent = msg; tip.hidden = !msg; }
    if (msg) PLANT.bad[f.k] = msg; else delete PLANT.bad[f.k];
    $('#plErr').textContent = Object.keys(PLANT.bad).length ? 'Sửa ô viền đỏ để tính tiếp; kết quả đang giữ theo số hợp lệ gần nhất.' : '';
    if (msg) return;
    const val = f.k === 'N' ? Math.round(v) : v;
    if (val === PLANT.v[f.k]) return;
    PLANT.v[f.k] = val; PLANT.edited = true;
    savePlant();
    if (f.k === 'N') { const old = Scene.key; Scene.build($('#plScene .stage-svg')); if (Scene.key !== old) Scene.draw(PLANT.v.T); }
    if (f.k === 'T') { $('#plYearMax').textContent = `Năm ${PLANT.v.T}`; Scene.draw(PLANT.v.T); setYearInput(PLANT.v.T); }
    updatePlant('soft');
}
function setScenario(id, reset) {
    const sc = PLANT_SCN.find(s => s.id === id); if (!sc) return;
    const changed = id !== PLANT.scn;
    if (!changed && !reset) return;
    PLANT.scn = id; PLANT.v = { ...sc.p }; PLANT.use = { ...sc.use }; PLANT.edited = false; PLANT.bad = {};
    // rừng ngập mặn chỉ hợp ở vùng ven biển -> tự chuyển sang xã Cần Giờ
    if (sc.place && (PLANT.ward == null || META[PLANT.ward].nkey !== sc.place)) {
        const m = META.find(x => x.nkey === sc.place);
        if (m) { PLANT.autoFrom = PLANT.ward; PLANT.autoTo = m.i; PLANT.ward = m.i; toast(`Đã chuyển nơi trồng sang <b>${esc(m.name)}</b> cho hợp với rừng ngập mặn.`, 'info', 3000); }
    } else if (!sc.place && PLANT.autoTo != null && PLANT.ward === PLANT.autoTo) { PLANT.ward = PLANT.autoFrom ?? null; }
    if (!sc.place) PLANT.autoTo = null;
    savePlant();
    showPlantPage('calc', true, true);
}
// anim: không có = đổi tức thì · 'soft' = số chạy ngắn · 'play' = chạy từ 0 cùng nhịp cảnh cây mọc
function updatePlant(anim) {
    const sc = plantScn(), r = plantCalc();
    const dur = anim === 'play' ? Scene.dur : anim ? 650 : 0, from0 = anim === 'play' ? 0 : undefined;
    $$('#plScns .pl-scn').forEach(b => { const on = b.dataset.id === sc.id; b.classList.toggle('on', on); b.setAttribute('aria-checked', on); });
    $('#plEdited').hidden = !PLANT.edited;
    $('#plAfter').textContent = `sau ${PLANT.v.T} năm`;
    // danh sách chỉ tiêu
    const box = $('#plRes');
    if (!box.children.length) box.innerHTML = RES_ROWS.map(x => `<div class="pl-row ${x.cost ? 'cost' : ''} ${x.use ? 'money' : ''}" data-k="${x.k}">
            <i class="fa-solid ${x.ic}"></i><span class="nm">${x.name}${x.sym ? ` <span class="sym">${x.sym}</span>` : ''}</span>
            ${x.use ? `<label class="mini-toggle" title="Cộng vào tổng lợi ích"><span class="switch"><input type="checkbox" data-use="${x.use}"><span></span></span></label>` : '<span></span>'}
            <b class="v" data-v="0">–</b><em>${x.unit}</em></div>`).join('');
    RES_ROWS.forEach(x => {
        const row = box.querySelector(`[data-k="${x.k}"]`), el = row.querySelector('.v');
        const val = x.cost ? -r[x.k] : r[x.k];
        if (x.use) { const c = row.querySelector('input'); c.checked = !!PLANT.use[x.use]; row.classList.toggle('off', !PLANT.use[x.use]); }
        row.hidden = x.cost && r[x.k] === 0 && !PLANT.v[x.k === 'Cdt' ? 'ct' : 'cb'];
        rollNum(el, val, x.dec, dur, from0);
    });
    // tổng
    const tot = $('#plTotal');
    if (!tot.firstChild) tot.innerHTML = `<div class="k">Tổng lợi ích quy đổi <small>giả định</small></div><div class="v"><b id="plG" data-v="0">–</b><em>đ</em></div><div class="w" id="plGw"></div><div class="f" id="plGf"></div>`;
    const g = $('#plG');
    rollNum(g, r.G, 0, dur, from0);
    tot.classList.toggle('neg', r.G < 0);
    $('#plGw').textContent = `khoảng ${viWords(r.G)}`;
    const parts = ['G1', 'G2', 'G3'].filter(k => PLANT.use[k]).map(k => `<i>G</i><sub>${k[1]}</sub>`);
    $('#plGf').innerHTML = `= ${parts.join(' + ') || '0'}${r.Cdt ? ' − <i>C</i><sub>đầu tư</sub>' : ''}${r.Cbd ? ' − <i>C</i><sub>bảo dưỡng</sub>' : ''}`;
    if (anim === 'play') { tot.classList.remove('flash'); void tot.offsetWidth; tot.style.setProperty('--fd', Scene.dur + 'ms'); tot.classList.add('flash'); }
    // nơi trồng (trên cảnh)
    const m = PLANT.ward != null ? META[PLANT.ward] : null;
    $('#plWhere').innerHTML = `<b>${esc(sc.name)}</b><span>${viN(PLANT.v.N)} cây${m ? ` tại ${esc(m.name)}` : ''}</span>`;
    $('#plWard').value = PLANT.ward == null ? '' : PLANT.ward;
    drawBreakEven();
    $('#plNegNote').hidden = !(r.G < 0 && (r.Cdt + r.Cbd) > 0);
    renderGis(r);
    renderYearReadout(PLANT.year);
}
// biểu đồ lợi ích ròng theo năm: bắt đầu âm (chi phí trồng), cắt trục 0 ở năm hoà vốn
function drawBreakEven() {
    const cv = $('#plBe'); if (!cv) return;
    const T = PLANT.v.T, be = breakEven();
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 420, H = cv.clientHeight || 120;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const ys = [...Array(T + 1).keys()].map(t => plantCalc(PLANT.v, PLANT.use, t).G);
    const lo = Math.min(0, ...ys), hi = Math.max(0, ...ys), span = (hi - lo) || 1;
    const L = 8, R = 8, top = 14, bot = 20;
    const X = t => L + (W - L - R) * t / Math.max(1, T), Y = v => top + (H - top - bot) * (hi - v) / span;
    const ink = THEME.css('--muted'), line = THEME.css('--line'), green = THEME.css('--ndvi'), bad = THEME.css('--bad');
    g.font = "600 11px 'Source Sans 3', sans-serif"; g.fillStyle = ink; g.textAlign = 'center';
    for (let t = 0; t <= T; t += Math.max(1, Math.ceil(T / 10))) { g.fillText(t, X(t), H - 5); g.fillStyle = line; g.fillRect(X(t), Y(0) - 2, 1, 4); g.fillStyle = ink; }
    g.strokeStyle = THEME.css('--line-2'); g.lineWidth = 1; g.beginPath(); g.moveTo(L, Y(0) + .5); g.lineTo(W - R, Y(0) + .5); g.stroke();
    // vùng âm (đỏ nhạt) và dương (xanh nhạt)
    const area = (sign, col) => {
        g.save(); g.beginPath(); g.rect(0, sign > 0 ? 0 : Y(0), W, sign > 0 ? Y(0) : H); g.clip();
        g.beginPath(); g.moveTo(X(0), Y(0)); ys.forEach((v, t) => g.lineTo(X(t), Y(v))); g.lineTo(X(T), Y(0)); g.closePath();
        g.fillStyle = col; g.globalAlpha = 0.16; g.fill(); g.restore();
    };
    area(1, green); area(-1, bad);
    g.globalAlpha = 1; g.lineWidth = 2; g.strokeStyle = THEME.css('--ink'); g.lineJoin = 'round'; g.beginPath();
    ys.forEach((v, t) => t ? g.lineTo(X(t), Y(v)) : g.moveTo(X(t), Y(v))); g.stroke();
    if (isFinite(be) && be > 0 && be <= T) {
        g.fillStyle = green; g.beginPath(); g.arc(X(be), Y(0), 4.5, 0, 7); g.fill();
        g.fillStyle = THEME.css('--ink'); g.textAlign = be > T * 0.75 ? 'right' : 'left';
        g.fillText(`hoà vốn ~ năm ${viN(be, 1)}`, X(be) + (be > T * 0.75 ? -8 : 8), Y(0) - 7);
    }
    $('#plBeTxt').textContent = !isFinite(be) ? 'chưa hoà vốn' : be === 0 ? 'có lãi ngay từ năm đầu' : be <= T ? `hoà vốn sau khoảng ${viN(be, 1)} năm` : `cần khoảng ${viN(be, 1)} năm để hoà vốn`;
}
function renderGis(r) {
    const el = $('#plGis');
    const w = wardImpact(PLANT.ward, r);
    if (!w) { el.innerHTML = `<p class="note">Chọn một phường, xã ở mục <b>Nơi trồng</b> để ước tính tỉ lệ phủ tán, NDVI và nhiệt độ bề mặt sau khi trồng.</p>`; return; }
    const pctTxt = !isFinite(w.p) ? '–' : w.p >= 1 ? 'vượt diện tích phường' : w.p < 0.0001 ? 'dưới 0,01 %' : viN(w.p * 100, w.p < 0.01 ? 3 : 2) + ' %';
    const fit = w.fit, dT = w.dT;
    const dTtxt = !isFinite(dT) ? '–' : Math.abs(dT) < 0.005 ? 'dưới 0,01 °C' : `${viS(dT, 2)} °C`;
    const nd = (x) => fmtVi('NDVI', x);
    const barW = x => clamp((x - CFG.NDVI.min) / (CFG.NDVI.max - CFG.NDVI.min), 0, 1) * 100;
    el.innerHTML = `
        <div class="pl-gh"><b>${esc(w.m.name)}</b><span>${viN(w.m.dtich_km2, 2)} km², ${fmtInt(w.m.dan_so)} người</span>
            <button class="icon-btn sm ghost" data-show="1" title="Xem trên bản đồ"><i class="fa-solid fa-location-arrow"></i></button></div>
        <div class="pl-ndvi" title="NDVI trung bình của phường trước và sau khi trồng (ước tính)">
            <span class="lab">Phủ xanh NDVI</span>
            <span class="bar"><i class="a" style="width:${barW(w.ndvi0)}%"></i><i class="b" style="left:${barW(w.ndvi0)}%;width:${Math.max(0, barW(w.ndvi1) - barW(w.ndvi0))}%"></i><i class="avg" style="left:${barW(w.target)}%" title="Trung bình các phường ${nd(w.target)}"></i></span>
            <span class="val">${nd(w.ndvi0)} <i class="fa-solid fa-arrow-right-long"></i> <b>${nd(w.ndvi1)}</b></span>
        </div>
        <table class="info-t pl-gt">
            <tr><td>Tán cây thêm</td><td><b>${viN(r.St)} m²</b>, bằng ${pctTxt} diện tích phường</td></tr>
            <tr><td>Bình quân đầu người</td><td>thêm ${viN(w.perCap, w.perCap < 1 ? 2 : 1)} m² cây xanh mỗi người</td></tr>
            <tr><td>Nhiệt độ bề mặt</td><td><b class="${dT < -0.004 ? 'down' : ''}">${dTtxt}</b> so với ${fmtViU('LST', w.lst0)} hiện tại${fit ? `<small>ước tính thô từ tương quan NDVI và nhiệt độ của ${fit.n} phường, xã (r = ${viN(fit.r, 2)}), không phải mô phỏng vi khí hậu</small>` : ''}</td></tr>
            <tr><td>Xếp hạng phủ xanh</td><td>${w.passed ? `vượt thêm <b>${w.passed}</b> phường, xã` : 'chưa vượt thêm phường, xã nào'}</td></tr>
        </table>
        ${w.need ? `<div class="pl-need"><span>Muốn NDVI của phường bằng trung bình các phường (${nd(w.target)}) cần khoảng <b>${viN(w.need)} cây</b> loại này.</span><button class="btn" data-need="${w.need}">Dùng số này</button></div>`
            : isFinite(w.ndvi0) && w.ndvi0 >= w.target ? `<p class="note">Phường này đã xanh hơn trung bình các phường (${nd(w.ndvi0)} so với ${nd(w.target)}).</p>` : ''}`;
}

// ---------- Trang "Công thức" ----------
const frac = (a, b) => `<span class="frac"><span>${a}</span><span>${b}</span></span>`;
function formulaRows(v = PLANT.v, r = plantCalc()) {
    const n = (x, d = 0) => viN(x, d), N_ = n(v.N), T_ = n(v.T);
    return [
        { name: 'CO₂ hấp thụ', f: `<i>CO</i><sub>2</sub> = ${frac('<i>N</i> × <i>C</i> × <i>T</i>', '1000')}`, s: `${frac(`${N_} × ${n(v.C, decOf(v.C))} × ${T_}`, '1000')}`, r: `${n(r.CO2, 2)} tấn CO₂` },
        { name: 'O₂ tạo ra', f: `<i>O</i><sub>2</sub> = <i>CO</i><sub>2</sub> × 0,727`, s: `${n(r.CO2, 2)} × ${frac('32', '44')}`, r: `${n(r.O2, 2)} tấn O₂` },
        { name: 'Sinh khối tăng thêm', f: `<i>B</i><sub>total</sub> = <i>N</i> × <i>B</i> × <i>T</i>`, s: `${N_} × ${n(v.B, decOf(v.B))} × ${T_}`, r: `${n(r.Bt)} kg` },
        { name: 'Diện tích bóng mát', f: `<i>S</i><sub>total</sub> = <i>N</i> × <i>S</i> × <i>f</i>`, s: `${N_} × ${n(v.S, decOf(v.S))} × ${n(v.f, decOf(v.f))}`, r: `${n(r.St)} m²` },
        { name: 'Nước mưa giữ lại', f: `<i>V</i> = ${frac('<i>N</i> × <i>R</i> × <i>T</i>', '1000')}`, s: `${frac(`${N_} × ${n(v.R, decOf(v.R))} × ${T_}`, '1000')}`, r: `${n(r.V)} m³` },
        { name: 'Giá trị carbon', f: `<i>G</i><sub>1</sub> = <i>CO</i><sub>2</sub> × <i>P</i><sub>1</sub>`, s: `${n(r.CO2, 2)} × ${n(v.P1)}`, r: viD(r.G1) },
        { name: 'Giá trị sinh khối', f: `<i>G</i><sub>2</sub> = <i>N</i> × <i>B</i> × <i>T</i> × <i>P</i><sub>2</sub>`, s: `${N_} × ${n(v.B, decOf(v.B))} × ${T_} × ${n(v.P2)}`, r: viD(r.G2) },
        { name: 'Giá trị giảm dòng chảy tràn', f: `<i>G</i><sub>3</sub> = <i>V</i> × <i>P</i><sub>3</sub>`, s: `${n(r.V)} × ${n(v.P3)}`, r: viD(r.G3) },
        { name: 'Chi phí', f: `<i>C</i><sub>đầu tư</sub> = <i>N</i> × <i>c</i><sub>t</sub>;&nbsp; <i>C</i><sub>bảo dưỡng</sub> = <i>N</i> × <i>c</i><sub>b</sub> × <i>T</i>`, s: `${N_} × ${n(v.ct)};&nbsp; ${N_} × ${n(v.cb)} × ${T_}`, r: `${viD(r.Cdt)}; ${viD(r.Cbd)}` },
        {
            name: 'Tổng lợi ích (quy đổi)', total: true, f: `<i>G</i><sub>tổng</sub> = <i>G</i><sub>1</sub> + <i>G</i><sub>2</sub> + <i>G</i><sub>3</sub> − <i>C</i><sub>đầu tư</sub> − <i>C</i><sub>bảo dưỡng</sub>`,
            s: ['G1', 'G2', 'G3'].map(k => PLANT.use[k] ? n(r[k]) : `<s title="Không cộng vào tổng">${n(r[k])}</s>`).join(' + ') + ` − ${n(r.Cdt)} − ${n(r.Cbd)}`, r: viD(r.G)
        }
    ];
}
function formulaPage() {
    const sc = plantScn();
    const sym = [
        ['<i>N</i>', 'Số cây trồng (cây)'], ['<i>T</i>', 'Số năm (năm)'], ['<i>C</i>', 'CO₂ hấp thụ mỗi cây mỗi năm (kg)'], ['<i>B</i>', 'Sinh khối tăng thêm mỗi cây mỗi năm (kg)'],
        ['<i>S</i>', 'Diện tích tán mỗi cây (m²)'], ['<i>R</i>', 'Nước mưa giữ lại mỗi cây mỗi năm (lít)'], ['<i>f</i>', 'Hệ số tán không chồng lấn (0–1)'],
        ['<i>P</i><sub>1</sub>', 'Giá carbon (đ/tấn CO₂)'], ['<i>P</i><sub>2</sub>', 'Giá sinh khối (đ/kg)'], ['<i>P</i><sub>3</sub>', 'Giá trị nước (đ/m³)'],
        ['<i>c</i><sub>t</sub>, <i>c</i><sub>b</sub>', 'Đơn giá trồng (đ/cây), bảo dưỡng (đ/cây/năm)'], ['<i>C</i><sub>đầu tư</sub>, <i>C</i><sub>bảo dưỡng</sub>', 'Tổng chi phí (đồng)']
    ];
    return `
    <h3>Công thức tính</h3>
    <p class="d">Cột "Thay số" lấy đúng thông số đang nhập của kịch bản <b>${esc(sc.name)}</b>; đổi số ở trang Tính lợi ích thì bảng này đổi theo.</p>
    <table class="tbl pl-ftbl">
        <thead><tr><th>Chỉ tiêu</th><th>Công thức</th><th>Thay số</th><th class="r">Kết quả</th></tr></thead>
        <tbody>${formulaRows().map(x => `<tr class="${x.total ? 'tot' : ''}"><td>${x.name}</td><td class="fx">${x.f}</td><td class="fx sub">${x.s}</td><td class="r"><b>${x.r}</b></td></tr>`).join('')}</tbody>
    </table>
    <div class="pl-fcols">
        <div>
            <div class="pl-h">Ký hiệu</div>
            <dl class="pl-sym">${sym.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join('')}</dl>
        </div>
        <div>
            <div class="pl-h">Giả định tính toán</div>
            <ul class="pl-assume">
                <li>0,727 là tỉ lệ khối lượng phân tử O₂/CO₂ = 32/44 = 0,72727…; khi tính dùng đủ số lẻ.</li>
                <li>Chi phí tính theo đơn giá mỗi cây: <i>C</i><sub>đầu tư</sub> = <i>N</i> × <i>c</i><sub>t</sub>, <i>C</i><sub>bảo dưỡng</sub> = <i>N</i> × <i>c</i><sub>b</sub> × <i>T</i>.</li>
                <li>Có thể bỏ một lợi ích khỏi tổng (công tắc cạnh <i>G</i><sub>1</sub>, <i>G</i><sub>2</sub>, <i>G</i><sub>3</sub>), ví dụ cây đường phố không khai thác gỗ thì không tính <i>G</i><sub>2</sub>.</li>
                <li>Tác động tại phường: tán cây mới (NDVI ≈ ${viN(CANOPY_NDVI, 1)}) thay cho mặt phủ hiện có trên phần diện tích <i>S</i><sub>total</sub>; nhiệt độ bề mặt đổi theo hệ số hồi quy giữa NDVI và LST của các phường. Đây là ước tính thô để so sánh kịch bản.</li>
            </ul>
            <button class="btn" id="plCopyWord"><i class="fa-regular fa-copy"></i>Sao chép công thức cho Word</button>
            <p class="note">Trong Word chọn Chèn, Phương trình (Alt + =), dán từng dòng rồi nhấn Enter, Word tự dựng thành công thức như bảng trên.</p>
        </div>
    </div>`;
}
const WORD_LINES = [
    'CO_2=(N×C×T)/1000', 'O_2=CO_2×0.727', 'B_total=N×B×T', 'S_total=N×S×f', 'V=(N×R×T)/1000',
    'G_1=CO_2×P_1', 'G_2=N×B×T×P_2', 'G_3=V×P_3', 'G_"tổng"=G_1+G_2+G_3−C_"đầu tư"−C_"bảo dưỡng"'
];
function bindFormula() {
    $('#plCopyWord').onclick = async e => {
        const b = e.currentTarget, txt = WORD_LINES.join('\n');
        try { await navigator.clipboard.writeText(txt); b.innerHTML = '<i class="fa-solid fa-check"></i>Đã sao chép 9 công thức'; setTimeout(() => { if (b.isConnected) b.innerHTML = '<i class="fa-regular fa-copy"></i>Sao chép công thức cho Word'; }, 1800); }
        catch (er) { prompt('Sao chép các dòng này:', txt); }
    };
}

// ---------- Trang "Thuyết minh": mục tiêu, đầu vào/ra, phương pháp, kiểm tra, giới hạn ----------
function specPage() {
    const ref = PLANT_SCN[0], r = plantCalc(ref.p, ref.use), fit = CUR ? lstNdviFit() : null;
    // giá trị tính tay độc lập với mã nguồn, để đối chiếu kết quả của hệ thống
    const checks = [
        ['CO₂ hấp thụ', '1.000 × 20 × 10 / 1000', 200, r.CO2, 'tấn', 2],
        ['O₂ tạo ra', '200 × 32 / 44', 145.4545, r.O2, 'tấn', 2],
        ['Sinh khối tăng thêm', '1.000 × 12 × 10', 120000, r.Bt, 'kg', 0],
        ['Diện tích bóng mát', '1.000 × 15 × 1', 15000, r.St, 'm²', 0],
        ['Nước mưa giữ lại', '1.000 × 300 × 10 / 1000', 3000, r.V, 'm³', 0],
        ['Tổng lợi ích quy đổi', '60.000.000 + 120.000.000 + 30.000.000', 210000000, r.G, 'đ', 0]
    ];
    const ok = (e, g) => Math.abs(e - g) <= Math.max(0.005, Math.abs(e) * 1e-6);
    const nPass = checks.filter(c => ok(c[2], c[3])).length;
    const sym = h => `<span class="sym">${h}</span>`;
    const row = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
    return `
    <h3>Thuyết minh chức năng</h3>
    <p class="d">Đánh giá nhanh lợi ích môi trường và kinh tế của các kịch bản trồng cây xanh, gắn với dữ liệu viễn thám của 168 phường, xã TP. Hồ Chí Minh.</p>
    <table class="pl-spec">
        ${row('Mục tiêu', 'Chọn một kịch bản trồng cây và tính ngay các lợi ích định lượng; so sánh các kịch bản; ước tính tác động tại từng phường, xã.')}
        ${row('Kịch bản', PLANT_SCN.map(x => esc(x.name)).join(', ') + '. Mỗi kịch bản có bộ thông số mặc định, người dùng chỉnh được.')}
        ${row('Đầu vào', `Thông số cây trồng ${sym('<i>N, T, C, B, S, f, R</i>')}; đơn giá quy đổi ${sym('<i>P</i><sub>1</sub>, <i>P</i><sub>2</sub>, <i>P</i><sub>3</sub>')}; đơn giá trồng ${sym('<i>c</i><sub>t</sub>')} và bảo dưỡng ${sym('<i>c</i><sub>b</sub>')}; phường, xã nơi trồng (không bắt buộc).`)}
        ${row('Đầu ra', 'CO₂ hấp thụ, O₂ tạo ra, sinh khối, diện tích bóng mát, nước mưa giữ lại, giá trị quy đổi ' + sym('<i>G</i><sub>1</sub>, <i>G</i><sub>2</sub>, <i>G</i><sub>3</sub>') + ' và tổng lợi ích; diễn biến theo năm và năm hoà vốn; tác động tại phường: tỉ lệ phủ tán, diện tích cây xanh trên đầu người, NDVI trước và sau, thay đổi nhiệt độ bề mặt, số cây cần để đạt NDVI trung bình; vị trí cây minh hoạ trong ranh giới phường.')}
        ${row('Dữ liệu', 'Ranh giới hành chính 168 phường, xã; NDVI và nhiệt độ bề mặt (LST) từ Landsat 8/9, lấy trung bình theo khung thời gian đang chọn trên bản đồ.')}
        ${row('Phương pháp', `Lợi ích tính theo 9 công thức ở trang <button class="lnk" data-go="formula">Công thức</button>. Tác động tại phường: ${sym('NDVI<sub>sau</sub> = NDVI + <i>p</i> × (0,7 − NDVI)')}, với ${sym('<i>p</i> = <i>S</i><sub>total</sub> / diện tích phường')}; ${sym('ΔLST = <i>b</i> × ΔNDVI')}, trong đó ${sym('<i>b</i>')} là hệ số hồi quy tuyến tính LST theo NDVI giữa các phường${fit ? ` (khung đang xem: ${sym('<i>b</i>')} = ${viS(fit.b, 1)} °C mỗi đơn vị NDVI, <i>r</i> = ${viS(fit.r, 2)}, <i>n</i> = ${fit.n} phường, xã)` : ''}.`)}
        ${row('Giới hạn', 'Thông số mặc định là giá trị tham khảo, cần thay bằng số liệu khảo sát. Giá trị quy đổi chỉ gồm carbon, sinh khối và nước mưa, chưa gồm làm mát, sức khoẻ, cảnh quan. Thay đổi nhiệt độ là ước tính thống kê, không phải mô phỏng vi khí hậu.')}
        ${row('Xuất kết quả', 'Excel gồm thông số, kết quả, diễn biến theo năm, tác động tại phường; công thức dạng phương trình Word.')}
    </table>
    <div class="pl-h pl-spec-h">Kiểm tra công thức <span>${nPass}/${checks.length} chỉ tiêu khớp</span></div>
    <p class="note pl-refnote"><b>${esc(ref.name)}</b>: ${sym('<i>N</i>')} = 1.000 cây, ${sym('<i>T</i>')} = 10 năm, ${sym('<i>C</i>')} = 20, ${sym('<i>B</i>')} = 12, ${sym('<i>S</i>')} = 15, ${sym('<i>f</i>')} = 1, ${sym('<i>R</i>')} = 300, ${sym('<i>P</i><sub>1</sub>')} = 300.000, ${sym('<i>P</i><sub>2</sub>')} = 1.000, ${sym('<i>P</i><sub>3</sub>')} = 10.000, không tính chi phí. Cột "Tính tay" tính độc lập với chương trình.</p>
    <table class="tbl pl-verify">
        <thead><tr><th>Chỉ tiêu</th><th>Phép tính</th><th class="r">Tính tay</th><th class="r">Hệ thống</th><th class="r">Kết quả</th></tr></thead>
        <tbody>${checks.map(([n, f, e, g, u, d]) => `<tr><td>${n}</td><td class="calc">${f}</td><td class="r">${viN(e, d)} ${u}</td><td class="r"><b>${viN(g, d)} ${u}</b></td><td class="r"><span class="badge ${ok(e, g) ? 'obs' : 'fill'}">${ok(e, g) ? 'Khớp' : 'Lệch'}</span></td></tr>`).join('')}</tbody>
    </table>
    <div class="pl-acts pl-spec-acts">
        <button class="btn primary" data-go="calc"><i class="fa-solid fa-seedling"></i>Mở bảng tính</button>
        <button class="btn" data-go="formula"><i class="fa-solid fa-square-root-variable"></i>Xem công thức</button>
    </div>`;
}
function bindSpec() {
    $('#plantMain').onclick = e => { const b = e.target.closest('[data-go]'); if (b) showPlantPage(b.dataset.go, true); };
}

// ---------- Excel ----------
function plantXlsx() {
    const v = PLANT.v, r = plantCalc(), sc = plantScn(), w = wardImpact(PLANT.ward, r);
    const info = [
        ['GEO BIG DATA – Lợi ích trồng cây xanh'], [],
        ['Kịch bản', sc.name + (PLANT.edited ? ' (đã chỉnh thông số)' : '')],
        ['Nơi trồng', w ? w.m.name : 'Không gắn với phường, xã'],
        ['Ngày xuất', new Date().toLocaleString('vi-VN')],
        ['Người xuất', USER ? `${USER.name} (${USER.u})` : ''], [],
        ['Thông số', 'Ký hiệu', 'Giá trị', 'Đơn vị'],
        ...PLANT_FIELDS.filter(f => f.k).map(f => [f.name, f.sym.replace(/<[^>]+>/g, ''), v[f.k], f.unit]),
        [], ['Ghi chú', 'Thông số là giá trị tham khảo để minh hoạ; O₂ = CO₂ × 32/44.']
    ];
    const res = [
        ['Chỉ tiêu', 'Công thức', 'Kết quả', 'Đơn vị', 'Cộng vào tổng'],
        ['CO₂ hấp thụ', 'CO2 = N × C × T / 1000', +r.CO2.toFixed(4), 'tấn CO₂', ''],
        ['O₂ tạo ra', 'O2 = CO2 × 0,727', +r.O2.toFixed(4), 'tấn O₂', ''],
        ['Sinh khối tăng thêm', 'B_total = N × B × T', r.Bt, 'kg', ''],
        ['Diện tích bóng mát', 'S_total = N × S × f', +r.St.toFixed(2), 'm²', ''],
        ['Nước mưa giữ lại', 'V = N × R × T / 1000', +r.V.toFixed(2), 'm³', ''],
        ['Giá trị carbon', 'G1 = CO2 × P1', Math.round(r.G1), 'đồng', PLANT.use.G1 ? 'có' : 'không'],
        ['Giá trị sinh khối', 'G2 = N × B × T × P2', Math.round(r.G2), 'đồng', PLANT.use.G2 ? 'có' : 'không'],
        ['Giá trị giảm dòng chảy tràn', 'G3 = V × P3', Math.round(r.G3), 'đồng', PLANT.use.G3 ? 'có' : 'không'],
        ['Chi phí đầu tư', 'C_đầu tư = N × c_t', Math.round(r.Cdt), 'đồng', ''],
        ['Chi phí bảo dưỡng', 'C_bảo dưỡng = N × c_b × T', Math.round(r.Cbd), 'đồng', ''],
        ['Tổng lợi ích quy đổi', 'G_tổng = G1 + G2 + G3 − C_đầu tư − C_bảo dưỡng', Math.round(r.G), 'đồng', '']
    ];
    const years = [['Năm', 'CO₂ (tấn)', 'O₂ (tấn)', 'Sinh khối (kg)', 'Nước mưa (m³)', 'G1 (đ)', 'G2 (đ)', 'G3 (đ)', 'Chi phí cộng dồn (đ)', 'Lợi ích ròng (đ)']];
    for (let t = 0; t <= v.T; t++) { const y = plantCalc(v, PLANT.use, t); years.push([t, +y.CO2.toFixed(3), +y.O2.toFixed(3), y.Bt, +y.V.toFixed(2), Math.round(y.G1), Math.round(y.G2), Math.round(y.G3), Math.round(y.Cdt + y.Cbd), Math.round(y.G)]); }
    const sheets = [
        { name: 'Thông số', rows: info, widths: [30, 12, 18, 16], rowStyle: { 0: 5, 7: 1 } },
        { name: 'Kết quả', rows: res, head: 1, widths: [28, 44, 20, 10, 14], fmt: [0, 0, 4, 0, 0] },
        { name: 'Theo năm', rows: years, head: 1, widths: [8, 12, 12, 15, 15, 16, 16, 16, 20, 18], fmt: [0, 2, 2, 4, 2, 4, 4, 4, 4, 4] }
    ];
    if (w) sheets.push({
        name: 'Tác động tại phường', widths: [34, 22, 60],
        rows: [['Chỉ tiêu', 'Giá trị', 'Ghi chú'],
        ['Phường, xã', w.m.name, `Mã ${w.m.ma_xa}`],
        ['Diện tích (km²)', w.m.dtich_km2, ''], ['Dân số (người)', w.m.dan_so, ''],
        ['Tán cây thêm (m²)', Math.round(r.St), ''],
        ['Tỉ lệ diện tích phường (%)', isFinite(w.p) ? +(w.p * 100).toFixed(4) : '', ''],
        ['NDVI hiện tại', +w.ndvi0.toFixed(3), plainCtx()],
        ['NDVI sau khi trồng (ước tính)', +w.ndvi1.toFixed(3), `tán cây NDVI ≈ ${viN(CANOPY_NDVI, 1)}`],
        ['LST hiện tại (°C)', +w.lst0.toFixed(2), ''],
        ['Thay đổi LST ước tính (°C)', isFinite(w.dT) ? +w.dT.toFixed(3) : '', w.fit ? `hồi quy LST theo NDVI của ${w.fit.n} phường, r = ${viN(w.fit.r, 3)}` : ''],
        ['Số cây để NDVI bằng trung bình các phường', w.need || '', w.need ? `NDVI trung bình ${viN(w.target, 3)}` : '']],
        head: 1
    });
    const name = `GEOBIGDATA_TrongCay_${sc.id}${w ? '_' + w.m.ma_xa : ''}.xlsx`;
    download(name, Xlsx.build(sheets));
    Backend.log(`Xuất Excel lợi ích trồng cây: ${sc.name}${w ? ', ' + w.m.name : ''}`);
    toast(`Đã tải <b>${esc(name)}</b>`, 'ok', 3200);
    return true;
}

// =====================================================================
// RẮC CÂY LÊN BẢN ĐỒ: cây nhú lên thành làn sóng từ giữa phường ra ranh giới
// =====================================================================
const PlantMap = {
    feats: [], raf: 0, ward: null, per: 1,
    GREENS: ['#2f9e44', '#37b24d', '#2b8a3e', '#40c057', '#51cf66', '#237032'],
    ensure() {
        if (map.getSource('plant-trees')) return;
        map.addSource('plant-trees', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
        const before = map.getLayer('ward-sel-glow') ? 'ward-sel-glow' : undefined;
        const r = k => ['interpolate', ['linear'], ['zoom'], 9, ['*', ['get', 'g'], 1.3 * k], 12, ['*', ['get', 'g'], 3 * k], 15, ['*', ['get', 'g'], 7 * k], 18, ['*', ['get', 'g'], 14 * k]];
        map.addLayer({ id: 'plant-shadow', type: 'circle', source: 'plant-trees', paint: { 'circle-radius': r(1.25), 'circle-color': '#0b2b14', 'circle-opacity': 0.22, 'circle-blur': 0.7, 'circle-translate': [1, 1.5] } }, before);
        map.addLayer({ id: 'plant-trees', type: 'circle', source: 'plant-trees', paint: { 'circle-radius': r(1), 'circle-color': ['get', 'c'], 'circle-stroke-color': this.stroke(), 'circle-stroke-width': 0.8, 'circle-opacity': 0.95 } }, before);
    },
    stroke: () => THEME.dark ? 'rgba(229,235,233,.55)' : 'rgba(17,52,26,.75)',
    show(i) {
        if (i == null || !META[i] || !map.getSource('wards')) return;
        try { this.ensure(); } catch (e) { console.error(e); toast('Không vẽ được lớp cây trên bản đồ.', 'err'); return; }
        if (S.view === '3D') setView('2D');
        this.ward = i;
        const v = PLANT.v, m = META[i], b = m.bbox;
        // bay gần hơn mức chọn phường thường lệ để phường nhỏ nội thành vẫn đủ chỗ cho cây
        const cam = map.cameraForBounds([[b[0], b[1]], [b[2], b[3]]], { padding: { top: 90, bottom: 80, left: 70, right: 70 }, maxZoom: 15.5 });
        const z = cam?.zoom ?? 13, lat = (b[1] + b[3]) / 2;
        const mpp = 78271.517 * Math.cos(lat * Math.PI / 180) / 2 ** z;              // mét mỗi điểm ảnh ở mức zoom đó
        const rPx = z <= 12 ? 1.3 + (3 - 1.3) * clamp((z - 9) / 3, 0, 1) : 3 + 4 * clamp((z - 12) / 3, 0, 1);
        const areaPx = (m.dtich_km2 || 1) * 1e6 / (mpp * mpp);
        const cap = Math.max(12, Math.floor(0.2 * areaPx / (Math.PI * rPx * rPx)));     // chấm phủ khoảng 1/5 diện tích phường
        const n = clamp(Math.round(v.N), 1, Math.min(900, cap));
        this.per = v.N / n;
        const rnd = seeded(i * 7919 + Math.round(v.N)), pts = [];
        let tries = 0;
        while (pts.length < n && tries < n * 60) {
            tries++;
            const x = b[0] + rnd() * (b[2] - b[0]), y = b[1] + rnd() * (b[3] - b[1]);
            if (inWard(i, x, y)) pts.push([x, y]);
        }
        const c = m.lp || m.c, kx = Math.cos(c[1] * Math.PI / 180);
        const dist = p => Math.hypot((p[0] - c[0]) * kx, p[1] - c[1]);
        const dmax = Math.max(1e-9, ...pts.map(dist));
        this.feats = pts.map((p, j) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: p }, properties: { g: 0, c: this.GREENS[j % this.GREENS.length], d: dist(p) / dmax * 1300 + rnd() * 160, s: 0.75 + rnd() * 0.5 } }));
        closePin();
        selectWard(i, false, { keepPin: true });
        if (cam) map.flyTo({ ...cam, bearing: 0, pitch: 0, duration: 1400, essential: true });
        this.chip();
        this.apply(0);
        cancelAnimationFrame(this.raf);
        const t0 = performance.now() + 900;      // chờ bản đồ bay tới
        const tick = now => {
            const t = now - t0;
            this.apply(t);
            if (t < 2000) this.raf = requestAnimationFrame(tick);
        };
        this.raf = requestAnimationFrame(tick);
        Backend.log(`Rắc cây lên bản đồ: ${viN(v.N)} cây tại ${m.name}`);
    },
    apply(t) {
        for (const f of this.feats) { const u = clamp((t - f.properties.d) / 520, 0, 1); f.properties.g = u ? springOut(u) * f.properties.s : 0; }
        map.getSource('plant-trees')?.setData({ type: 'FeatureCollection', features: this.feats });
    },
    sync() {
        if (!map.getLayer('plant-trees')) return;
        const vis = S.view === '2D' && this.feats.length ? 'visible' : 'none';
        for (const id of ['plant-shadow', 'plant-trees']) map.setLayoutProperty(id, 'visibility', vis);
        map.setPaintProperty('plant-trees', 'circle-stroke-color', this.stroke());
    },
    chip() {
        const el = $('#plantChip'), m = META[this.ward], sc = plantScn();
        el.innerHTML = `<span class="ic">${scnGlyph(sc.scene)}</span>
            <span class="tx"><b>${viN(PLANT.v.N)} cây, ${esc(sc.name.toLowerCase())}</b><small>tại ${esc(m.name)}, mỗi chấm khoảng ${viN(this.per, this.per < 10 ? 1 : 0)} cây; tán thêm ${viN(plantCalc().St)} m²</small></span>
            <button class="btn" data-a="open">Mở bảng tính</button>
            <button class="icon-btn sm ghost" data-a="clear" title="Xoá cây khỏi bản đồ"><i class="fa-solid fa-xmark"></i></button>`;
        el.hidden = false;
        el.classList.remove('in'); void el.offsetWidth; el.classList.add('in');
    },
    clear() {
        cancelAnimationFrame(this.raf);
        this.feats = []; this.ward = null;
        map.getSource('plant-trees')?.setData({ type: 'FeatureCollection', features: [] });
        $('#plantChip').hidden = true;
    }
};

// ---------- Gắn sự kiện ----------
function bindPlant() {
    $('#btnPlantTop').onclick = () => openPlant('calc');
    $('#btnPlant').onclick = menuAct(() => openPlant('calc'));
    $('#plantClose').onclick = closePlant;
    $('#plantModal').addEventListener('mousedown', e => { if (e.target.id === 'plantModal') closePlant(); });
    $$('#plantNav button').forEach(b => b.onclick = () => showPlantPage(b.dataset.p, true));
    $('#plantChip').addEventListener('click', e => {
        const a = e.target.closest('[data-a]')?.dataset.a;
        if (a === 'clear') PlantMap.clear();
        if (a === 'open') openPlant('calc', { ward: PlantMap.ward });
    });
    // chế độ nổi khối: ẩn lớp cây (khối 3D che mất), về phẳng thì hiện lại
    new MutationObserver(() => PlantMap.sync()).observe($('#mapcard'), { attributes: true, attributeFilter: ['class'] });
    document.addEventListener('themechange', () => { PlantMap.sync(); if (!$('#plantModal').hidden && PLANT.page === 'calc') drawBreakEven(); });
    window.addEventListener('resize', () => { if (!$('#plantModal').hidden && PLANT.page === 'calc') drawBreakEven(); });
}
