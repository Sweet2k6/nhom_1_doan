/* =====================================================================
   MÀN HÌNH ĐĂNG NHẬP
   - Mặt giấy xám có hạt mịn; một nét mực tự vẽ từ góc trên trái ô đăng nhập, chạy dọc xuống
     rồi vòng sang phải, nối vào phần hình minh hoạ.
   - Hình minh hoạ: "đường nhiệt" vẽ từ ảnh nhiệt độ bề mặt Landsat thật của TP.HCM. Mỗi đường là một
     hàng điểm ảnh cắt ngang thành phố (như cảm biến quét từng dòng), đỉnh càng cao càng nóng.
     Lượt đầu các đường hiện dần từ bắc xuống nam theo vệt quét; sau đó chuyển chậm qua các tháng ảnh thật.
     Rê chuột lên hình để xem nhiệt độ và toạ độ tại chỗ đó.
   - Đăng nhập thành công: nét mực rút về, các đường hạ phẳng, bảng trượt đi, bản đồ hiện ra.
   - Mỗi lần mở trang đều phải đăng nhập (không tự vào bằng phiên cũ).
   ===================================================================== */
const MERC = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
const UNMERC = m => (2 * Math.atan(Math.exp(m)) - Math.PI / 2) * 180 / Math.PI;
const easeInCubic = t => t * t * t;
const dmsShort = (v, lat) => { const a = Math.abs(v); let d = Math.floor(a), m = Math.round((a - d) * 60); if (m === 60) { d++; m = 0; } return `${d}°${String(m).padStart(2, '0')}′ ${lat ? (v >= 0 ? 'B' : 'N') : (v >= 0 ? 'Đ' : 'T')}`; };

