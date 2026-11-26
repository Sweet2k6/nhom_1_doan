/* =====================================================================
   GIAO DIỆN: cột trái (thời gian, ngưỡng, xếp hạng, tìm kiếm), dòng thời gian,
              cột phải (chi tiết, thống kê, so sánh, hỏi giá trị tại điểm)
   ===================================================================== */
let wardKey = null, statsKey = null, cmpKey = null;

function refresh(opts = {}) {
    if (!DATA || !map.getSource('wards')) return;
    computeAll();
    updateWardStyle(opts.dur ?? 600, opts.wave);
    if (!opts.skipPixels) { updatePixels(); D3.refreshTerrain(); }
    renderLegend();
    renderTitle(opts.titleAnim);
    renderResultChip();
    renderRank();
    renderTimelineNow();
    renderRight();
    renderPin(false);
    syncHash();
}

function howText() {
    if (S.view === '3D') {
        const hk = D3.hKey();
        const h = hk === S.idx ? '' : `, chiều cao theo ${CFG[hk].name.toLowerCase()}`;
        return (S.d3.mode === 'terrain' ? 'lưới 480 m nổi khối' : 'khối nổi theo phường') + h;
    }
    return S.layer === 'pixel' ? 'tô từng ô ảnh 120 m' : 'tô theo phường, xã';
}
function renderTitle(anim) {
    if (!CUR) return;
    const c = CFG[S.idx];
    $('#mapTitleH').textContent = `${c.short}${c.unit ? ' (' + c.unit + ')' : ''}`;
    $('#mapTitleP').innerHTML = ctxLabel() + (S.layer === 'pixel' || S.view === '3D' ? '; ' + howText() : '');
    const badge = $('#mapBadge');
    if (CUR.c.type === 'month' && CUR.M[S.idx].length) {
        const ym = CUR.M[S.idx][0], filled = isFilled(S.idx, ym), fr = obsFrac(S.idx, ym);
        badge.className = 'src-badge ' + (filled ? 'fill' : 'obs');
        badge.textContent = filled ? 'Nội suy' : (fr != null ? `Ảnh thật ${Math.round(fr * 100)} %` : 'Ảnh thật');
        badge.title = filled ? 'Tháng này mây che kín, không có ảnh vệ tinh – giá trị nội suy từ các tháng lân cận'
            : fr != null ? `${Math.round(fr * 100)} % diện tích có ảnh vệ tinh không mây; chỗ mây che được lấp bằng nội suy theo thời gian` : 'Ảnh vệ tinh thật';
        badge.hidden = false;
    } else badge.hidden = true;
    if (anim) for (const el of [$('#mapTitleH'), $('#mapTitleP')]) { el.classList.remove('swap-anim'); void el.offsetWidth; el.classList.add('swap-anim'); }
}

function renderLegend() {
    const c = CFG[S.idx], grad = gradientCss(S.idx), bar = $('#legBar');
    if (bar.dataset.g && bar.dataset.g !== grad) {
        const old = document.createElement('i'); old.className = 'old'; old.style.background = bar.dataset.g;
        bar.appendChild(old); setTimeout(() => old.remove(), 600);
    }
    bar.dataset.g = grad; bar.style.background = grad;
    $('#legTicks').innerHTML = niceTicks(c.min, c.max).map(v => `<span style="left:${(v - c.min) / (c.max - c.min) * 100}%">${(+v.toFixed(2)).toLocaleString('vi-VN')}</span>`).join('');
    $('#legLow').textContent = '◀ ' + c.lowTxt;
    $('#legHigh').textContent = c.highTxt + ' ▶';
    // biểu đồ cột nhỏ phía trên thang màu: có bao nhiêu phường ở mỗi khoảng giá trị
    if (CUR) {
        const bins = 24, cnt = new Array(bins).fill(0), V = CUR.V[S.idx];
        for (let i = 0; i < N; i++) if (isFinite(V[i])) cnt[clamp(Math.floor((V[i] - c.min) / (c.max - c.min) * bins), 0, bins - 1)]++;
        const mx = Math.max(1, ...cnt);
        $('#legHist').innerHTML = cnt.map(n => `<i style="height:${n ? Math.max(2, n / mx * 17) : 0}px" title="${n} phường, xã"></i>`).join('');
    }
    let ex = '';
    if (S.view === '3D') {
        const hk = D3.hKey();
        ex += `<span>Khối càng cao, ${hk === 'NDVI' ? 'càng nhiều cây xanh' : hk === 'TVDI' ? 'càng khô hạn' : 'càng nóng'}</span>`;
    }
    if (CUR?.anyF) ex += `<span><i class="sw" style="background:var(--surface);box-shadow:inset 0 0 0 2px var(--focus)"></i>Thỏa bộ lọc</span><span><i class="sw" style="background:#e4e8e6"></i>Không thỏa</span>`;
    if (CUR && CUR.V[S.idx].some(v => !isFinite(v))) ex += `<span><i class="sw" style="background:#c8cfcc"></i>Chưa có số liệu</span>`;
    $('#legExtra').innerHTML = ex;
}

function renderDataNote() {
    if (!DATA) return;
    const ms = DATA.indices[S.idx].months || [];
    const fill = ms.filter(m => isFilled(S.idx, m)).length;
    $('#dataNote').innerHTML = `${CFG[S.idx].short}: <b>${ms.length - fill}</b> tháng có ảnh vệ tinh thật` +
        (fill ? `, <b>${fill}</b> tháng mây che kín được nội suy (vạch chéo trên dải thời gian).` : '.');
    $('#obsDot').hidden = !S.obsOnly;
}

// ---------- Ngưỡng ----------
function buildThresholds() {
    $('#thrBox').innerHTML = IDX.map(k => {
        const t = CFG[k].thr, f = S.filters[k];
        return `<div class="thr ${f.on ? 'on' : ''}" data-k="${k}" style="--c:${CFG[k].color}">
            <label class="switch" title="Bật/tắt lọc ${CFG[k].name.toLowerCase()}"><input type="checkbox" class="on" ${f.on ? 'checked' : ''}><span></span></label>
            <span class="tag ${k}" title="${CFG[k].short}">${k}</span>
            <select class="op" aria-label="Phép so sánh"><option value=">" ${f.op === '>' ? 'selected' : ''}>&gt;</option><option value="<" ${f.op === '<' ? 'selected' : ''}>&lt;</option></select>
            <input type="number" class="val" step="${t.step}" value="${f.val}" aria-label="Ngưỡng ${CFG[k].name}">
            <span class="unit">${CFG[k].unit || '&nbsp;'}</span>
            <input type="range" class="rng" min="${t.min}" max="${t.max}" step="${t.step}" value="${f.val}" aria-label="Thanh trượt ngưỡng ${CFG[k].name}">
        </div>`;
    }).join('');
    $$('#thrBox .thr').forEach(row => {
        const k = row.dataset.k, f = S.filters[k];
        const turnOn = () => { if (!f.on) { f.on = true; $('.on', row).checked = true; } };
        const upd = () => { row.classList.toggle('on', f.on); refreshFilters(); };
        $('.on', row).addEventListener('change', e => { f.on = e.target.checked; upd(); });
        $('.op', row).addEventListener('change', e => { f.op = e.target.value; turnOn(); upd(); });
        $('.val', row).addEventListener('input', e => { const v = parseFloat(e.target.value); if (isFinite(v)) { f.val = v; $('.rng', row).value = v; turnOn(); upd(); } });
        $('.rng', row).addEventListener('input', e => { f.val = parseFloat(e.target.value); $('.val', row).value = f.val; turnOn(); upd(); });
    });
    renderFilterCount();
}
function renderFilterCount() {
    const on = IDX.filter(k => S.filters[k].on);
    $('#filterCount').textContent = on.length; $('#filterCount').hidden = !on.length;
    $('#filterSum').textContent = on.map(k => `${k} ${S.filters[k].op} ${S.filters[k].val}`).join(', ');
}
// đổi ngưỡng chỉ cần tô lại phường (ảnh ô không phụ thuộc ngưỡng)
function refreshFilters() {
    computeAll(); updateWardStyle(300); renderLegend(); renderResultChip(); renderRank(); renderRight(); renderFilterCount(); renderPin(false);
    syncHash();
}
function renderResultChip() {
    const el = $('#resultChip');
    if (!CUR.anyF) { el.hidden = true; return; }
    const conds = IDX.filter(k => S.filters[k].on).map(k => `${k} ${S.filters[k].op} ${S.filters[k].val}${CFG[k].unit ? ' ' + CFG[k].unit : ''}`).join(' và ');
    el.innerHTML = `<b>${CUR.nMatch}</b> trên ${CUR.rank[S.idx].n} phường, xã thỏa ${conds}`;
    el.hidden = false;
}

