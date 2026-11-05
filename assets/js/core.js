/* =====================================================================
   CORE: tiện ích, cấu hình chỉ số & thang màu, trạng thái ứng dụng
   ===================================================================== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fold = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
const easeInOut = t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
// lò xo tắt dần: vượt qua đích rồi nảy về -> hiệu ứng "nảy" khi chọn phường ở chế độ 3D
const springOut = t => t >= 1 ? 1 : 1 - Math.exp(-6.5 * t) * Math.cos(10.5 * t);
const fmtNum = (x, d) => (x == null || !isFinite(x)) ? '–' : x.toLocaleString('vi-VN', { minimumFractionDigits: d, maximumFractionDigits: d });
const fmtInt = n => (n == null || !isFinite(n)) ? '–' : Math.round(n).toLocaleString('vi-VN');
const ymLabel = ym => { const [y, m] = String(ym).split('-'); return m ? `${m}/${y}` : y; };
const monthDiff = (a, b) => { const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };

function hexToRgb(h) {
    h = String(h).trim().replace('#', '');
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const rgbStr = c => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;
const mix = (a, b, t) => [0, 1, 2].map(k => a[k] + (b[k] - a[k]) * t);

// localStorage / sessionStorage có thể bị chặn (chế độ ẩn danh, chính sách trình duyệt) -> luôn bọc try/catch
const store = {
    get(k, def = null, ses = false) { try { const v = (ses ? sessionStorage : localStorage).getItem(k); return v == null ? def : JSON.parse(v); } catch (e) { return def; } },
    set(k, v, ses = false) { try { (ses ? sessionStorage : localStorage).setItem(k, JSON.stringify(v)); } catch (e) { } },
    del(k) { try { localStorage.removeItem(k); sessionStorage.removeItem(k); } catch (e) { } }
};

function toast(msg, type = 'info', ms = 3200) {
    const icon = { ok: 'fa-circle-check', err: 'fa-triangle-exclamation', info: 'fa-circle-info' }[type];
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<i class="fa-solid ${icon}"></i><span>${msg}</span>`;
    $('#toasts').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, ms);
}

function download(filename, content, mime) {
    const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
}

function animateNumber(el, to, dec = 2, dur = 600) {
    const from = parseFloat(el.dataset.v);
    el.dataset.v = to;
    if (!isFinite(to)) { el.textContent = '–'; return; }
    if (!isFinite(from)) { el.textContent = to.toFixed(dec); return; }
    const t0 = performance.now();
    const tick = now => {
        const p = clamp((now - t0) / dur, 0, 1);
        el.textContent = (from + (to - from) * easeInOut(p)).toFixed(dec);
        if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
}

// SHA-256 thuần JS (băm mật khẩu ở chế độ offline – chạy được cả khi không có HTTPS)
function sha256(str) {
    const ascii = unescape(encodeURIComponent(str));
    const rr = (v, a) => (v >>> a) | (v << (32 - a));
    const maxWord = 2 ** 32;
    const words = [], bitLen = ascii.length * 8;
    let hash = [], k = [], pc = 0;
    const composite = {};
    for (let cand = 2; pc < 64; cand++) {
        if (!composite[cand]) {
            for (let i = 0; i < 313; i += cand) composite[i] = cand;
            hash[pc] = (Math.pow(cand, .5) * maxWord) | 0;
            k[pc++] = (Math.pow(cand, 1 / 3) * maxWord) | 0;
        }
    }
    let s = ascii + '\x80';
    while (s.length % 64 - 56) s += '\x00';
    for (let i = 0; i < s.length; i++) words[i >> 2] |= s.charCodeAt(i) << ((3 - i) % 4) * 8;
    words[words.length] = (bitLen / maxWord) | 0;
    words[words.length] = bitLen;
    for (let j = 0; j < words.length;) {
        const w = words.slice(j, j += 16);
        const old = hash;
        hash = hash.slice(0, 8);
        for (let i = 0; i < 64; i++) {
            const w15 = w[i - 15], w2 = w[i - 2];
            const a = hash[0], e = hash[4];
            const t1 = hash[7] + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & hash[5]) ^ ((~e) & hash[6])) + k[i] +
                (w[i] = (i < 16) ? w[i] : (w[i - 16] + (rr(w15, 7) ^ rr(w15, 18) ^ (w15 >>> 3)) + w[i - 7] + (rr(w2, 17) ^ rr(w2, 19) ^ (w2 >>> 10))) | 0);
            const t2 = (rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & hash[1]) ^ (a & hash[2]) ^ (hash[1] & hash[2]));
            hash = [(t1 + t2) | 0].concat(hash);
            hash[4] = (hash[4] + t1) | 0;
        }
        for (let i = 0; i < 8; i++) hash[i] = (hash[i] + old[i]) | 0;
    }
    let out = '';
    for (let i = 0; i < 8; i++) for (let j = 3; j + 1; j--) { const b = (hash[i] >> (j * 8)) & 255; out += (b < 16 ? '0' : '') + b.toString(16); }
    return out;
}

// =====================================================================
// CẤU HÌNH CHỈ SỐ & THANG MÀU (theo thang màu GEE)
// =====================================================================
const IDX = ['LST', 'NDVI', 'TVDI'];
const DEFAULT_CFG = {
    LST: {
        title: 'NHIỆT ĐỘ BỀ MẶT (LST)', short: 'Nhiệt độ bề mặt', desc: 'Nhiệt độ bề mặt đất', unit: '°C', min: 25, max: 45, dec: 2, order: 'desc',
        lowTxt: 'Mát', highTxt: 'Nóng', icon: 'fa-temperature-high', color: '#dc2626',
        thr: { op: '>', val: 40, min: 20, max: 55, step: 0.5 },
        palette: ['#0000FF', '#0066FF', '#00FFFF', '#00FF00', '#FFFF00', '#FFCC00', '#FF6600', '#FF0000'],
        classes: [[30, 'Mát'], [35, 'Ấm'], [40, 'Nóng'], [45, 'Rất nóng'], [Infinity, 'Cực nóng']]
    },
    NDVI: {
        title: 'CHỈ SỐ THỰC VẬT (NDVI)', short: 'Chỉ số thực vật', desc: 'Chỉ số khác biệt thực vật', unit: '', min: -0.2, max: 1, dec: 3, order: 'asc',
        lowTxt: 'Bê tông / đất trống', highTxt: 'Cây xanh dày', icon: 'fa-leaf', color: '#16a34a',
        thr: { op: '<', val: 0.2, min: -0.5, max: 1, step: 0.01 },
        palette: ['#FF0000', '#EF7D00', '#EFEF00', '#ADEF2E', '#00EF00', '#00EFEF', '#007EFF'],
        classes: [[0, 'Mặt nước'], [0.2, 'Đô thị / đất trống'], [0.4, 'Thực vật thưa'], [0.6, 'Thực vật trung bình'], [Infinity, 'Thực vật dày']]
    },
    TVDI: {
        title: 'CHỈ SỐ KHÔ HẠN (TVDI)', short: 'Chỉ số khô hạn', desc: 'Chỉ số khô hạn nhiệt độ – thực vật', unit: '', min: 0, max: 1, dec: 3, order: 'desc',
        lowTxt: 'Ẩm', highTxt: 'Khô hạn', icon: 'fa-droplet', color: '#d97706',
        thr: { op: '>', val: 0.4, min: -0.2, max: 1, step: 0.01 },
        palette: ['#0000FF', '#0066FF', '#00FFFF', '#00FF00', '#FFFF00', '#FFCC00', '#FF6600', '#FF0000'],
        classes: [[0.2, 'Rất ẩm'], [0.4, 'Ẩm'], [0.6, 'Bình thường'], [0.8, 'Khô hạn'], [Infinity, 'Hạn nặng']]
    }
};
const CFG_KEY = 'webgis_cfg_v1';
let CFG = loadCfg();
let PAL = {};
function loadCfg() {
    const c = structuredClone(DEFAULT_CFG);
    const s = store.get(CFG_KEY);
    if (s) for (const k of IDX) if (s[k]) for (const f of ['min', 'max', 'palette']) if (s[k][f] != null) c[k][f] = s[k][f];
    return c;
}
function rebuildPalettes() { for (const k of IDX) PAL[k] = CFG[k].palette.map(hexToRgb); }
rebuildPalettes();

function colorAt(idx, v) {
    if (v == null || !isFinite(v)) return null;
    const c = CFG[idx], p = PAL[idx];
    const t = clamp((v - c.min) / (c.max - c.min), 0, 1);
    const x = t * (p.length - 1), i = Math.min(Math.floor(x), p.length - 2), f = x - i;
    return [0, 1, 2].map(j => Math.round(p[i][j] + (p[i + 1][j] - p[i][j]) * f));
}
function niceTicks(lo, hi, target = 6) {
    const raw = (hi - lo) / target, p = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw);
    const out = [];
    for (let v = Math.ceil(lo / step - 1e-9) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6));
    return out;
}
const gradientCss = idx => `linear-gradient(to right, ${CFG[idx].palette.join(', ')})`;
const fmt = (idx, v) => (v == null || !isFinite(v)) ? '–' : v.toFixed(CFG[idx].dec);
const fmtU = (idx, v) => fmt(idx, v) + ((CFG[idx].unit && isFinite(v)) ? ' ' + CFG[idx].unit : '');
const fmtShort = (idx, v) => fmt(idx, v).replace(/^(-?)0\./, '$1.');
const classOf = (idx, v) => { if (!isFinite(v)) return ''; for (const [lim, name] of CFG[idx].classes) if (v < lim) return name; return ''; };
const sortDirTxt = idx => CFG[idx].order === 'desc' ? '↓' : '↑';
const pillBg = (idx, v, a = .30) => { const c = colorAt(idx, v); return c ? `rgba(${c[0]},${c[1]},${c[2]},${a})` : '#f1f5f9'; };

// =====================================================================
// TRẠNG THÁI ỨNG DỤNG
// =====================================================================
const S = {
    idx: 'LST', view: '2D', layer: 'ward', basemap: 'light', grid: false,
    from: null, to: null, mode: 'period', frames: [], frameI: 0, obsOnly: false,
    playing: false, speed: 1400, loop: true,
    filters: {}, onlyMatch: false, search: '',
    sortBy: 'LST', sortDir: 'desc', selected: null, hover: null, tab: 'ward',
    picking: false, point: null, touring: false
};
for (const k of IDX) S.filters[k] = { on: false, op: DEFAULT_CFG[k].thr.op, val: DEFAULT_CFG[k].thr.val };

let DATA = null, WARDS = null, PROVINCE = null, N = 0, META = [], ALL_MONTHS = [];
let CUR = null;          // kết quả tính cho khung thời gian hiện tại
let USER = null;         // phiên đăng nhập
const PERF = { loadMs: 0, bytes: 0 };

const isAdmin = () => USER?.role === 'admin';
function requireAdmin(what) {
    if (isAdmin()) return true;
    toast(`Bạn không có quyền: ${what}. Chỉ quản trị viên được thực hiện.`, 'err');
    return false;
}
// nguồn của một tháng: 'observed' (ảnh vệ tinh thật) | 'gap_filled' (nội suy)
const srcOf = (idx, ym) => DATA?.indices?.[idx]?.sources?.[ym] || 'observed';
const isFilled = (idx, ym) => srcOf(idx, ym) === 'gap_filled';