const Splash = {
    cv: null, g: null, W: 0, H: 0, dpr: 1, on: false, reduced: false, raf: 0,
    // đường nhiệt
    cur: null, from: null, to: null, mt0: 0, mdur: 650,
    rv0: -1, rvDur: 850, scanAt: 0,
    flat: 1, fl0: 0, flDur: 0, flFrom: 1,
    months: [], mi: 0, ym: null, enc: [10, 70], timer: 0, cycleMs: 3800, meanShown: NaN,
    bounds: [106.320418, 10.311674, 107.59351, 11.509863], aspect: 1181 / 1132,
    // mặt giấy và lớp nền vẽ sẵn
    paper: null, paperKey: '', base: null, bctx: null, basePat: null, baseDirty: true,
    // nét mực
    ink: null, inkT0: 0, inkDur: 2000, tail0: 0, tailDur: 0, penEls: [],
    plot: null, hover: null,

    // ---------------- khởi động / dừng ----------------
    start(ym) {
        this.cv = $('#spArt'); this.g = this.cv.getContext('2d');
        this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
        this.on = true;
        this.resize();
        this._rs = () => this.onResize();
        window.addEventListener('resize', this._rs);
        const sp = $('#splash');
        this._mm = e => this.onMove(e);
        this._ml = () => this.setHover(null);
        sp.addEventListener('mousemove', this._mm);
        sp.addEventListener('mouseleave', this._ml);
        this.layoutInk();
        this.intro();
        this.show(ym, true);
        document.fonts?.ready.then(() => { if (this.on) { this.layoutInk(); this.baseDirty = true; this.kick(); } });
    },
    stop() {
        this.on = false;
        cancelAnimationFrame(this.raf); clearTimeout(this.timer);
        window.removeEventListener('resize', this._rs);
    },
    resize() {
        this.dpr = window.devicePixelRatio || 1;
        this.W = innerWidth; this.H = innerHeight;
        for (const c of [this.cv, this.base || (this.base = document.createElement('canvas'))]) { c.width = Math.round(this.W * this.dpr); c.height = Math.round(this.H * this.dpr); }
        this.bctx = this.base.getContext('2d');
        this.makePaper();
        this.basePat = this.bctx.createPattern(this.paper, 'no-repeat');
        this.layoutPlot();
        this.baseDirty = true;
    },
    onResize() {
        const ny = this.rows();
        this.resize();
        this.layoutInk();
        this.inkCache = null;
        if (this.cur && this.cur.ny !== ny && this.ym) this.load(this.ym).then(gr => { this.cur = gr; this.to = null; this.layoutPlot(); this.layoutInk(); this.baseDirty = true; this.kick(); }).catch(() => { });
        this.kick();
    },
    rows() { return clamp(Math.round((innerWidth > 900 ? innerHeight : innerHeight * 0.36) / 9.5), 34, 86); },

    // ---------------- mặt giấy: chuyển màu rất nhẹ + hạt giấy ----------------
    makePaper() {
        const key = `${this.W}x${this.H}|${THEME.get()}`;
        if (this.paperKey === key) return;
        const W = this.W, H = this.H, dark = THEME.dark;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        const g = c.getContext('2d');
        const css = getComputedStyle(document.documentElement);
        const hi = css.getPropertyValue('--paper-hi').trim() || '#f1f2ef', lo = css.getPropertyValue('--paper-lo').trim() || '#e3e6e2';
        const grd = g.createLinearGradient(0, 0, W * 0.55, H);
        grd.addColorStop(0, hi); grd.addColorStop(1, lo);
        g.fillStyle = grd; g.fillRect(0, 0, W, H);
        // quầng loang rất nhạt ở góc dưới phải cho mặt giấy có chiều sâu
        const R = Math.max(W, H) * 0.6, wash = g.createRadialGradient(W * 0.8, H * 0.9, 10, W * 0.8, H * 0.9, R);
        wash.addColorStop(0, dark ? 'rgba(90,180,189,.06)' : 'rgba(13,110,120,.05)'); wash.addColorStop(1, 'rgba(13,110,120,0)');
        g.fillStyle = wash; g.fillRect(0, 0, W, H);
        // hạt giấy (nhiễu đen trắng rất mờ, cố định theo hạt giống để không nhấp nháy)
        const T = 180, t = document.createElement('canvas'); t.width = t.height = T;
        const tg = t.getContext('2d'), im = tg.createImageData(T, T), d = im.data;
        let seed = 20261112;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < d.length; i += 4) { const v = rnd() < 0.5 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = rnd() * (dark ? 10 : 15); }
        tg.putImageData(im, 0, 0);
        g.fillStyle = g.createPattern(t, 'repeat'); g.fillRect(0, 0, W, H);
        this.drawContours(g, W, H, dark);
        this.paper = c; this.paperKey = key; this.inkCache = null;
    },

    // đường đồng mức mờ kiểu bản đồ địa hình ở góc trái (sau chữ), nhạt dần về phía giữa màn hình
    drawContours(pg, W, H, dark) {
        if (W <= 900) return;
        const RW = Math.min(W * 0.62, 980), RH = H, step = 9;
        const nx = Math.ceil(RW / step) + 1, ny = Math.ceil(RH / step) + 1;
        let seed = 7;
        const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
        const waves = Array.from({ length: 7 }, (_, i) => {
            const a = rnd() * Math.PI * 2, L = 260 + rnd() * 520;
            return [Math.cos(a) * 2 * Math.PI / L, Math.sin(a) * 2 * Math.PI / L, rnd() * 6.28, 1 / (1 + i * 0.35)];
        });
        const f = new Float32Array(nx * ny);
        let lo = Infinity, hi = -Infinity;
        for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
            const x = i * step, y = j * step;
            let v = 0; for (const [kx, ky, ph, a] of waves) v += Math.sin(kx * x + ky * y + ph) * a;
            f[j * nx + i] = v; if (v < lo) lo = v; if (v > hi) hi = v;
        }
        const c = document.createElement('canvas'); c.width = Math.ceil(RW); c.height = Math.ceil(RH);
        const g = c.getContext('2d');
        g.strokeStyle = dark ? '#cfd8d5' : '#1d2725'; g.lineCap = 'round';
        const NL = 22;
        for (let l = 1; l < NL; l++) {
            const lv = lo + (hi - lo) * l / NL;
            g.lineWidth = l % 5 === 0 ? 1.1 : 0.7;
            g.globalAlpha = l % 5 === 0 ? 0.32 : 0.18;
            g.beginPath();
            for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
                const a = f[j * nx + i], b = f[j * nx + i + 1], cc = f[(j + 1) * nx + i + 1], d = f[(j + 1) * nx + i];
                const pts = [];
                const ed = (v1, v2, x1, y1, x2, y2) => { if ((v1 < lv) !== (v2 < lv)) { const t = (lv - v1) / (v2 - v1); pts.push([x1 + (x2 - x1) * t, y1 + (y2 - y1) * t]); } };
                const x0 = i * step, y0 = j * step;
                ed(a, b, x0, y0, x0 + step, y0); ed(b, cc, x0 + step, y0, x0 + step, y0 + step);
                ed(cc, d, x0 + step, y0 + step, x0, y0 + step); ed(d, a, x0, y0 + step, x0, y0);
                for (let q = 0; q + 1 < pts.length; q += 2) { g.moveTo(pts[q][0], pts[q][1]); g.lineTo(pts[q + 1][0], pts[q + 1][1]); }
            }
            g.stroke();
        }
        // dấu chữ thập toạ độ như trên bản đồ khảo sát
        g.globalAlpha = 0.35; g.lineWidth = 0.9;
        g.beginPath();
        for (let y = 96; y < RH; y += 160) for (let x = 64; x < RW; x += 160) { g.moveTo(x - 5, y); g.lineTo(x + 5, y); g.moveTo(x, y - 5); g.lineTo(x, y + 5); }
        g.stroke();
        // mờ dần theo khoảng cách tới góc trên trái
        g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in';
        g.setTransform(RW * 0.95, 0, 0, RH * 1.05, 0, 0);
        const rg = g.createRadialGradient(0, 0, 0, 0, 0, 1);
        rg.addColorStop(0, 'rgba(0,0,0,1)'); rg.addColorStop(0.45, 'rgba(0,0,0,.85)'); rg.addColorStop(1, 'rgba(0,0,0,0)');
        g.fillStyle = rg; g.fillRect(0, 0, 1, 1);
        pg.drawImage(c, 0, 0);
    },

    // ---------------- dữ liệu ảnh ----------------
    pngUrl(ym) {
        // thư mục data/ có cả khi chạy qua máy chủ lẫn khi mở tĩnh -> vẽ được ngay, không chờ dò máy chủ
        return `data/raster/LST/LST_${ym.replace('-', '_')}.png?r=` + encodeURIComponent(DATA?.png_rev || 'dang-nhap');
    },
    // giải mã ảnh PNG 8-bit -> lưới nx × ny giá trị °C (trung bình theo khối, NaN = ngoài thành phố)
    async load(ym) {
        const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('Không tải được ảnh ' + ym)); i.src = this.pngUrl(ym); });
        const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
        const cx = c.getContext('2d', { willReadFrequently: true });
        cx.drawImage(im, 0, 0);
        const d = cx.getImageData(0, 0, c.width, c.height).data, w = c.width, h = c.height;
        const nx = 220, ny = this.rows();
        const sum = new Float32Array(nx * ny), cnt = new Uint16Array(nx * ny);
        const [lo, hi] = this.enc, sc = (hi - lo) / 254;
        for (let y = 0; y < h; y++) {
            const r = Math.min(ny - 1, (y * ny / h) | 0), row = y * w;
            for (let x = 0; x < w; x++) {
                const e = d[(row + x) * 4]; if (!e) continue;
                const k = r * nx + Math.min(nx - 1, (x * nx / w) | 0);
                sum[k] += lo + (e - 1) * sc; cnt[k]++;
            }
        }
        const vals = new Float32Array(nx * ny);
        for (let k = 0; k < vals.length; k++) vals[k] = cnt[k] >= 2 ? sum[k] / cnt[k] : NaN;
        // làm mượt dọc theo đường (nhân Gauss bán kính 3 điểm) cho nét vẽ êm
        const KW = [-3, -2, -1, 0, 1, 2, 3].map(dx => [dx, Math.exp(-dx * dx / (2 * 1.5 * 1.5))]);
        const out = new Float32Array(vals.length), ok = [];
        for (let r = 0; r < ny; r++) for (let x = 0; x < nx; x++) {
            const k = r * nx + x;
            if (vals[k] !== vals[k]) { out[k] = NaN; continue; }
            let a = 0, wt = 0;
            for (const [dx, ww] of KW) { const xx = x + dx; if (xx < 0 || xx >= nx) continue; const u = vals[r * nx + xx]; if (u === u) { a += u * ww; wt += ww; } }
            out[k] = a / wt; ok.push(out[k]);
        }
        // ngưỡng tương đối của chính tháng đó: tháng nóng hay mát đều thấy rõ nơi nóng nhất
        ok.sort((a, b) => a - b);
        const pq = f => ok.length ? ok[Math.min(ok.length - 1, Math.floor(f * ok.length))] : NaN;
        const mean = ok.length ? ok.reduce((a, b) => a + b, 0) / ok.length : NaN;
        return { ym, nx, ny, vals: out, mean, aspect: w / h, q: { p05: pq(0.05), p75: pq(0.75), p90: pq(0.9), p99: pq(0.99) } };
    },
    async show(ym, first) {
        try {
            const gr = await this.load(ym);
            if (!this.on) return;
            this.ym = ym;
            if (!this.cur || first) { this.cur = gr; this.aspect = gr.aspect; this.layoutPlot(); this.layoutInk(); if (this.reduced) this.rv0 = -1e9; }
            else { this.from = this.cur; this.to = gr; this.mt0 = performance.now(); }
            this.caption(gr, !first);
            this.baseDirty = true;
            this.kick();
        } catch (e) { console.warn(e.message); }
        this.schedule();
    },
    caption(gr, roll) {
        const mEl = $('#spMonth');
        mEl.textContent = `Tháng ${ymLabel(gr.ym)}`;
        if (roll) { mEl.classList.remove('swap'); void mEl.offsetWidth; mEl.classList.add('swap'); }
        const b = $('#spMeanV');
        if (b && isFinite(gr.mean)) {
            b.dataset.v = isFinite(this.meanShown) ? this.meanShown : gr.mean;
            animateNumber(b, gr.mean, 2, roll ? 1100 : 10);
            this.meanShown = gr.mean;
            $('#spMean').hidden = false;
        }
    },
    // danh sách tháng để chuyển: tháng ảnh thật, phủ gần kín thành phố, ưu tiên mùa khô (rõ chênh lệch nhiệt)
    setMonths() {
        const ms = (DATA?.indices?.LST?.months || []).filter(m => !isFilled('LST', m) && obsFrac('LST', m) == null);
        const dry = ms.filter(m => ['02', '03', '04', '05'].includes(m.slice(5)));
        this.months = (dry.length >= 4 ? dry : ms).slice();
        this.enc = DATA?.indices?.LST?.encode || this.enc;
        if (DATA?.overlay?.bounds) this.bounds = DATA.overlay.bounds;
        this.mi = Math.max(0, this.months.indexOf(this.ym));
        this.schedule();
    },
    schedule() {
        clearTimeout(this.timer);
        if (!this.on || this.reduced || this.flDur) return;
        const bar = $('#spCycle');
        if (bar && this.months.length) { bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = `spCycle ${this.cycleMs}ms linear forwards`; }
        this.timer = setTimeout(() => {
            if (!this.on) return;
            if (document.hidden || !this.months.length || this.hover) { this.schedule(); return; }
            this.mi = (this.mi + 1) % this.months.length;
            this.show(this.months[this.mi]);
        }, this.cycleMs);
    },

    // ---------------- bố cục ----------------
    // vùng vẽ: bên phải cột đăng nhập (màn hình rộng) hoặc dải phía trên (màn hình hẹp)
    box() {
        if (this.W > 900) {
            const right = $('#spPanel')?.getBoundingClientRect().right || 470;
            return { x: right + 70, y: 60, w: this.W - right - 140, h: this.H - 60 - 205 };
        }
        return { x: 16, y: 14, w: this.W - 32, h: this.H * 0.36 - 26 };
    },
    layoutPlot() {
        const b = this.box(), ny = this.cur?.ny || this.rows(), nx = this.cur?.nx || 220;
        const tilt = 0.8;
        let pw = b.w, ph = pw / this.aspect * tilt, sp = ph / ny, amp = sp * 7.5;
        const tot = ph + amp;
        if (tot > b.h) { const k = b.h / tot; pw *= k; ph *= k; sp *= k; amp *= k; }
        const x0 = b.x + (b.w - pw) / 2, y0 = b.y + (b.h - (ph + amp)) / 2 + amp;
        this.plot = { x0, y0, pw, ph, sp, amp, dx: pw / (nx - 1), ny, nx };
    },

    // ---------------- nét mực ----------------
    layoutInk() {
        this.inkCache = null;
        const card = $('#authCard');
        if (this.W <= 900 || !this.plot || !card || card.hidden) { this.ink = null; return; }
        const c = card.getBoundingClientRect(), P = this.plot, H = this.H;
        const L = c.left - 20, T = c.top - 18;
        const sweepY = clamp(Math.max(c.bottom + 58, H - 104), c.bottom + 30, H - 70);
        // nét mực kết thúc bằng trục đáy của hình (các vạch kinh độ treo ngay dưới trục này)
        const yb = P.y0 + P.ny * P.sp + 6, axL = P.x0 - 22, axR = P.x0 + P.pw + 14;
        const ctrl = [
            [c.left + 170, T + 1], [c.left + 90, T - 1], [L + 22, T], [L + 3, T + 7], [L, T + 26],
            [L - 1, c.top + c.height * 0.4], [L + 1, c.top + c.height * 0.78], [L, c.bottom + 4],
            [L + 6, sweepY - 26], [L + 46, sweepY - 2], [c.left + 170, sweepY + 3],
            [c.right + 40, sweepY - 2], [axL - 80, yb + (sweepY - yb) * 0.3], [axL - 10, yb + 1],
            [axL + 40, yb], [(axL + axR) / 2, yb + 0.6], [axR, yb]
        ];
        // đường cong Catmull-Rom qua các điểm điều khiển, lấy mẫu dày ~2,5 px
        const pts = [];
        for (let i = 0; i < ctrl.length - 1; i++) {
            const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
            const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / 2.5));
            for (let k = 0; k < n; k++) {
                const t = k / n, t2 = t * t, t3 = t2 * t;
                const f = (a, b, cc, dd) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - dd) * t2 + (-a + 3 * b - 3 * cc + dd) * t3);
                pts.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
            }
        }
        pts.push(ctrl[ctrl.length - 1].slice());
        // độ dài tích luỹ, độ cong, rung tay rất nhẹ, độ đậm nét theo lực bút
        const cum = [0];
        for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        const len = cum[cum.length - 1];
        const out = pts.map((p, i) => {
            const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)];
            const tx = b[0] - a[0], ty = b[1] - a[1], tl = Math.hypot(tx, ty) || 1;
            const s = cum[i], wob = 0.55 * Math.sin(s / 41) + 0.35 * Math.sin(s / 13 + 1.3);
            return { x: p[0] - ty / tl * wob, y: p[1] + tx / tl * wob, s };
        });
        for (let i = 0; i < out.length; i++) {
            const a = out[Math.max(0, i - 3)], p = out[i], b = out[Math.min(out.length - 1, i + 3)];
            const a1 = Math.atan2(p.y - a.y, p.x - a.x), a2 = Math.atan2(b.y - p.y, b.x - p.x);
            let da = Math.abs(a2 - a1); if (da > Math.PI) da = 2 * Math.PI - da;
            const u = p.s / len;
            let w = 1.25 + 0.22 * Math.sin(p.s / 70) + Math.min(0.9, da * 2.4);
            if (u < 0.035) w += (1 - u / 0.035) * 1.5;
            if (u > 0.88) w *= Math.max(0.12, (1 - u) / 0.12);
            p.w = w;
        }
        this.ink = { pts: out, len };
        this.inkDur = clamp(len / 2.1, 800, 1250);
        // các phần trong ô đăng nhập hiện ra khi đầu bút đi ngang qua
        this.penEls = $$('#authCard .pen').map(el => ({ el, y: el.getBoundingClientRect().top }));
        // spot nhỏ mực văng ở đầu nét (cố định)
        let seed = 9;
        const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
        this.ink.splat = Array.from({ length: 7 }, () => ({ dx: (rnd() - 0.4) * 22, dy: (rnd() - 0.6) * 14, r: 0.5 + rnd() * 1.2, a: 0.35 + rnd() * 0.5 }));
    },
    inkHead(now) {
        if (!this.ink) return 0;
        if (this.reduced) return this.ink.len;
        const u = clamp((now - this.inkT0) / this.inkDur, 0, 1);
        return easeInOut(u) * this.ink.len;
    },
    inkTail(now) {
        if (!this.ink || !this.tailDur) return 0;
        return easeInCubic(clamp((now - this.tail0) / this.tailDur, 0, 1)) * this.ink.len;
    },
    pointAt(s) {
        const P = this.ink.pts;
        let lo = 0, hi = P.length - 1;
        while (lo < hi - 1) { const m = (lo + hi) >> 1; if (P[m].s < s) lo = m; else hi = m; }
        return P[hi];
    },
    drawInk(g, sHead, sTail, now) {
        const ink = this.ink; if (!ink || sHead <= sTail) return;
        const css = getComputedStyle(document.documentElement), col = css.getPropertyValue('--ink').trim() || '#1d2725';
        const P = ink.pts;
        g.save(); g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = col;
        // hai lượt: quầng loang mờ rồi nét chính; gom các đoạn có độ dày gần nhau vào một đường
        for (const [extra, alpha] of [[1.8, 0.07], [0, 0.86]]) {
            g.globalAlpha = alpha;
            let i = 0;
            while (i < P.length - 1) {
                if (P[i + 1].s <= sTail) { i++; continue; }
                if (P[i].s >= sHead) break;
                const w0 = P[i].w;
                g.beginPath(); g.moveTo(P[i].x, P[i].y);
                let j = i + 1;
                while (j < P.length && P[j - 1].s < sHead && Math.abs(P[j].w - w0) < 0.12) { g.lineTo(P[j].x, P[j].y); j++; }
                if (j < P.length && P[j - 1].s < sHead) g.lineTo(P[j].x, P[j].y);
                g.lineWidth = w0 + extra; g.stroke();
                i = j;
            }
        }
        // giọt mực ở đầu nét
        if (sTail <= 0) {
            const s0 = P[0], k = clamp((now - this.inkT0) / 260, 0, 1), e = this.reduced ? 1 : 1 - Math.pow(1 - k, 3);
            g.fillStyle = col; g.globalAlpha = 0.82 * e;
            for (const [dx, dy, r] of [[0, 0, 3.2], [1.6, -0.8, 2.3], [-1.1, 1.1, 2]]) { g.beginPath(); g.arc(s0.x + dx, s0.y + dy, r * e, 0, 7); g.fill(); }
            for (const d of ink.splat) { g.globalAlpha = d.a * e; g.beginPath(); g.arc(s0.x + d.dx, s0.y + d.dy, d.r, 0, 7); g.fill(); }
        }
        // ngòi bút khi đang vẽ
        if (sHead < ink.len && !this.tailDur) {
            const p = this.pointAt(sHead);
            g.globalAlpha = 0.9; g.fillStyle = col; g.beginPath(); g.arc(p.x, p.y, Math.max(1, p.w * 0.85), 0, 7); g.fill();
        }
        g.restore();
    },

    // ---------------- vòng vẽ ----------------
    kick() { if (!this.raf && this.on) this.raf = requestAnimationFrame(t => this.frame(t)); },
    frame(now) {
        this.raf = 0;
        if (!this.on) return;
        let anim = false;
        if (this.to) {
            const p = clamp((now - this.mt0) / this.mdur, 0, 1), e = easeInOut(p);
            const A = this.from.vals, B = this.to.vals, out = new Float32Array(B.length);
            for (let k = 0; k < B.length; k++) { const a = A[k], b = B[k]; out[k] = a !== a ? b : (b !== b ? (p < 1 ? a : NaN) : a + (b - a) * e); }
            const q = {};
            for (const key in this.to.q) q[key] = this.from.q[key] + (this.to.q[key] - this.from.q[key]) * e;
            this.cur = { ...this.to, vals: out, q };
            if (p < 1) anim = true; else { this.cur = this.to; this.to = null; }
            this.baseDirty = true;
        }
        if (this.flDur) {
            const p = clamp((now - this.fl0) / this.flDur, 0, 1);
            this.flat = this.flFrom * (1 - easeInCubic(p));
            this.baseDirty = true;
            if (p < 1) anim = true;
        }
        // nét mực: hiện các phần của ô đăng nhập khi đầu bút đi qua; bắt đầu lượt quét khi bút gần tới hình
        const head = this.inkHead(now), tail = this.inkTail(now);
        if (this.ink && !this.reduced && (head < this.ink.len || (this.tailDur && tail < this.ink.len))) anim = true;
        if (this.ink && this.penEls.length) {
            const hy = head > 0 ? this.pointAt(head).y : -1e9;
            const turned = head > this.ink.len * 0.07;
            this.penEls = this.penEls.filter(o => { if (turned && hy >= o.y - 14) { o.el.classList.add('in'); return false; } return true; });
        }
        // lượt quét bắt đầu khi đầu bút chạm tới trục đáy của hình: bút kẻ trục, vệ tinh quét ảnh cùng lúc
        if (this.rv0 < 0 && this.cur && now >= this.scanAt && (!this.ink || head >= this.ink.len * 0.6 || this.reduced)) this.rv0 = now;
        if (this.rv0 < 0) { if (this.cur) anim = true; }
        else if (now - this.rv0 < this.rvDur * 1.45) { anim = true; this.baseDirty = true; }
        if (!this.noteShown && this.rv0 !== -1 && (this.reduced || now - this.rv0 > this.rvDur * 0.85)) { $('#spNote')?.classList.add('in'); this.noteShown = true; }
        if (this.baseDirty) this.renderBase(now);
        this.compose(now, head, tail);
        if (anim) this.kick();
    },
    renderBase(now) {
        const b = this.bctx;
        b.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        b.drawImage(this.paper, 0, 0, this.W, this.H);
        this.drawRidges(b, now);
        this.drawTicks(b, now);
        this.baseDirty = false;
    },
    compose(now, head, tail) {
        const g = this.g;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.drawImage(this.base, 0, 0);
        g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        this.drawScan(g, now);
        this.drawHover(g);
        if (this.ink) {
            const done = head >= this.ink.len && !this.tailDur;
            if (done) {
                if (!this.inkCache) {
                    const c = document.createElement('canvas'); c.width = this.cv.width; c.height = this.cv.height;
                    const cg = c.getContext('2d'); cg.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
                    this.drawInk(cg, this.ink.len, 0, now + 1e6);
                    this.inkCache = c;
                }
                g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(this.inkCache, 0, 0); g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
            } else this.drawInk(g, head, tail, now);
        }
        this.drawHoverLabel(g);
    },

    // ---------------- đường nhiệt ----------------
    rowPts(r, k) {
        const gr = this.cur, P = this.plot, { nx, vals, q } = gr;
        const span = Math.max(1, q.p99 - q.p05), base = P.y0 + r * P.sp;
        const runs = []; let run = [];
        for (let x = 0; x < nx; x++) {
            const v = vals[r * nx + x];
            if (v !== v) { if (run.length) runs.push(run); run = []; continue; }
            const h = Math.pow(clamp((v - q.p05) / span, 0, 1.08), 1.7) * P.amp * k;
            run.push([P.x0 + x * P.dx, base - h, v]);
        }
        if (run.length) runs.push(run);
        return { runs, base };
    },
    drawRidges(b, now) {
        const gr = this.cur, P = this.plot; if (!gr || !P) return;
        const css = getComputedStyle(document.documentElement);
        const ink = css.getPropertyValue('--ink').trim() || '#1d2725';
        const q = gr.q, ny = gr.ny;
        const t = this.rv0 < 0 ? 0 : (now - this.rv0) / this.rvDur;
        const scanRow = t * ny * 1.05, fade = this.flDur ? this.flat : 1;
        b.lineJoin = 'round'; b.lineCap = 'round';
        for (let r = 0; r < ny; r++) {
            const rv = clamp((scanRow - r) / 5, 0, 1);
            if (rv <= 0) continue;
            const ease = 1 - Math.pow(1 - rv, 3), k = ease * this.flat;
            const { runs, base } = this.rowPts(r, k);
            for (const run of runs) {
                if (run.length < 2) continue;
                // tô mặt giấy dưới đường để che các đường phía sau
                b.beginPath(); b.moveTo(run[0][0], base + 1);
                for (const p of run) b.lineTo(p[0], p[1]);
                b.lineTo(run[run.length - 1][0], base + 1); b.closePath();
                b.fillStyle = this.basePat; b.fill();
                b.beginPath(); run.forEach((p, j) => j ? b.lineTo(p[0], p[1]) : b.moveTo(p[0], p[1]));
                b.strokeStyle = ink; b.globalAlpha = (0.3 + 0.5 * ease) * fade; b.lineWidth = 1.05; b.stroke();
                // 10 % nóng nhất tô đỏ, kế đó tô cam; 5 % mát nhất (mặt nước) tô xanh
                for (const [lo, hi, col, a] of [[q.p90, 999, '#e03131', 0.95], [q.p75, q.p90, '#f76707', 0.6], [-999, q.p05, '#1c7ed6', 0.5]]) {
                    b.beginPath(); let pen = false;
                    for (const p of run) { const on = p[2] >= lo && p[2] < hi; if (on) { pen ? b.lineTo(p[0], p[1]) : b.moveTo(p[0], p[1]); pen = true; } else pen = false; }
                    b.strokeStyle = col; b.globalAlpha = a * ease * fade; b.lineWidth = 1.6; b.stroke();
                }
                b.globalAlpha = 1;
            }
        }
    },
    // vạch kinh độ, vĩ độ quanh hình (như khung bản đồ), hiện sau lượt quét
    drawTicks(b, now) {
        const P = this.plot, gr = this.cur; if (!P || !gr || this.rv0 < 0 || this.W <= 900) return;
        const a = clamp(((now - this.rv0) / this.rvDur - 0.95) / 0.35, 0, 1) * (this.flDur ? this.flat : 1);
        if (a <= 0) return;
        const [W0, S0, E0, N0] = this.bounds, mN = MERC(N0), mS = MERC(S0);
        const css = getComputedStyle(document.documentElement), muted = css.getPropertyValue('--muted').trim() || '#697572';
        b.save(); b.globalAlpha = a * 0.85; b.strokeStyle = muted; b.fillStyle = muted; b.lineWidth = 1;
        b.font = "500 11px 'Source Sans 3', sans-serif";
        b.textAlign = 'right'; b.textBaseline = 'middle';
        for (const lat of [10.5, 10.75, 11, 11.25, 11.5]) {
            if (lat <= S0 || lat >= N0) continue;
            const y = P.y0 + (mN - MERC(lat)) / (mN - mS) * gr.ny * P.sp;
            b.beginPath(); b.moveTo(P.x0 - 26, y); b.lineTo(P.x0 - 18, y); b.stroke();
            b.fillText(dmsShort(lat, true), P.x0 - 31, y);
        }
        const yb = P.y0 + gr.ny * P.sp + 6;
        b.textAlign = 'center'; b.textBaseline = 'top';
        for (const lon of [106.5, 107, 107.5]) {
            if (lon <= W0 || lon >= E0) continue;
            const x = P.x0 + (lon - W0) / (E0 - W0) * P.pw;
            b.beginPath(); b.moveTo(x, yb); b.lineTo(x, yb + 6); b.stroke();
            b.fillText(dmsShort(lon, false), x, yb + 9);
        }
        b.restore();
    },
    // vệt quét của vệ tinh trong lượt đầu, kèm vĩ độ đang quét
    drawScan(g, now) {
        const P = this.plot, gr = this.cur;
        if (!P || !gr || this.rv0 < 0 || this.flDur) return;
        const t = (now - this.rv0) / this.rvDur;
        if (t <= 0 || t >= 1.08) return;
        const scanRow = t * gr.ny * 1.05, row = Math.min(gr.ny - 1, scanRow), y = P.y0 + row * P.sp;
        const css = getComputedStyle(document.documentElement), focus = css.getPropertyValue('--focus').trim() || '#0d6e78';
        const fa = clamp((1.08 - t) * 7, 0, 1);
        const grd = g.createLinearGradient(0, y - 46, 0, y);
        grd.addColorStop(0, 'rgba(13,110,120,0)'); grd.addColorStop(1, `rgba(13,110,120,${0.1 * fa})`);
        g.fillStyle = grd; g.fillRect(P.x0 - 24, y - 46, P.pw + 48, 46);
        g.strokeStyle = focus; g.globalAlpha = 0.8 * fa; g.lineWidth = 1;
        g.beginPath(); g.moveTo(P.x0 - 24, y); g.lineTo(P.x0 + P.pw + 24, y); g.stroke();
        const [, S0, , N0] = this.bounds, mN = MERC(N0), mS = MERC(S0);
        const lat = UNMERC(mN - (row / gr.ny) * (mN - mS));
        g.fillStyle = focus; g.font = "600 11px 'Source Sans 3', sans-serif"; g.textBaseline = 'middle';
        const label = `đang quét ${dmsShort(lat, true)}`, lw = g.measureText(label).width;
        // màn hình hẹp không đủ chỗ bên phải hình -> đặt nhãn ngay trên vệt quét, sát mép phải
        if (P.x0 + P.pw + 30 + lw > this.W - 8) { g.textAlign = 'right'; g.fillText(label, this.W - 10, y - 9); }
        else { g.textAlign = 'left'; g.fillText(label, P.x0 + P.pw + 30, y); }
        g.globalAlpha = 1;
    },

    // ---------------- rê chuột: nhiệt độ tại chỗ ----------------
    onMove(e) {
        const P = this.plot, gr = this.cur;
        if (!P || !gr || this.flDur || this.rv0 < 0 || performance.now() - this.rv0 < this.rvDur * 1.2) return;
        const mx = e.clientX, my = e.clientY;
        if (mx < P.x0 - 6 || mx > P.x0 + P.pw + 6 || my < P.y0 - P.amp - 10 || my > P.y0 + gr.ny * P.sp + 6 || e.target.closest('.sp-panel, .sp-note')) { this.setHover(null); return; }
        const c = clamp(Math.round((mx - P.x0) / P.dx), 0, gr.nx - 1);
        const span = Math.max(1, gr.q.p99 - gr.q.p05);
        // đường ở phía trước (gần người xem) che đường phía sau -> chọn đường trước nhất mà con trỏ nằm giữa đỉnh và chân
        let pick = null;
        for (let r = gr.ny - 1; r >= 0; r--) {
            const v = gr.vals[r * gr.nx + c]; if (v !== v) continue;
            const base = P.y0 + r * P.sp, top = base - Math.pow(clamp((v - gr.q.p05) / span, 0, 1.08), 1.7) * P.amp;
            if (my >= top - 3 && my <= base + 2) { pick = { r, c, v }; break; }
        }
        this.setHover(pick);
    },
    setHover(h) {
        const same = (a, b) => a === b || (a && b && a.r === b.r && a.c === b.c);
        if (same(h, this.hover)) return;
        this.hover = h;
        $('#splash').classList.toggle('probing', !!h);
        this.kick();
    },
    drawHover(g) {
        const h = this.hover; if (!h || !this.cur) return;
        const css = getComputedStyle(document.documentElement), ink = css.getPropertyValue('--ink').trim() || '#1d2725';
        const { runs } = this.rowPts(h.r, this.flat);
        g.save(); g.strokeStyle = ink; g.lineWidth = 2.1; g.lineJoin = 'round'; g.globalAlpha = 0.95;
        for (const run of runs) { g.beginPath(); run.forEach((p, j) => j ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); g.stroke(); }
        g.restore();
    },
    drawHoverLabel(g) {
        const h = this.hover, P = this.plot, gr = this.cur; if (!h || !gr) return;
        const span = Math.max(1, gr.q.p99 - gr.q.p05);
        const x = P.x0 + h.c * P.dx, y = P.y0 + h.r * P.sp - Math.pow(clamp((h.v - gr.q.p05) / span, 0, 1.08), 1.7) * P.amp;
        const [W0, S0, E0, N0] = this.bounds, mN = MERC(N0), mS = MERC(S0);
        const lat = UNMERC(mN - ((h.r + 0.5) / gr.ny) * (mN - mS)), lon = W0 + (h.c + 0.5) / gr.nx * (E0 - W0);
        const css = getComputedStyle(document.documentElement);
        const tip = css.getPropertyValue('--tip').trim() || '#1d2725', tipInk = css.getPropertyValue('--tip-ink').trim() || '#fff', tipMuted = css.getPropertyValue('--tip-muted').trim() || '#aaa';
        const t1 = fmtViU('LST', h.v), t2 = `${dmsShort(lat, true)}, ${dmsShort(lon, false)}`;
        g.save();
        g.fillStyle = tip; g.beginPath(); g.arc(x, y, 3.4, 0, 7); g.fill();
        g.strokeStyle = tipInk; g.lineWidth = 1.5; g.stroke();
        g.font = "700 14px 'Source Sans 3', sans-serif"; const w1 = g.measureText(t1).width;
        g.font = "500 11px 'Source Sans 3', sans-serif"; const w2 = g.measureText(t2).width;
        const bw = Math.max(w1, w2) + 20, bh = 40;
        let bx = x + 12, by = y - bh - 10;
        if (bx + bw > this.W - 8) bx = x - bw - 12;
        if (by < 8) by = y + 12;
        g.fillStyle = tip; g.globalAlpha = 0.94;
        g.beginPath(); g.roundRect ? g.roundRect(bx, by, bw, bh, 6) : g.rect(bx, by, bw, bh); g.fill();
        g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
        g.fillStyle = tipInk; g.font = "700 14px 'Source Sans 3', sans-serif"; g.fillText(t1, bx + 10, by + 18);
        g.fillStyle = tipMuted; g.font = "500 11px 'Source Sans 3', sans-serif"; g.fillText(t2, bx + 10, by + 32);
        g.restore();
    },

    // ---------------- mở đầu và kết thúc ----------------
    intro() {
        const sp = $('#splash');
        const rv = $$('#splash .rv');
        const now = performance.now();
        if (this.reduced) {
            $$('#splash .rv, #splash .pen, #authCard').forEach(e => e.classList.add('in'));
            this.inkT0 = now - 1e6; this.scanAt = now; return;
        }
        rv.forEach((e, j) => setTimeout(() => e.classList.add('in'), 40 + j * 80));
        setTimeout(() => $('#authCard').classList.add('in'), 260);
        this.inkT0 = now + 180;
        this.scanAt = now + 280;
        // màn hình hẹp không vẽ nét mực: các phần trong ô đăng nhập hiện lần lượt theo thời gian
        setTimeout(() => {
            if (this.ink) return;
            $$('#authCard .pen').forEach((e, j) => setTimeout(() => e.classList.add('in'), j * 70));
        }, 520);
        // lưới an toàn: sau 4 giây mọi phần chắc chắn đã hiện
        setTimeout(() => $$('#splash .pen, #splash .rv').forEach(e => e.classList.add('in')), 4000);
        sp.classList.add('ready');
    },
    // hạ phẳng các đường và rút nét mực (khi đăng nhập xong)
    exit(ms = 700) {
        clearTimeout(this.timer);
        this.setHover(null);
        const now = performance.now();
        this.flFrom = this.flat; this.fl0 = now; this.flDur = ms;
        if (this.ink) { this.tail0 = now; this.tailDur = ms; this.inkCache = null; }
        this.kick();
        return sleep(ms);
    }
};
// giữ tên cũ cho các chỗ gọi Ridge.* ở main.js
const Ridge = {
    get on() { return Splash.on; },
    start: ym => Splash.start(ym),
    setMonths: () => Splash.setMonths(),
    paint: () => { Splash.paperKey = ''; Splash.makePaper(); Splash.basePat = Splash.bctx?.createPattern(Splash.paper, 'no-repeat'); Splash.inkCache = null; Splash.baseDirty = true; Splash.kick(); }
};