// ---------- Xếp hạng (hiệu ứng FLIP khi đổi thứ tự, hiện lần lượt khi mở thẻ) ----------
let rankStagger = false;
function renderRank() {
    const k = S.sortBy, V = CUR.V;
    const q = fold(S.search.trim());
    let ids = [...Array(N).keys()].filter(i => isFinite(V[k][i]));
    ids.sort((a, b) => S.sortDir === 'desc' ? V[k][b] - V[k][a] : V[k][a] - V[k][b]);
    const total = ids.length;
    const rankOf = new Map(ids.map((i, j) => [i, j + 1]));
    if (S.onlyMatch && CUR.anyF) ids = ids.filter(i => CUR.match[i] === 1);
    if (q) ids = ids.filter(i => META[i].key.includes(q));
    $('#rankCount').textContent = total;
    $$('#rankHead button').forEach(b => {
        const s = b.dataset.sort;
        b.classList.toggle('on', s === k);
        b.textContent = `${s}${s === k ? (S.sortDir === 'desc' ? ' ↓' : ' ↑') : ''}`;
        b.title = `Xếp theo ${CFG[s].name.toLowerCase()} – bấm lần nữa để đảo chiều`;
    });
    const list = $('#rankList');
    const before = new Map();
    list.querySelectorAll('.rank-row').forEach(r => before.set(r.dataset.i, r.getBoundingClientRect().top));
    const cell = (kk, i) => `<span class="c ${kk === k ? 'on' : ''}" style="background:${pillBg(kk, V[kk][i], .55)}">${fmtVi(kk, V[kk][i])}</span>`;
    list.innerHTML = ids.length ? ids.map(i => {
        const m = META[i], mt = CUR.match[i], rk = rankOf.get(i);
        return `<div class="rank-row ${S.selected === i ? 'sel' : ''} ${mt === 1 ? 'match' : ''} ${mt === 0 ? 'dim' : ''}" data-i="${i}">
            <span class="rk ${rk <= 3 ? 'top' : ''}">${rk}</span>
            <span class="nm"><b title="${esc(m.name)}">${esc(m.ten_xa)}</b><small>${esc(m.loai)}</small></span>
            ${cell('LST', i)}${cell('NDVI', i)}${cell('TVDI', i)}
        </div>`;
    }).join('') : `<div class="empty">Không có phường, xã nào khớp. Bỏ bớt điều kiện lọc hoặc xoá chữ đang tìm.</div>`;
    if (rankStagger && S.tab === 'rank') {
        rankStagger = false;
        list.querySelectorAll('.rank-row').forEach((r, j) => { if (j < 22) { r.classList.add('st'); r.style.setProperty('--rd', j * 18 + 'ms'); } });
        return;
    }
    list.querySelectorAll('.rank-row').forEach(r => {
        const old = before.get(r.dataset.i);
        if (old == null) return;
        const dy = old - r.getBoundingClientRect().top;
        if (Math.abs(dy) < 1 || Math.abs(dy) > 1500) return;
        r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 520, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
}

// ---------- Lọc bảng xếp hạng theo tên ----------
function hiName(name, q) {
    if (!q) return esc(name);
    const f = fold(name), p = f.indexOf(q);
    if (p < 0 || f.length !== name.length) return esc(name);
    return esc(name.slice(0, p)) + '<mark>' + esc(name.slice(p, p + q.length)) + '</mark>' + esc(name.slice(p + q.length));
}
function searchWards(q) {
    let ids = [...Array(N).keys()];
    if (q) ids = ids.filter(i => META[i].key.includes(q));
    ids.sort((a, b) => {
        if (q) {
            const sa = META[a].nkey.startsWith(q) ? 0 : 1, sb = META[b].nkey.startsWith(q) ? 0 : 1;
            if (sa !== sb) return sa - sb;
        }
        return META[a].ten_xa.localeCompare(META[b].ten_xa, 'vi');
    });
    return ids;
}
function clearSearch(focus) {
    const box = $('#searchBox');
    box.value = ''; S.search = '';
    $('#searchClear').hidden = true;
    renderRank();
    if (focus) box.focus();
}
function bindSearch() {
    const box = $('#searchBox');
    box.addEventListener('input', e => { S.search = e.target.value; $('#searchClear').hidden = !S.search; renderRank(); });
    box.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); const r = $('#rankList .rank-row'); if (r) focusWard(+r.dataset.i); }
        else if (e.key === 'Escape') { e.stopPropagation(); clearSearch(false); box.blur(); }
    });
    $('#searchClear').addEventListener('click', () => clearSearch(true));
}

// ---------- Dòng thời gian: mỗi khung là một cột, cao = trung bình toàn thành, màu theo thang ----------
function buildFrames(keep) {
    const ms = availMonths(S.idx).filter(m => m >= S.from && m <= S.to);
    const prev = keep ? S.frames[S.frameI] : null;
    S.frames = S.mode === 'year' ? [...new Set(ms.map(m => m.slice(0, 4)))] : ms;
    if (prev && S.frames.length) {
        if (S.mode === 'year') S.frameI = Math.max(0, S.frames.indexOf(String(prev).slice(0, 4)));
        else {
            let best = 0, bd = 1e9;
            S.frames.forEach((f, j) => { const d = Math.abs(monthDiff(prev.length === 4 ? prev + '-06' : prev, f)); if (d < bd) { bd = d; best = j; } });
            S.frameI = best;
        }
    } else S.frameI = clamp(S.frameI, 0, Math.max(0, S.frames.length - 1));
    const r = $('#tlRange');
    r.max = Math.max(0, S.frames.length - 1); r.value = S.frameI;
    const yrs = {};
    S.frames.forEach((f, j) => { const y = String(f).slice(0, 4); if (!(y in yrs)) yrs[y] = j; });
    const n = Math.max(1, S.frames.length);
    const minGap = 30 / Math.max(60, $('#tlYears').clientWidth || 300) * 100;
    let lastPos = -99;
    $('#tlYears').innerHTML = Object.entries(yrs).map(([y, j]) => {
        const pos = (j + 0.5) / n * 100;
        if (pos - lastPos < minGap) return '';
        lastPos = pos;
        return `<span style="left:${pos}%">${S.mode === 'year' ? y : y}</span>`;
    }).join('');
    drawTlBars();
}
function frameStat(f) {
    const k = S.idx;
    const ms = S.mode === 'year' ? availMonths(k).filter(m => m.startsWith(f) && m >= S.from && m <= S.to) : [f];
    const vals = ms.map(m => DATA.series[k][m]?.city?.mean).filter(v => v != null);
    const obs = ms.filter(m => !isFilled(k, m)).length;
    return { v: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN, obs, n: ms.length };
}
// Dải màu theo thời gian: mỗi khung một vạch màu theo trung bình toàn thành (kiểu "dải ấm lên"),
// tháng nội suy phủ vạch chéo trắng – càng ít ảnh thật vạch càng dày
function drawTlBars() {
    const cv = $('#tlBars'), fr = S.frames, n = fr.length;
    const dpr = window.devicePixelRatio || 1, W = cv.clientWidth || 400, H = cv.clientHeight || 30;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    if (!n) return;
    const st = fr.map(frameStat), bw = W / n;
    st.forEach((s, j) => {
        const x0 = Math.round(j * bw), x1 = Math.max(x0 + 1, Math.round((j + 1) * bw));
        if (!isFinite(s.v)) { g.fillStyle = THEME.dark ? '#1c2523' : '#e8ecea'; g.fillRect(x0, 0, x1 - x0, H); return; }
        g.fillStyle = rgbStr(colorAt(S.idx, s.v) || [148, 160, 156]);
        g.fillRect(x0, 0, x1 - x0, H);
        const real = s.n ? s.obs / s.n : 1;
        if (real < 1) {
            g.save(); g.beginPath(); g.rect(x0, 0, x1 - x0, H); g.clip();
            g.strokeStyle = `rgba(255,255,255,${(0.35 + 0.45 * (1 - real)).toFixed(2)})`; g.lineWidth = 1.1;
            for (let d = -H; d < x1 - x0 + H; d += 4) { g.beginPath(); g.moveTo(x0 + d, H); g.lineTo(x0 + d + H, 0); g.stroke(); }
            g.restore();
        }
    });
    // khung đang xem: làm mờ các vạch khác một chút để vạch hiện tại nổi lên
    if (S.mode !== 'period') {
        const x0 = Math.round(S.frameI * bw), x1 = Math.max(x0 + 1, Math.round((S.frameI + 1) * bw));
        g.fillStyle = THEME.dark ? 'rgba(17,24,22,.42)' : 'rgba(255,255,255,.42)';
        g.fillRect(0, 0, x0, H); g.fillRect(x1, 0, W - x1, H);
    }
}
function bindTimelineHover() {
    const tr = $('#tlTrack'), tip = $('#tlTip');
    tr.addEventListener('mousemove', e => {
        if (!S.frames.length) return;
        const r = tr.getBoundingClientRect(), x = clamp(e.clientX - r.left, 0, r.width - 1);
        const j = clamp(Math.floor(x / r.width * S.frames.length), 0, S.frames.length - 1);
        const f = S.frames[j], s = frameStat(f);
        const lab = S.mode === 'year' ? `Năm ${f}` : ymLabel(f);
        const src = S.mode === 'year' ? `${s.obs}/${s.n} tháng ảnh thật` : srcText(S.idx, f);
        tip.innerHTML = `${lab}: <b>${fmtViU(S.idx, s.v)}</b> <em>(${src})</em>`;
        tip.hidden = false;
        tip.style.left = clamp((j + 0.5) / S.frames.length * r.width, 60, r.width - 60) + 'px';
        const hl = $('#tlHl'), bw = r.width / S.frames.length;
        hl.hidden = false; hl.style.left = (j * bw - 1.5) + 'px'; hl.style.width = Math.max(4, bw + 3) + 'px';
    });
    tr.addEventListener('mouseleave', () => { tip.hidden = true; $('#tlHl').hidden = true; });
}
function renderTimelineNow() {
    const c = CUR.c;
    const now = $('#tlNow'), sub = $('#tlSub');
    const sc = srcCount();
    if (c.type === 'period') { now.textContent = `${S.from.slice(0, 4)}–${S.to.slice(0, 4)}`; sub.textContent = `${CUR.M[S.idx].length} tháng${sc.fill ? `, ${sc.obs} có ảnh thật` : ''}`; }
    else if (c.type === 'year') { now.textContent = `Năm ${c.year}`; sub.textContent = `${sc.obs}/${CUR.M[S.idx].length} tháng ảnh thật`; }
    else { now.textContent = ymLabel(c.ym); sub.textContent = CUR.M[S.idx][0] ? srcText(S.idx, CUR.M[S.idx][0]) : 'không có ảnh'; }
    $('#tlRange').value = S.frameI;
    $('#tlTrack').classList.toggle('period', c.type === 'period');
    drawTlBars();
}
function setModeButtons() { $$('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === S.mode)); }
function setMode(mode) {
    S.mode = mode;
    setModeButtons();
    buildFrames(true);
    refresh({ titleAnim: true });
}
function gotoFrame(i, dur) {
    if (!S.frames.length) return;
    if (S.mode === 'period') { S.mode = 'month'; setModeButtons(); buildFrames(false); }
    S.frameI = (i + S.frames.length) % S.frames.length;
    refresh({ dur: dur ?? 500, titleAnim: true });
}
// nhảy tới đúng một tháng (từ lịch nhiệt)
function gotoMonth(ym) {
    if (ym < S.from || ym > S.to) { S.from = ym < S.from ? ym : S.from; S.to = ym > S.to ? ym : S.to; $('#fromSel').value = S.from; $('#toSel').value = S.to; }
    if (S.mode !== 'month') { S.mode = 'month'; setModeButtons(); }
    buildFrames(false);
    const j = S.frames.indexOf(ym);
    if (j < 0) { toast(`Tháng ${ymLabel(ym)} không có trong chuỗi đang xem (đang bật "Chỉ ảnh thật"?)`, 'info'); return; }
    stop(); S.frameI = j; refresh({ dur: 500, titleAnim: true });
}
let playTok = 0;
async function play() {
    if (S.playing) return stop();
    if (S.mode === 'period') { S.mode = 'month'; setModeButtons(); buildFrames(false); S.frameI = 0; refresh({ titleAnim: true }); }
    if (S.frames.length < 2) { toast('Khoảng thời gian chỉ có 1 khung – hãy chọn khoảng rộng hơn.', 'info'); return; }
    S.playing = true; const tok = ++playTok;
    $('#tlPlay').classList.add('playing'); $('#tlPlay i').className = 'fa-solid fa-pause';
    Backend.log(`Chạy theo thời gian ${S.idx} (${S.mode === 'year' ? 'từng năm' : 'từng tháng'})`);
    while (S.playing && tok === playTok) {
        ringTick();
        await sleep(S.speed);
        if (!S.playing || tok !== playTok) break;
        if (S.frameI >= S.frames.length - 1 && !S.loop) { stop(); break; }
        S.frameI = (S.frameI + 1) % S.frames.length;
        refresh({ dur: Math.min(700, S.speed * 0.6), titleAnim: true });
    }
}
function stop() {
    S.playing = false; playTok++;
    $('#tlPlay').classList.remove('playing'); $('#tlPlay i').className = 'fa-solid fa-play';
    const c = $('#tlPlay .ring circle'); if (c) c.style.animation = 'none';
}
function ringTick() {
    const c = $('#tlPlay .ring circle'); if (!c) return;
    c.style.animation = 'none'; void c.getBoundingClientRect();
    c.style.animation = `ringFill ${S.speed}ms linear forwards`;
}

// ---------- Điều khiển ----------
function moveInk(group, inkSel) {
    const on = $(`${group} button.on`), ink = $(inkSel);
    if (!on || !ink) return;
    ink.style.left = on.offsetLeft + 'px';
    ink.style.width = on.offsetWidth + 'px';
}
function setIndex(k) {
    if (k === S.idx) return;
    S.idx = k; S.sortBy = k; S.sortDir = CFG[k].order;
    document.body.dataset.idx = k;
    $$('#idxSeg button').forEach(b => b.classList.toggle('on', b.dataset.idx === k));
    moveInk('#idxSeg', '#idxSeg .band-ink');
    if (map.getLayer('ward-sel-glow')) map.setPaintProperty('ward-sel-glow', 'line-color', CFG[k].color);
    renderDataNote();
    buildFrames(true);
    wardKey = null;
    refresh({ dur: 800, titleAnim: true });
    if (S.point) runPointQuery(S.point.ll, true);
}
function setLayer(l) {
    if (l === 'pixel' && !DATA.overlay) { toast('Dữ liệu chưa có ảnh ô 120 m.', 'err'); return; }
    if (S.view === '3D' && l === 'pixel') return;
    S.layer = l;
    $$('#layerSeg button').forEach(b => b.classList.toggle('on', b.dataset.layer === l));
    applyLayerPaint();
    refresh({ titleAnim: true });
}
function fillMonthSelects() {
    const opts = ALL_MONTHS.map(m => `<option value="${m}">${ymLabel(m)}</option>`).join('');
    $('#fromSel').innerHTML = opts; $('#toSel').innerHTML = opts;
    $('#fromSel').value = S.from; $('#toSel').value = S.to;
}
function onRangeChange() {
    let a = $('#fromSel').value, b = $('#toSel').value;
    if (a > b) { [a, b] = [b, a]; $('#fromSel').value = a; $('#toSel').value = b; }
    S.from = a; S.to = b;
    stop(); buildFrames(true); wardKey = null; refresh({ titleAnim: true });
    if (S.point) runPointQuery(S.point.ll, true);
}
function setObsOnly(on) {
    S.obsOnly = on;
    stop(); buildFrames(true); wardKey = null; refresh({ titleAnim: true });
    if (S.point) runPointQuery(S.point.ll, true);
    toast(on ? 'Chỉ tính các tháng có ảnh vệ tinh thật' : 'Tính đủ chuỗi tháng (gồm tháng nội suy)', 'info', 2200);
}

// ---------- Chọn phường ----------
function selectWard(i, fly = true, opt = {}) {
    if (!CUR || !map.getLayer('ward-sel')) return;
    if (S.selected != null) map.setFeatureState({ source: 'wards', id: S.selected }, { sel: false });
    if (i != null) map.setFeatureState({ source: 'wards', id: i }, { sel: true });
    S.selected = i;
    const f = ['==', ['get', 'idx'], i == null ? -1 : i];
    map.setFilter('ward-sel', f); map.setFilter('ward-sel-glow', f);
    if (S.view === '3D') {
        updateWardStyle(450);
        D3.animateLift(i == null ? -1 : i);
        D3.update();
        if (i != null && fly) D3.flyTo(i, opt.dur || 1200);
    } else if (i != null && fly) flyToWard2D(i);
    if (!opt.keepPin) { if (i == null) closePin(); else if (S.pin && S.pin.i !== i) { S.pin = { i, ll: META[i].lp }; renderPin(true); } }
    $$('#rankList .rank-row').forEach(r => r.classList.toggle('sel', +r.dataset.i === i));
    $(`#rankList .rank-row[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    renderRight();
    syncHash();
}
// chọn từ danh sách / tìm kiếm: bay tới + mở thẻ thông tin ở giữa phường
function focusWard(i) {
    selectWard(i, true, { keepPin: true });
    S.pin = { i, ll: META[i].lp || META[i].c };
    renderPin(true);
}

let tourTok = 0;
async function tour() {
    if (S.touring) { S.touring = false; tourTok++; $('#btnTour').classList.remove('on'); return; }
    S.touring = true; $('#btnTour').classList.add('on');
    const tok = ++tourTok;
    const k = S.idx, V = CUR.V[k];
    const ids = [...Array(N).keys()].filter(i => isFinite(V[i])).sort((a, b) => CFG[k].order === 'desc' ? V[b] - V[a] : V[a] - V[b]).slice(0, 5);
    toast(`Trình diễn: 5 phường, xã ${CFG[k].worst} – bấm lại nút để dừng`, 'info');
    for (const i of ids) {
        if (tok !== tourTok) return;
        selectWard(i, false, { keepPin: true });
        S.pin = { i, ll: META[i].lp }; renderPin(true);
        if (S.view === '3D') { D3.flyTo(i, 2600); map.easeTo({ bearing: map.getBearing() + 30, duration: 2600 }); }
        else { const b = META[i].bbox; map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 150, maxZoom: 12.5, duration: 2600, curve: 1.5 }); }
        await sleep(3800);
    }
    if (tok !== tourTok) return;
    S.touring = false; $('#btnTour').classList.remove('on');
    if (ids.length) flyHome();
}

// ---------- So sánh phường ----------
function toggleCompare(i) {
    const j = S.compare.indexOf(i);
    if (j >= 0) S.compare.splice(j, 1);
    else {
        if (S.compare.length >= 4) { toast('So sánh tối đa 4 phường, xã – bỏ bớt một nơi trong thẻ So sánh.', 'info'); return; }
        S.compare.push(i);
        toast(`Đã thêm <b>${esc(META[i].name)}</b> vào so sánh (${S.compare.length}/4)`, 'ok', 2200);
    }
    $('#cmpCount').textContent = S.compare.length; $('#cmpCount').hidden = !S.compare.length;
    cmpKey = null;
    renderPin(false);
    if (S.tab === 'cmp' || S.tab === 'ward') renderRight();
}

// =====================================================================
// CỘT PHẢI
// =====================================================================
Chart.defaults.font.family = "'Source Sans 3', system-ui, sans-serif";
Chart.defaults.font.size = 11.5;
function chartTheme() {
    Chart.defaults.color = THEME.dark ? '#8f9c98' : '#697572';
    Chart.defaults.borderColor = THEME.dark ? '#29332f' : '#dbe1df';
}
chartTheme();
const gridC = () => THEME.dark ? '#212b28' : '#edf0ef';
let wardChart = null, histChart = null, scatChart = null, pointChart = null, cmpChart = null;

const TAB_IDS = { ward: 'tabWard', rank: 'tabRank', stats: 'tabStats', cmp: 'tabCmp', point: 'tabPoint', export: 'tabExport' };
const TAB_ORDER = Object.keys(TAB_IDS);
function moveTabInk() {
    const on = $('#rTabs button.on'), ink = $('#rTabs .tab-ink');
    if (!on || !ink || !on.offsetWidth) return;
    ink.style.left = on.offsetLeft + 'px'; ink.style.width = on.offsetWidth + 'px';
}
function setTab(t) {
    const prev = S.tab;
    S.tab = t;
    $$('#rTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    moveTabInk();
    for (const [k, id] of Object.entries(TAB_IDS)) $('#' + id).hidden = k !== t;
    if (prev !== t) {
        const body = $('#' + TAB_IDS[t]);
        body.classList.remove('from-l', 'from-r'); void body.offsetWidth;
        body.classList.add(TAB_ORDER.indexOf(t) > TAB_ORDER.indexOf(prev) ? 'from-r' : 'from-l');
        if (t === 'rank') { rankStagger = true; renderRank(); }
    }
    renderRight();
}
function renderRight() {
    if (!CUR) return;
    if (S.tab === 'ward') renderWardTab();
    else if (S.tab === 'stats') renderStatsTab();
    else if (S.tab === 'cmp') renderCmpTab();
    else if (S.tab === 'export') renderExportTab();
    else if (S.tab === 'point') renderPointTab();
}
function animateIn(el) { el.classList.remove('anim'); void el.offsetWidth; el.classList.add('anim'); }

function cityTrend(k) {
    const ms = availMonths(k).filter(m => m >= S.from && m <= S.to);
    return trendPerYear(ms, ms.map(m => DATA.series[k][m]?.city?.mean ?? null));
}
function kpiCard(k, i) {
    const v = i == null ? statsOf(k).mean : CUR.V[k][i];
    const r = CUR.rank[k], cls = classOf(k, v), u = CFG[k].unit ? ' ' + CFG[k].unit : '';
    let sub, tip = `Tô bản đồ theo ${CFG[k].name.toLowerCase()}`;
    if (i == null) {
        const tr = cityTrend(k);
        sub = isFinite(tr) ? `<b class="${deltaClass(k, tr)}">${tr > 0 ? '↗' : tr < 0 ? '↘' : '→'} ${signed(k, tr, k === 'LST' ? 2 : 4)}${u}</b> mỗi năm` : `${r.n} phường, xã`;
        tip += '. Xu hướng: hồi quy trên chuỗi trung bình toàn thành đã bỏ dao động mùa.';
    } else sub = `hạng ${r.r[i] || '–'}/${r.n}${cls ? ', ' + cls.toLowerCase() : ''}`;
    return `<button class="kpi ${k === S.idx ? 'on' : ''}" data-k="${k}" title="${tip}">
        <div class="k"><i class="sw"></i>${CFG[k].name}</div>
        <div class="v"><span data-roll="kpi|${k}" data-to="${isFinite(v) ? v : ''}" data-dec="${CFG[k].dec}">${fmtVi(k, v)}</span>${CFG[k].unit ? `<small> ${CFG[k].unit}</small>` : ''}</div>
        <div class="s">${sub}</div></button>`;
}
// 5 nơi đáng chú ý nhất theo chỉ số đang xem (cập nhật tại chỗ khi chạy theo thời gian)
function renderTop5() {
    const el = $('#wardTop'); if (!el) return;
    const k = S.idx, V = CUR.V[k], c = CFG[k];
    const ids = [...Array(N).keys()].filter(i => isFinite(V[i])).sort((a, b) => c.order === 'desc' ? V[b] - V[a] : V[a] - V[b]).slice(0, 5);
    const pct = v => clamp((v - c.min) / (c.max - c.min), 0.04, 1) * 100;
    const sig = k + '|' + ids.join(',');
    el.classList.toggle('quiet', S.playing);
    if (el.dataset.sig !== sig) {
        el.dataset.sig = sig;
        el.innerHTML = ids.map((i, j) => { const col = colorAt(k, V[i]); return `<li data-i="${i}" style="animation-delay:${j * 45}ms">
            <span class="n">${j + 1}</span>
            <span class="nm"><b>${esc(META[i].name)}</b><span class="bar"><i style="width:${pct(V[i])}%;background:${col ? rgbStr(col) : 'var(--line-2)'};animation-delay:${120 + j * 45}ms"></i></span></span>
            <span class="v">${fmtVi(k, V[i])}${c.unit ? `<small> ${c.unit}</small>` : ''}</span></li>`; }).join('');
    } else ids.forEach((i, j) => {
        const li = el.children[j]; if (!li) return;
        li.querySelector('.v').firstChild.nodeValue = fmtVi(k, V[i]);
        const bar = li.querySelector('.bar i'), col = colorAt(k, V[i]);
        bar.style.width = pct(V[i]) + '%'; if (col) bar.style.background = rgbStr(col);
    });
    el.onclick = e => { const li = e.target.closest('li'); if (li) focusWard(+li.dataset.i); };
}
function drawIn(box) { if (!box) return; box.classList.remove('draw'); void box.offsetWidth; box.classList.add('draw'); }

// style điểm/đoạn của biểu đồ: tháng nội suy vẽ điểm rỗng + nét đứt
function srcStyle(k, ms, col) {
    return {
        pointBackgroundColor: ms.map(m => isFilled(k, m) ? (THEME.dark ? '#111c2d' : '#fff') : col),
        pointBorderColor: col,
        segment: { borderDash: c => (isFilled(k, ms[c.p0DataIndex]) || isFilled(k, ms[c.p1DataIndex])) ? [4, 3] : undefined }
    };
}

function renderWardTab() {
    const el = $('#tabWard'), i = S.selected, key = `${i}|${S.idx}|${S.obsOnly}|${S.from}|${S.to}|${THEME.get()}|${S.compare.includes(i)}`;
    if (key !== wardKey || !$('#wardChart')) {
        wardKey = key;
        if (i == null) {
            el.innerHTML = `<div class="ward-h"><div style="flex:1;min-width:0"><h3>Toàn TP. Hồ Chí Minh</h3><p id="wardCtx"></p></div></div>
                <div class="kpis" id="wardKpis"></div><div id="wardMatch"></div>
                <div class="sub-h">5 nơi ${CFG[S.idx].worst} <span>bấm để mở</span></div>
                <ul class="top5" id="wardTop"></ul>
                <div class="sub-h">Diễn biến toàn thành <span>trung bình và dải 5–95 %</span></div>
                <div class="chart-box"><canvas id="wardChart"></canvas></div>
                <div class="sub-h">Lịch theo tháng <span>bấm một ô để xem tháng đó</span></div>
                <div class="calendar" id="wardCal"></div>
                <p class="hint-line">Bấm một phường, xã trên bản đồ để mở thẻ thông tin, bấm lại đúng chỗ đó để đóng. Thẻ <b>Xếp hạng</b> liệt kê đủ 168 nơi.</p>`;
        } else {
            const m = META[i], inCmp = S.compare.includes(i);
            el.innerHTML = `<div class="ward-h"><div style="flex:1;min-width:0"><h3>${esc(m.name)}</h3><p>Mã ${esc(m.ma_xa)}, <span id="wardCtx"></span></p></div>
                <button class="icon-btn ghost" id="btnUnsel" title="Bỏ chọn, xem toàn thành (Esc)"><i class="fa-solid fa-xmark"></i></button></div>
                <div class="kpis" id="wardKpis"></div><div id="wardMatch"></div>
                <div class="facts" id="wardFacts"></div>
                <div class="ward-acts">
                    <button class="btn" id="btnCmpAdd"><i class="fa-solid ${inCmp ? 'fa-check' : 'fa-plus'}"></i>${inCmp ? 'Đang so sánh' : 'Thêm vào so sánh'}</button>
                    <button class="btn" id="btnFlyW"><i class="fa-solid fa-location-arrow"></i>Phóng tới</button>
                </div>
                <button class="btn plant-w" id="btnPlantW"><i class="fa-solid fa-seedling"></i>Tính lợi ích trồng cây xanh ở phường này</button>
                <div class="sub-h">Diễn biến theo tháng <span>nét đứt: trung bình toàn thành</span></div>
                <div class="chart-box"><canvas id="wardChart"></canvas></div>
                <div class="sub-h">Lịch theo tháng <span>bấm một ô để xem tháng đó</span></div>
                <div class="calendar" id="wardCal"></div>
                <table class="info-t">
                    <tr><td>Diện tích</td><td>${m.dtich_km2 != null ? m.dtich_km2.toLocaleString('vi-VN') : '–'} km²</td></tr>
                    <tr><td>Dân số</td><td>${fmtInt(m.dan_so)} người</td></tr>
                    <tr><td>Mật độ</td><td>${fmtInt(m.matdo_km2)} người/km²</td></tr>
                    <tr><td>Trụ sở UBND</td><td>${esc(m.tru_so || '–')}</td></tr>
                    <tr><td>Sáp nhập từ</td><td>${esc(m.sap_nhap || '–')}</td></tr>
                </table>`;
            $('#btnUnsel').onclick = () => selectWard(null);
            $('#btnCmpAdd').onclick = () => toggleCompare(i);
            $('#btnFlyW').onclick = () => S.view === '3D' ? D3.flyTo(i) : flyToWard2D(i);
            $('#btnPlantW').onclick = () => openPlant('calc', { ward: i });
        }
        animateIn(el);
        buildWardChart(i);
    }
    $('#wardCtx').textContent = i == null ? plainCtx() : plainCtx().replace(/^./, c => c.toLowerCase());
    $('#wardKpis').innerHTML = IDX.map(k => kpiCard(k, i)).join('');
    rollIn($('#wardKpis'));
    $$('#wardKpis .kpi').forEach(k => k.onclick = () => setIndex(k.dataset.k));
    renderTop5();
    $('#wardMatch').innerHTML = i != null && CUR.match[i] === 1
        ? '<div class="result-chip" style="margin:0 0 10px">Phường, xã này thỏa điều kiện lọc đang bật.</div>' : '';
    if (i != null) {
        const k = S.idx, d = CUR.V[k][i] - wardAvg(k), tr = wardTrend(k, i), u = CFG[k].unit ? ' ' + CFG[k].unit : '';
        $('#wardFacts').innerHTML = `<div class="fact"><small>So với TB các phường</small><b class="${deltaClass(k, d)}">${signed(k, d)}${u}</b></div>
            <div class="fact" title="Hồi quy tuyến tính trên chuỗi đã bỏ dao động mùa, trong khoảng thời gian đang chọn"><small>Xu hướng mỗi năm</small><b class="${deltaClass(k, tr)}">${signed(k, tr, k === 'LST' ? 2 : 3)}${u}</b></div>`;
    }
    drawCalendar($('#wardCal'), i);
    if (wardChart) {
        const inCtx = new Set(CUR.M[S.idx]), ms = wardChart.$months, period = CUR.c.type === 'period';
        wardChart.data.datasets[0].pointRadius = ms.map(m => !period && inCtx.has(m) ? 4 : 0);
        wardChart.update();
    }
}

function buildWardChart(i) {
    const k = S.idx, ms = availMonths(k).filter(m => m >= S.from && m <= S.to);
    const city = ms.map(m => DATA.series[k][m].city?.mean ?? null);
    const col = CFG[k].color, neutral = THEME.dark ? '#8f9c98' : '#697572';
    const ds = [];
    if (i != null) ds.push({ label: META[i].ten_xa, data: ms.map(m => DATA.series[k][m].mean[i]), borderColor: col, backgroundColor: col + '22', fill: true, tension: .3, borderWidth: 2, spanGaps: true, pointRadius: 0, ...srcStyle(k, ms, col) });
    ds.push({ label: 'TB toàn thành', data: city, borderColor: i != null ? neutral : col, borderDash: i != null ? [4, 3] : [], borderWidth: i != null ? 1.5 : 2, tension: .3, pointRadius: 0, fill: false, spanGaps: true, ...(i == null ? srcStyle(k, ms, col) : {}) });
    if (i == null) {
        ds.push({ label: 'P95', data: ms.map(m => DATA.series[k][m].city?.p95 ?? null), borderWidth: 0, pointRadius: 0, backgroundColor: col + '1f', fill: '+1', tension: .3 });
        ds.push({ label: 'P05', data: ms.map(m => DATA.series[k][m].city?.p05 ?? null), borderWidth: 0, pointRadius: 0, fill: false, tension: .3 });
    }
    if (wardChart) wardChart.destroy();
    drawIn($('#wardChart').parentElement);
    wardChart = new Chart($('#wardChart'), {
        type: 'line', data: { labels: ms.map(m => ymLabel(m).replace('/20', '/')), datasets: ds },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
            onClick: (e, els) => { if (els[0]) gotoMonth(ms[els[0].index]); },
            plugins: {
                legend: { display: true, labels: { boxWidth: 10, filter: it => !['P95', 'P05'].includes(it.text) } },
                tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtViU(k, c.parsed.y)}`, afterTitle: it => isFilled(k, ms[it[0].dataIndex]) ? '(tháng nội suy)' : '(ảnh thật)' } }
            },
            scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: gridC() }, title: { display: true, text: CFG[k].name + (CFG[k].unit ? ` (${CFG[k].unit})` : '') } } }
        }
    });
    wardChart.$months = ms;
}