// ---------------------------------------------------------------------
// BIỂU MẪU ĐĂNG NHẬP / ĐĂNG KÝ
// ---------------------------------------------------------------------
function pwScore(p) {
    if (!p) return 0;
    let s = p.length >= 6 ? 1 : 0;
    if (p.length >= 10) s++;
    if (/[A-Z]/.test(p) && /[a-z]/.test(p)) s++;
    if (/\d/.test(p) && /[^A-Za-z0-9]/.test(p)) s++;
    return clamp(s, p.length ? 1 : 0, 4);
}
function moveAuthInk() {
    const on = $('#authTabs button.on'), ink = $('#authTabs .auth-ink');
    if (!on || !ink) return;
    ink.style.left = on.offsetLeft + 'px'; ink.style.width = on.offsetWidth + 'px';
}
const Auth = {
    waitData: null,     // hàm chờ dữ liệu tải xong (đặt ở main.js)
    show() {
        return new Promise(resolve => {
            const card = $('#authCard');
            const tab = t => {
                $$('#authTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
                moveAuthInk();
                $('#loginForm').hidden = t !== 'login'; $('#regForm').hidden = t !== 'register';
                $$(`#${t === 'login' ? 'loginForm' : 'regForm'} .pen`).forEach(e => e.classList.add('in'));
                (t === 'login' ? ($('#lgUser').value ? $('#lgPass') : $('#lgUser')) : $('#rgName')).focus();
                // ô đăng nhập đổi chiều cao -> vẽ lại nét mực bám theo
                requestAnimationFrame(() => { Splash.layoutInk(); Splash.kick(); });
            };
            $$('#authTabs button').forEach(b => b.onclick = () => tab(b.dataset.tab));
            requestAnimationFrame(moveAuthInk);
            document.fonts?.ready.then(moveAuthInk);
            $$('.fld .eye').forEach(b => b.onclick = () => {
                const inp = $('#' + b.dataset.for), show = inp.type === 'password';
                inp.type = show ? 'text' : 'password';
                b.innerHTML = `<i class="fa-regular ${show ? 'fa-eye-slash' : 'fa-eye'}"></i>`;
                b.title = show ? 'Ẩn mật khẩu' : 'Hiện mật khẩu';
                inp.focus();
            });
            const caps = e => { if (e.getModifierState) $('#capsWarn').hidden = !e.getModifierState('CapsLock'); };
            $('#lgPass').addEventListener('keyup', caps); $('#lgPass').addEventListener('keydown', caps);
            $('#rgPass').addEventListener('input', e => {
                const s = pwScore(e.target.value);
                $('#pwMeter').dataset.s = s;
                $('#pwMeter span').textContent = !e.target.value ? 'Tối thiểu 6 ký tự' : ['Quá ngắn', 'Yếu', 'Tạm được', 'Khá mạnh', 'Rất mạnh'][e.target.value.length < 6 ? 0 : s];
            });
            const last = store.get('gbd_last_user');
            if (last) $('#lgUser').value = last;
            setTimeout(() => (last ? $('#lgPass') : $('#lgUser')).focus({ preventScroll: true }), 650);
            const fail = (errEl, msg) => { errEl.textContent = msg; card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); };
            const setBtn = (form, state, text) => {
                const b = $('button[type=submit]', form);
                b.disabled = state === 'loading' || state === 'done';
                b.classList.toggle('loading', state === 'loading');
                b.classList.toggle('done', state === 'done');
                if (text) $('.t', b).textContent = text;
            };
            const finish = async (form, user, label) => {
                setBtn(form, 'loading', 'Đang tải dữ liệu bản đồ');
                try { await this.waitData?.(); }
                catch (e) { setBtn(form, '', label); fail(form === $('#loginForm') ? $('#lgErr') : $('#rgErr'), 'Không tải được dữ liệu: ' + e.message); return; }
                setBtn(form, 'done', `Xin chào, ${user.name}`);
                await sleep(420);
                resolve(user);
            };
            $('#btnDemo').onclick = () => { $('#lgUser').value = 'nguoidung'; $('#lgPass').value = '123456'; $('#lgRemember').checked = false; $('#loginForm').requestSubmit(); };
            $('#loginForm').onsubmit = async e => {
                e.preventDefault();
                const u = $('#lgUser').value.trim(), p = $('#lgPass').value;
                $('#lgErr').textContent = '';
                if (!u || !p) return fail($('#lgErr'), 'Nhập tên đăng nhập và mật khẩu để tiếp tục.');
                setBtn(e.target, 'loading', 'Đang kiểm tra');
                let user;
                try { user = await Backend.login(u, p); }
                catch (err) { setBtn(e.target, '', 'Đăng nhập'); fail($('#lgErr'), err.message); return; }
                if ($('#lgRemember').checked) store.set('gbd_last_user', user.u); else store.del('gbd_last_user');
                finish(e.target, user, 'Đăng nhập');
            };
            $('#regForm').onsubmit = async e => {
                e.preventDefault();
                const name = $('#rgName').value.trim(), u = $('#rgUser').value.trim(), p = $('#rgPass').value, p2 = $('#rgPass2').value;
                $('#rgErr').textContent = '';
                const err = validateNewUser(u, name, p, p2);
                if (err) return fail($('#rgErr'), err);
                setBtn(e.target, 'loading', 'Đang tạo tài khoản');
                let user;
                try { user = await Backend.register(u, name, p); }
                catch (er) { setBtn(e.target, '', 'Tạo tài khoản'); fail($('#rgErr'), er.message); return; }
                store.set('gbd_last_user', user.u);
                toast(`Đã tạo tài khoản <b>${esc(u)}</b>`, 'ok');
                finish(e.target, user, 'Tạo tài khoản');
            };
        });
    },
    // rời màn hình đăng nhập: nét mực rút về, các đường nhiệt hạ phẳng, chữ trượt đi, màn hình mờ dần vào bản đồ
    async leave() {
        const sp = $('#splash');
        $$('#splash .rv, #authCard, #splash .sp-note').forEach((e, j, all) => e.style.setProperty('--d', `${(all.length - 1 - j) * 45}ms`));
        sp.classList.add('leaving');
        await Splash.exit(Splash.reduced ? 10 : 680);
        sp.classList.add('out');
        setTimeout(() => { Splash.stop(); sp.remove(); }, 700);
    }
};