// ---------- Lịch theo tháng: hàng = năm, cột = tháng; ô nội suy có vạch chéo; đổi nội dung thì hiện dần như sóng ----------
function drawCalendar(box, i) {
    if (!box) return;
    const k = S.idx, all = DATA.indices[k].months || [];
    if (!all.length) { box.innerHTML = ''; return; }
    const years = [...new Set(all.map(m => m.slice(0, 4)))];
    if (!box.querySelector('canvas')) {
        box.innerHTML = `<canvas></canvas><div class="cal-tip" hidden></div>
            <div class="cal-legend"><span><i style="background:${gradientCss(k)}"></i>${CFG[k].lowTxt} đến ${CFG[k].highTxt.toLowerCase()}</span><span><i style="background:repeating-linear-gradient(135deg,#8f9c98 0 2px,transparent 2px 4px)"></i>Tháng nội suy</span></div>`;
    } else box.querySelector('.cal-legend span i').style.background = gradientCss(k);
    const cv = box.querySelector('canvas'), tip = box.querySelector('.cal-tip');
    const dpr = window.devicePixelRatio || 1, W = box.clientWidth || 320, LW = 34, TH = 14, cw = (W - LW) / 12, ch = Math.min(16, cw * 0.62), H = TH + years.length * (ch + 2);
    cv.style.height = H + 'px';
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    const g = cv.getContext('2d');
    const val = m => { const s = DATA.series[k][m]; return s ? (i == null ? s.city?.mean : s.mean[i]) : null; };
    const curM = CUR.c.type === 'month' ? CUR.M[k][0] : null;
    const muted = THEME.dark ? '#8f9c98' : '#697572';
    // danh sách ô (vị trí, màu) tính một lần, vẽ lại nhiều lần khi chạy hiệu ứng
    const cells = [];
    years.forEach((y, r) => {
        const yy = TH + r * (ch + 2);
        for (let mo = 0; mo < 12; mo++) {
            const m = `${y}-${String(mo + 1).padStart(2, '0')}`, x = LW + cw * mo;
            const v = all.includes(m) ? val(m) : null;
            const inR = m >= S.from && m <= S.to && !(S.obsOnly && isFilled(k, m));
            cells.push({ m, v, r, mo, x: x + 1, y: yy, w: cw - 2, h: ch, inR, col: v == null ? null : rgbStr(colorAt(k, v)), fill: v != null && isFilled(k, m) });
        }
    });
    const paint = t => {
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.clearRect(0, 0, W, H);
        g.font = "600 11px 'Source Sans 3', sans-serif";
        g.fillStyle = muted; g.textAlign = 'center';
        for (let mo = 0; mo < 12; mo++) g.fillText(`T${mo + 1}`, LW + cw * mo + cw / 2, 10);
        g.textAlign = 'right';
        years.forEach((y, r) => g.fillText(y, LW - 6, TH + r * (ch + 2) + ch - 3));
        for (const c of cells) {
            // mỗi ô hiện sau một độ trễ theo đường chéo (năm + tháng) -> sóng lan từ góc trên trái
            const a = t == null ? 1 : clamp((t - (c.r * 1.4 + c.mo) * 20) / 240, 0, 1);
            if (a <= 0) continue;
            const e = easeOutCubic(a), shrink = (1 - e) * 3;
            if (c.v == null) { g.globalAlpha = e; g.fillStyle = THEME.dark ? '#1c2523' : '#eef1f0'; g.fillRect(c.x + shrink, c.y + shrink, c.w - 2 * shrink, c.h - 2 * shrink); continue; }
            g.globalAlpha = (c.inR ? 1 : 0.28) * e;
            g.fillStyle = c.col; g.fillRect(c.x + shrink, c.y + shrink, c.w - 2 * shrink, c.h - 2 * shrink);
            if (c.fill) {
                g.save(); g.beginPath(); g.rect(c.x, c.y, c.w, c.h); g.clip();
                g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.2;
                for (let d = -c.h; d < c.w + 2; d += 4) { g.beginPath(); g.moveTo(c.x + d, c.y + c.h); g.lineTo(c.x + d + c.h, c.y); g.stroke(); }
                g.restore();
            }
            g.globalAlpha = 1;
            if (c.m === curM && a >= 1) { g.strokeStyle = THEME.dark ? '#fff' : '#1d2725'; g.lineWidth = 2; g.strokeRect(c.x, c.y, c.w, c.h); }
        }
        g.globalAlpha = 1;
    };
    const ck = `${k}|${i}|${S.from}|${S.to}|${S.obsOnly}|${THEME.get()}|${W}`;
    cancelAnimationFrame(box._raf);
    if (box.dataset.ck !== ck && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
        box.dataset.ck = ck;
        const t0 = performance.now(), end = (years.length * 1.4 + 12) * 20 + 260;
        const step = now => { const t = now - t0; paint(t); if (t < end) box._raf = requestAnimationFrame(step); };
        box._raf = requestAnimationFrame(step);
    } else { box.dataset.ck = ck; paint(null); }
    const hit = e => { const r = cv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; return cells.find(c => c.v != null && px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h); };
    cv.onmousemove = e => {
        const c = hit(e);
        if (!c) { tip.hidden = true; return; }
        tip.innerHTML = `${ymLabel(c.m)}: <b>${fmtViU(k, c.v)}</b> (${srcText(k, c.m)})`;
        tip.hidden = false; tip.style.left = (c.x + c.w / 2) + 'px'; tip.style.top = c.y + 'px';
    };
    cv.onmouseleave = () => tip.hidden = true;
    cv.onclick = e => { const c = hit(e); if (c) gotoMonth(c.m); };
}

function statsOf(k) {
    const V = CUR.V[k], vals = [];
    let mn = Infinity, mx = -Infinity, imn = -1, imx = -1;
    for (let i = 0; i < N; i++) { const v = V[i]; if (!isFinite(v)) continue; vals.push(v); if (v < mn) { mn = v; imn = i; } if (v > mx) { mx = v; imx = i; } }
    const mean = vals.reduce((a, b) => a + b, 0) / (vals.length || 1);
    const sd = Math.sqrt(vals.reduce((a, b) => a + (b - mean) ** 2, 0) / (vals.length || 1));
    return { n: vals.length, mn, mx, imn, imx, mean: vals.length ? mean : NaN, sd, city: cityMean(k, CUR.M[k]) };
}

function renderStatsTab() {
    const el = $('#tabStats'), k = S.idx, key = k + THEME.get();
    if (key !== statsKey || !$('#histChart')) {
        statsKey = key;
        el.innerHTML = `<div class="ward-h"><div style="flex:1;min-width:0"><h3>${CFG[k].short} các phường, xã</h3><p id="stCtx"></p></div></div>
            <div class="stat-grid">
                <div class="stat"><div class="k">Thấp nhất</div><div class="v" id="stMin">–</div><div class="n" id="stMinN"></div></div>
                <div class="stat"><div class="k">Cao nhất</div><div class="v" id="stMax">–</div><div class="n" id="stMaxN"></div></div>
                <div class="stat"><div class="k">Trung bình các phường</div><div class="v" id="stMean">–</div><div class="n" id="stCity"></div></div>
                <div class="stat"><div class="k">Độ lệch chuẩn</div><div class="v" id="stSd">–</div><div class="n" id="stN"></div></div>
            </div>
            <div id="stMatch"></div>
            <div class="sub-h">Phân nhóm ${CFG[k].name.toLowerCase()} <span>tỉ lệ số phường, xã</span></div>
            <div class="cls-bar" id="clsBar"></div><div class="cls-leg" id="clsLeg"></div>
            <div class="sub-h">Phân bố ${CFG[k].name.toLowerCase()} <span>số phường, xã mỗi khoảng</span></div>
            <div class="chart-box" style="height:160px"><canvas id="histChart"></canvas></div>
            <div class="sub-h">Cây xanh và nhiệt độ <span id="corrR"></span></div>
            <div class="chart-box" style="height:230px"><canvas id="scatChart"></canvas></div>
            <p class="note">Mỗi chấm là một phường, xã, màu chấm theo mức khô hạn. Bấm vào chấm để mở phường đó.</p>`;
        animateIn(el);
        if (histChart) histChart.destroy();
        histChart = new Chart($('#histChart'), {
            type: 'bar',
            data: { labels: [], datasets: [{ label: 'Số phường, xã', data: [], borderRadius: 1 }, { label: 'Thỏa bộ lọc', data: [], backgroundColor: THEME.dark ? 'rgba(90,180,189,.85)' : 'rgba(13,110,120,.8)', borderRadius: 1 }] },
            options: { responsive: true, maintainAspectRatio: false, animation: { duration: 600 }, plugins: { legend: { labels: { boxWidth: 10 } } }, scales: { x: { grid: { display: false } }, y: { grid: { color: gridC() }, ticks: { precision: 0 } } } }
        });
        if (scatChart) scatChart.destroy();
        scatChart = new Chart($('#scatChart'), {
            type: 'scatter',
            data: { datasets: [{ label: 'Phường, xã', data: [] }, { label: 'Đường xu thế', type: 'line', data: [], borderColor: THEME.dark ? '#e5ebe9' : '#1d2725', borderDash: [5, 4], borderWidth: 1.4, pointRadius: 0 }] },
            options: {
                responsive: true, maintainAspectRatio: false, animation: { duration: 600 },
                onClick: (e, els) => { const e0 = els.find(x => x.datasetIndex === 0); if (e0) focusWard(scatChart.data.datasets[0].data[e0.index].i); },
                plugins: { legend: { labels: { boxWidth: 10 } }, tooltip: { filter: c => c.datasetIndex === 0, callbacks: { label: c => `${META[c.raw.i].name}: NDVI ${fmtVi('NDVI', c.raw.x)}, nhiệt độ ${fmtViU('LST', c.raw.y)}` } } },
                scales: { x: { title: { display: true, text: 'Phủ xanh (NDVI)' }, grid: { color: gridC() } }, y: { title: { display: true, text: 'Nhiệt độ bề mặt (°C)' }, grid: { color: gridC() } } }
            }
        });
    }
    updateStats();
}

function renderClassBar(k, total) {
    const bar = $('#clsBar'), leg = $('#clsLeg'); if (!bar) return;
    const cls = CFG[k].classes, cnt = cls.map(() => 0);
    for (let i = 0; i < N; i++) { const v = CUR.V[k][i]; if (!isFinite(v)) continue; const j = cls.findIndex(([lim]) => v < lim); cnt[j < 0 ? cls.length - 1 : j]++; }
    const cols = cls.map(([lim], j) => {
        const lo = j ? cls[j - 1][0] : CFG[k].min, hi = isFinite(lim) ? lim : CFG[k].max;
        const c = colorAt(k, (Math.max(lo, CFG[k].min) + Math.min(hi, CFG[k].max)) / 2);
        return c ? rgbStr(c) : '#c8cfcc';
    });
    if (bar.children.length !== cls.length) {
        bar.innerHTML = cls.map((_, j) => `<i style="background:${cols[j]};flex-grow:0"></i>`).join('');
        void bar.offsetWidth;
    }
    [...bar.children].forEach((e, j) => { e.style.background = cols[j]; e.style.flexGrow = cnt[j]; e.title = `${cls[j][1]}: ${cnt[j]} phường, xã`; });
    leg.innerHTML = cls.map(([, name], j) => `<span><i style="background:${cols[j]}"></i>${name}<b>${total ? Math.round(cnt[j] / total * 100) : 0} %</b></span>`).join('');
}
function updateStats() {
    const k = S.idx, st = statsOf(k), d = CFG[k].dec;
    $('#stCtx').textContent = plainCtx();
    animateNumber($('#stMin'), st.mn, d); animateNumber($('#stMax'), st.mx, d);
    animateNumber($('#stMean'), st.mean, d); animateNumber($('#stSd'), st.sd, d);
    $('#stMinN').textContent = st.imn >= 0 ? META[st.imn].name : '';
    $('#stMaxN').textContent = st.imx >= 0 ? META[st.imx].name : '';
    $('#stCity').textContent = `trung bình mọi ô ảnh: ${fmtViU(k, st.city)}`;
    $('#stN').textContent = `${st.n} phường, xã có số liệu`;
    $('#stMatch').innerHTML = CUR.anyF ? `<div class="result-chip"><b>${CUR.nMatch}</b> phường, xã thỏa bộ lọc (${(CUR.nMatch / Math.max(st.n, 1) * 100).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} %)</div>` : '';
    renderClassBar(k, st.n);
    const c = CFG[k], bins = 12, lo = Math.min(c.min, st.mn), hi = Math.max(c.max, st.mx);
    const w = (hi - lo) / bins, cnt = new Array(bins).fill(0), cntM = new Array(bins).fill(0);
    for (let i = 0; i < N; i++) { const v = CUR.V[k][i]; if (!isFinite(v)) continue; const b = clamp(Math.floor((v - lo) / w), 0, bins - 1); cnt[b]++; if (CUR.match[i] === 1) cntM[b]++; }
    histChart.data.labels = cnt.map((_, b) => (lo + w * (b + .5)).toLocaleString('vi-VN', { maximumFractionDigits: d > 2 ? 2 : 1 }));
    histChart.data.datasets[0].data = cnt;
    histChart.data.datasets[0].backgroundColor = cnt.map((_, b) => rgbStr(colorAt(k, lo + w * (b + .5))));
    histChart.data.datasets[1].data = cntM;
    histChart.data.datasets[1].hidden = !CUR.anyF;
    histChart.options.plugins.legend.display = CUR.anyF;
    histChart.update();
    const pts = [];
    for (let i = 0; i < N; i++) { const x = CUR.V.NDVI[i], y = CUR.V.LST[i]; if (isFinite(x) && isFinite(y)) pts.push({ x, y, i }); }
    let r = NaN, a = 0, b = 0;
    if (pts.length > 2) {
        const mx = pts.reduce((s, p) => s + p.x, 0) / pts.length, my = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        let sxy = 0, sxx = 0, syy = 0;
        for (const p of pts) { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; }
        r = sxy / Math.sqrt(sxx * syy); b = sxy / sxx; a = my - b * mx;
    }
    $('#corrR').textContent = isFinite(r) ? `hệ số tương quan r = ${r.toLocaleString('vi-VN', { maximumFractionDigits: 3 })}` : '';
    $('#corrR').title = isFinite(r) ? `Nhiệt độ = ${a.toFixed(1)} ${b < 0 ? '−' : '+'} ${Math.abs(b).toFixed(1)} × NDVI` : '';
    const ds = scatChart.data.datasets[0];
    ds.data = pts;
    ds.pointRadius = pts.map(p => p.i === S.selected ? 7 : 3.5);
    ds.pointBackgroundColor = pts.map(p => { const c2 = colorAt('TVDI', CUR.V.TVDI[p.i]); return c2 ? rgbStr(c2) : '#c8cfcc'; });
    ds.pointBorderColor = pts.map(p => p.i === S.selected ? (THEME.dark ? '#fff' : '#1d2725') : 'rgba(29,39,37,.35)');
    ds.pointBorderWidth = pts.map(p => p.i === S.selected ? 2 : .6);
    if (pts.length) {
        const xs = pts.map(p => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs);
        scatChart.data.datasets[1].data = isFinite(r) ? [{ x: x0, y: a + b * x0 }, { x: x1, y: a + b * x1 }] : [];
    }
    scatChart.update();
}

// ---------- Thẻ So sánh ----------
function renderCmpTab() {
    const el = $('#tabCmp'), ids = S.compare, k = S.idx;
    if (!ids.length) {
        cmpKey = null;
        el.innerHTML = `<div class="empty" style="padding-top:40px">
            <b style="display:block;margin-bottom:6px">Chưa có phường, xã nào để so sánh</b>
            Bấm một phường trên bản đồ rồi chọn <b>So sánh</b> trên thẻ thông tin. So sánh được tối đa 4 nơi cùng lúc.
            ${S.selected != null ? `<br><br><button class="btn primary" id="cmpAddSel"><i class="fa-solid fa-plus"></i>Thêm ${esc(META[S.selected].name)}</button>` : ''}</div>`;
        $('#cmpAddSel') && ($('#cmpAddSel').onclick = () => toggleCompare(S.selected));
        return;
    }
    const key = `${ids.join(',')}|${k}|${S.from}|${S.to}|${S.obsOnly}|${THEME.get()}`;
    if (key !== cmpKey || !$('#cmpChart')) {
        cmpKey = key;
        el.innerHTML = `<div class="cmp-chips">${ids.map((i, j) => `<span class="cmp-chip"><i class="sw" style="background:${CMP_COLORS[j]}"></i>${esc(META[i].ten_xa)}<button data-rm="${i}" title="Bỏ khỏi so sánh"><i class="fa-solid fa-xmark"></i></button></span>`).join('')}</div>
            <div class="sub-h" style="margin-top:8px">Diễn biến ${CFG[k].name.toLowerCase()} <span>nét đứt: trung bình toàn thành</span></div>
            <div class="chart-box" style="height:220px"><canvas id="cmpChart"></canvas></div>
            <div class="sub-h">Số liệu <span id="cmpCtx"></span></div>
            <table class="cmp-t" id="cmpTable"></table>
            <div class="ward-acts" style="margin-top:12px"><button class="btn" id="cmpClear"><i class="fa-solid fa-xmark"></i>Bỏ hết</button><button class="btn" id="cmpCsv"><i class="fa-solid fa-file-excel"></i>Tải bảng Excel</button></div>`;
        $$('#tabCmp [data-rm]').forEach(b => b.onclick = () => toggleCompare(+b.dataset.rm));
        $('#cmpClear').onclick = () => { S.compare = []; $('#cmpCount').hidden = true; cmpKey = null; renderPin(false); renderCmpTab(); };
        $('#cmpCsv').onclick = () => exportCompareXlsx();
        const ms = availMonths(k).filter(m => m >= S.from && m <= S.to);
        const ds = ids.map((i, j) => ({ label: META[i].ten_xa, data: ms.map(m => DATA.series[k][m].mean[i]), borderColor: CMP_COLORS[j], backgroundColor: CMP_COLORS[j], borderWidth: 1.8, tension: .3, pointRadius: 0, spanGaps: true }));
        ds.push({ label: 'TB toàn thành', data: ms.map(m => DATA.series[k][m].city?.mean ?? null), borderColor: THEME.dark ? '#8f9c98' : '#9aa5a2', borderDash: [4, 3], borderWidth: 1.3, pointRadius: 0, tension: .3, spanGaps: true });
        if (cmpChart) cmpChart.destroy();
        drawIn($('#cmpChart').parentElement);
        cmpChart = new Chart($('#cmpChart'), {
            type: 'line', data: { labels: ms.map(m => ymLabel(m).replace('/20', '/')), datasets: ds },
            options: {
                responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
                plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtViU(k, c.parsed.y)}` } } },
                scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 7 } }, y: { grid: { color: gridC() } } }
            }
        });
    }
    $('#cmpCtx').textContent = plainCtx();
    const best = {};
    for (const kk of IDX) {
        const vs = ids.map(i => CUR.V[kk][i]).filter(isFinite);
        best[kk] = CFG[kk].order === 'desc' ? Math.max(...vs) : Math.min(...vs);
    }
    $('#cmpTable').innerHTML = `<tr><th>Phường, xã</th>${IDX.map(kk => `<th class="c-${kk}">${CFG[kk].name}</th>`).join('')}</tr>` +
        ids.map((i, j) => `<tr><td><i class="sw" style="background:${CMP_COLORS[j]}"></i>${esc(META[i].ten_xa)}</td>${IDX.map(kk => {
            const v = CUR.V[kk][i];
            return `<td><span class="c" style="background:${pillBg(kk, v, .55)};${v === best[kk] && ids.length > 1 ? 'box-shadow:inset 0 0 0 1.5px currentColor' : ''}" title="${v === best[kk] && ids.length > 1 ? `Đáng lưu ý nhất về ${CFG[kk].name.toLowerCase()}` : ''}">${fmtVi(kk, v)}</span></td>`;
        }).join('')}</tr>`).join('') +
        `<tr><td style="color:var(--muted);font-weight:400">Trung bình các phường</td>${IDX.map(kk => `<td style="color:var(--muted)">${fmtVi(kk, wardAvg(kk))}</td>`).join('')}</tr>`;
}
// ---------- TRA GIÁ TRỊ TẠI MỘT ĐIỂM (đọc trực tiếp ảnh COG qua máy chủ) ----------
let ptMarker = null, ptTok = 0;
function setPicking(on) {
    S.picking = on;
    $('#btnQuery').classList.toggle('on', on);
    $('#map').classList.toggle('picking', on);
    if (on) {
        closePin();
        // màn hình hẹp: bảng phân tích che bản đồ -> thu lại để chọn điểm
        if (window.innerWidth <= 1060) { $('#layout').classList.remove('show-right'); syncPanelBtn(); }
        toast('Bấm một điểm trên bản đồ để xem giá trị ô ảnh tại đó qua từng tháng', 'info', 3500);
    }
    if (S.tab === 'point' && !S.point) renderPointTab(true);
}
async function runPointQuery(ll, silent = false) {
    setPicking(false);
    if (!Backend.online) {
        toast('Tra giá trị tại điểm cần máy chủ: hãy mở web bằng <b>chay_webgis.bat</b>', 'info', 5000);
        return;
    }
    const lng = +(+ll.lng).toFixed(5), lat = +(+ll.lat).toFixed(5);
    if (!ptMarker) { const el = document.createElement('div'); el.className = 'pt-marker'; ptMarker = new maplibregl.Marker({ element: el }); }
    ptMarker.setLngLat([lng, lat]).addTo(map);
    const tok = ++ptTok;
    S.point = { ll: { lng, lat }, loading: true, idx: S.idx };
    if (!silent) { setTab('point'); openPanel(); } else renderPointTab();
    try {
        const q = `api/query/point?lon=${lng}&lat=${lat}&index=${S.idx}&from=${S.from}&to=${S.to}&observed_only=${S.obsOnly}`;
        const j = await Backend.req('GET', q);
        if (tok !== ptTok) return;
        S.point = { ...S.point, loading: false, res: j };
        if (!silent) Backend.log(`Tra giá trị tại điểm ${lat}, ${lng} (${S.idx})`);
    } catch (e) {
        if (tok !== ptTok) return;
        S.point = { ...S.point, loading: false, error: e.message };
    }
    renderPointTab(true);
}
function clearPoint() {
    S.point = null; ptTok++;
    ptMarker?.remove();
    if (S.tab === 'point') renderPointTab(true);
}
function renderPointTab(force) {
    const el = $('#tabPoint');
    if (S.tab !== 'point' && !force) return;
    const P = S.point;
    if (!P) {
        el.innerHTML = `<div class="empty" style="padding-top:36px"><b style="display:block;margin-bottom:6px">Tra giá trị tại một điểm</b>
            Chọn một vị trí bất kỳ trên bản đồ để xem giá trị ô ảnh 30 m tại đó qua từng tháng. Hệ thống tra cơ sở dữ liệu để biết ảnh nào phủ điểm,
            rồi chỉ đọc đúng một khối 256 × 256 ô trong mỗi ảnh.
            <br><br><button class="btn primary" id="ptPick" ${Backend.online ? '' : 'disabled'}><i class="fa-solid fa-location-crosshairs"></i>${S.picking ? 'Đang chờ bạn chọn điểm' : 'Chọn điểm trên bản đồ'}</button>
            ${Backend.online ? '' : '<br><br><span style="color:var(--warn)">Cần mở web qua máy chủ (chay_webgis.bat).</span>'}</div>`;
        $('#ptPick') && ($('#ptPick').onclick = () => setPicking(true));
        return;
    }
    const k = P.idx, head = `<div class="ward-h"><div style="flex:1;min-width:0"><h3>${fmtNum(P.ll.lat, 4)}° B, ${fmtNum(P.ll.lng, 4)}° Đ</h3>
        <p>${P.res?.ward ? `<a href="#" id="ptWard" style="color:var(--focus);font-weight:600">${esc(P.res.ward.name)}</a>` : (P.loading ? 'Đang tra cứu' : 'Ngoài ranh giới phường, xã')}, ${CFG[k].name.toLowerCase()}</p></div>
        <button class="icon-btn ghost" id="btnPtClear" title="Xoá điểm"><i class="fa-solid fa-xmark"></i></button></div>`;
    if (P.loading) { el.innerHTML = head + `<div class="empty"><i class="fa-solid fa-circle-notch fa-spin"></i>Đang đọc ảnh</div>`; bindPt(); return; }
    if (P.error) { el.innerHTML = head + `<div class="empty" style="color:var(--bad)">${esc(P.error)}</div>`; bindPt(); return; }
    const r = P.res, items = r.items || [];
    if (!items.length) { el.innerHTML = head + `<div class="empty">${esc(r.message || 'Không có ảnh nào phủ điểm này')}</div>`; bindPt(); return; }
    const st = r.stats || {}, io = r.io || {}, tm = r.timing || {};
    const kp = (lbl, v) => `<div class="kpi" style="cursor:default" data-k="${k}"><div class="k">${lbl}</div><div class="v">${fmtVi(k, v)}${CFG[k].unit ? `<small> ${CFG[k].unit}</small>` : ''}</div></div>`;
    el.innerHTML = head + `<div class="kpis">${kp('Trung bình', st.mean)}${kp('Thấp nhất', st.min)}${kp('Cao nhất', st.max)}</div>
        <div class="sub-h">Giá trị ô ảnh theo tháng <span>${st.n}/${items.length} tháng có số liệu</span></div>
        <div class="chart-box"><canvas id="pointChart"></canvas></div>
        <div class="perf">Trả lời trong <b>${fmtInt(tm.total_ms)} ms</b>: cơ sở dữ liệu lọc ${io.files} ảnh theo thời gian và vị trí mất <b>${fmtNum(tm.db_ms, 1)} ms</b>,
            đọc ${io.blocks_read} khối ${io.block} mất <b>${fmtInt(tm.cog_read_ms)} ms</b>.
            Chỉ giải nén ${fmtNum(io.pixels_decoded / 1e6, 1)} triệu ô ảnh thay vì ${fmtNum(io.pixels_full_read / 1e9, 2)} tỉ nếu đọc cả ảnh
            (ít hơn ${fmtInt(io.pixels_full_read / Math.max(io.pixels_decoded, 1))} lần).</div>`;
    bindPt();
    const ms = items.map(x => x.month), col = CFG[k].color;
    if (pointChart) pointChart.destroy();
    drawIn($('#pointChart').parentElement);
    pointChart = new Chart($('#pointChart'), {
        type: 'line',
        data: {
            labels: ms.map(m => ymLabel(m).replace('/20', '/')), datasets: [{
                label: `${CFG[k].name} tại điểm`, data: items.map(x => x.value), borderColor: col, backgroundColor: col + '22', fill: true, tension: .25, borderWidth: 2, spanGaps: true, pointRadius: 2.2,
                pointBackgroundColor: items.map(x => x.source === 'gap_filled' ? (THEME.dark ? '#171f1d' : '#fff') : col), pointBorderColor: col,
                segment: { borderDash: c => (items[c.p0DataIndex].source === 'gap_filled' || items[c.p1DataIndex].source === 'gap_filled') ? [4, 3] : undefined }
            }]
        },
        options: {
            responsive: true, maintainAspectRatio: false, animation: false, interaction: { mode: 'index', intersect: false },
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${CFG[k].name}: ${fmtViU(k, c.parsed.y)}`, afterTitle: it => items[it[0].dataIndex].source === 'gap_filled' ? '(tháng nội suy)' : '(ảnh thật)' } } },
            scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: gridC() }, title: { display: true, text: CFG[k].name + (CFG[k].unit ? ` (${CFG[k].unit})` : '') } } }
        }
    });
}
function bindPt() {
    $('#btnPtClear') && ($('#btnPtClear').onclick = clearPoint);
    $('#ptWard') && ($('#ptWard').onclick = e => { e.preventDefault(); focusWard(S.point.res.ward.ward_id); });
}
