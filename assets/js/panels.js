/* =====================================================================
   GIAO DIỆN: cột trái (thời gian, ngưỡng, xếp hạng, tìm kiếm), timeline,
              cột phải (phường/xã, thống kê, truy vấn điểm)
   ===================================================================== */
let wardKey = null, statsKey = null;

function refresh(opts = {}) {
    if (!DATA || !map.getSource('wards')) return;
    computeAll();
    updateWardStyle(opts.dur ?? 600, opts.wave);
    if (!opts.skipPixels) updatePixels();
    renderLegend();
    renderTitle(opts.titleAnim);
    renderResultChip();
    renderRank();
    renderTimelineNow();
    renderRight();
    if (comboOpen) renderCombo();
}

function renderTitle(anim) {
    if (!CUR) return;
    const c = CFG[S.idx];
    $('#mapTitleH').textContent = `${c.short} (${S.idx})`;
    const how = S.view === '3D' ? 'khối 3D theo phường/xã' : (S.layer === 'pixel' ? 'ảnh pixel ~120 m' : 'trung bình phường/xã');
    $('#mapTitleP').innerHTML = `${ctxLabel()} · ${how}`;
    const badge = $('#mapBadge');
    if (CUR.c.type === 'month' && CUR.M[S.idx].length) {
        const filled = isFilled(S.idx, CUR.M[S.idx][0]);
        badge.className = 'src-badge ' + (filled ? 'fill' : 'obs');
        badge.textContent = filled ? 'Nội suy' : 'Ảnh thật';
        badge.title = filled ? 'Tháng không có ảnh vệ tinh không mây – giá trị được nội suy từ các tháng lân cận' : 'Ảnh vệ tinh Landsat thật';
        badge.hidden = false;
    } else badge.hidden = true;
    if (anim) for (const el of [$('#mapTitleH'), $('#mapTitleP')]) { el.classList.remove('swap-anim'); void el.offsetWidth; el.classList.add('swap-anim'); }
}

function renderLegend() {
    const c = CFG[S.idx];
    const px = S.layer === 'pixel' && S.view === '2D';
    $('#legTitle').textContent = `${S.idx}${c.unit ? ' (' + c.unit + ')' : ''} · ${px ? 'giá trị pixel' : 'trung bình phường/xã'}`;
    $('#legBar').style.background = gradientCss(S.idx);
    $('#legTicks').innerHTML = niceTicks(c.min, c.max).map(v => `<span style="left:${(v - c.min) / (c.max - c.min) * 100}%">${+v.toFixed(2)}</span>`).join('');
    $('#legLow').textContent = '◀ ' + c.lowTxt;
    $('#legHigh').textContent = c.highTxt + ' ▶';
    let ex = '';
    if (CUR?.anyF) ex += `<span><i class="sw" style="background:#fff;border:2px solid #1e1b4b"></i>Thỏa ngưỡng</span><span><i class="sw" style="background:#e2e8f0"></i>Không thỏa</span>`;
    if (CUR && CUR.V[S.idx].some(v => !isFinite(v))) ex += `<span><i class="sw" style="background:#cbd5e1"></i>Không có dữ liệu</span>`;
    $('#legExtra').innerHTML = ex;
}

function renderDataNote() {
    if (!DATA) return;
    const ms = DATA.indices[S.idx].months || [];
    const fill = ms.filter(m => isFilled(S.idx, m)).length;
    $('#dataNote').innerHTML = fill
        ? `<i class="sw" style="background:#6366f1"></i>${ms.length - fill} thật <i class="sw" style="background:#cbd5e1;margin-left:5px"></i>${fill} nội suy`
        : `<i class="sw" style="background:#6366f1"></i>${ms.length} tháng ảnh ${S.idx}`;
    $('#dataNote').title = `${S.idx}: ${ms.length} tháng, trong đó ${ms.length - fill} tháng có ảnh vệ tinh thật và ${fill} tháng nội suy (không có ảnh không mây)`;
}

// ---------- Ngưỡng ----------
function buildThresholds() {
    $('#thrBox').innerHTML = IDX.map(k => {
        const t = CFG[k].thr, f = S.filters[k];
        return `<div class="thr ${f.on ? 'on' : ''}" data-k="${k}">
            <label class="switch" title="Bật/tắt lọc ${k}"><input type="checkbox" class="on" ${f.on ? 'checked' : ''}><span></span></label>
            <span class="tag ${k}">${k}</span>
            <select class="op" aria-label="Phép so sánh"><option value=">" ${f.op === '>' ? 'selected' : ''}>&gt;</option><option value="<" ${f.op === '<' ? 'selected' : ''}>&lt;</option></select>
            <input type="number" class="val" step="${t.step}" value="${f.val}" aria-label="Ngưỡng ${k}">
            <span class="unit">${CFG[k].unit || '&nbsp;'}</span>
            <input type="range" class="rng" min="${t.min}" max="${t.max}" step="${t.step}" value="${f.val}" aria-label="Thanh trượt ngưỡng ${k}">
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
    // khi thẻ thu gọn vẫn thấy điều kiện đang lọc
    $('#filterSum').textContent = on.map(k => `${k}${S.filters[k].op}${S.filters[k].val}`).join(' · ');
}
// đổi ngưỡng chỉ cần tô lại phường (ảnh pixel không phụ thuộc ngưỡng)
function refreshFilters() {
    computeAll(); updateWardStyle(300); renderLegend(); renderResultChip(); renderRank(); renderRight(); renderFilterCount();
    if (comboOpen) renderCombo();
}
function renderResultChip() {
    const el = $('#resultChip');
    if (!CUR.anyF) { el.hidden = true; return; }
    const conds = IDX.filter(k => S.filters[k].on).map(k => `<b style="font-size:12px">${k} ${S.filters[k].op} ${S.filters[k].val}${CFG[k].unit ? ' ' + CFG[k].unit : ''}</b>`).join(' và ');
    el.innerHTML = `<i class="fa-solid fa-bullseye"></i> <b>${CUR.nMatch}</b>/${CUR.rank[S.idx].n} phường/xã thỏa ${conds}`;
    el.hidden = false;
}

// ---------- Xếp hạng (hiệu ứng FLIP khi đổi thứ tự) ----------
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
        b.textContent = `${s} ${s === k ? (S.sortDir === 'desc' ? '↓' : '↑') : sortDirTxt(s)}`;
    });
    const list = $('#rankList');
    const before = new Map();
    list.querySelectorAll('.rank-row').forEach(r => before.set(r.dataset.i, r.getBoundingClientRect().top));
    const cell = (kk, i) => `<span class="c mono ${kk === k ? 'on' : ''}" style="background:${pillBg(kk, V[kk][i])}">${fmtShort(kk, V[kk][i])}</span>`;
    list.innerHTML = ids.length ? ids.map(i => {
        const m = META[i], mt = CUR.match[i], rk = rankOf.get(i);
        return `<div class="rank-row ${S.selected === i ? 'sel' : ''} ${mt === 1 ? 'match' : ''} ${mt === 0 ? 'dim' : ''}" data-i="${i}">
            <span class="rk ${rk <= 3 ? 'top' : ''}">${rk}</span>
            <span class="nm"><b title="${esc(m.name)}">${esc(m.ten_xa)}</b><small>${esc(m.loai)}</small></span>
            ${cell('LST', i)}${cell('NDVI', i)}${cell('TVDI', i)}
        </div>`;
    }).join('') : `<div class="empty"><i class="fa-solid fa-magnifying-glass"></i>Không có phường/xã phù hợp</div>`;
    list.querySelectorAll('.rank-row').forEach(r => {
        const old = before.get(r.dataset.i);
        if (old == null) return;
        const dy = old - r.getBoundingClientRect().top;
        if (Math.abs(dy) < 1 || Math.abs(dy) > 1500) return;
        r.animate([{ transform: `translateY(${dy}px)` }, { transform: 'none' }], { duration: 550, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
}

// ---------- Ô tìm kiếm: bấm vào là hiện sẵn danh sách 168 phường/xã ----------
let comboOpen = false, comboActive = -1, comboIds = [];
function openCombo() {
    if (!CUR) return;
    comboOpen = true;
    $('#comboList').hidden = false;
    $('#searchBox').setAttribute('aria-expanded', 'true');
    renderCombo();
}
function closeCombo() {
    comboOpen = false; comboActive = -1;
    $('#comboList').hidden = true;
    $('#searchBox').setAttribute('aria-expanded', 'false');
}
function hiName(name, q) {
    if (!q) return esc(name);
    const f = fold(name), p = f.indexOf(q);
    if (p < 0 || f.length !== name.length) return esc(name);
    return esc(name.slice(0, p)) + '<mark>' + esc(name.slice(p, p + q.length)) + '</mark>' + esc(name.slice(p + q.length));
}
function renderCombo() {
    const q = fold(S.search.trim());
    let ids = [...Array(N).keys()];
    if (q) ids = ids.filter(i => META[i].key.includes(q));
    ids.sort((a, b) => {
        if (q) {
            const sa = META[a].nkey.startsWith(q) ? 0 : 1, sb = META[b].nkey.startsWith(q) ? 0 : 1;
            if (sa !== sb) return sa - sb;
        }
        return META[a].ten_xa.localeCompare(META[b].ten_xa, 'vi');
    });
    comboIds = ids;
    comboActive = clamp(comboActive, -1, ids.length - 1);
    const k = S.idx, V = CUR.V[k], r = CUR.rank[k];
    $('#comboList').innerHTML = `<div class="combo-head"><span>${q ? `${ids.length} kết quả` : `${ids.length} phường/xã · A → Z`}</span><span>${k}</span></div>` +
        (ids.length ? ids.map((i, j) => `<div class="combo-item ${j === comboActive ? 'active' : ''}" role="option" data-i="${i}" data-j="${j}">
            <span class="nm"><b>${hiName(META[i].ten_xa, q)}</b><small>${esc(META[i].loai)}${r.r[i] ? ` · hạng ${r.r[i]}/${r.n}` : ''}</small></span>
            <span class="v mono" style="background:${pillBg(k, V[i], .35)}">${fmt(k, V[i])}</span></div>`).join('')
            : `<div class="combo-empty">Không tìm thấy “${esc(S.search)}”</div>`);
    const act = $('#comboList .combo-item.active');
    act?.scrollIntoView({ block: 'nearest' });
}
function pickCombo(i) {
    const box = $('#searchBox');
    box.value = ''; S.search = '';
    $('#searchClear').hidden = true;
    closeCombo(); box.blur();
    renderRank();
    selectWard(i, true);
}
function bindSearch() {
    const box = $('#searchBox');
    box.addEventListener('focus', openCombo);
    box.addEventListener('click', () => { if (!comboOpen) openCombo(); });
    box.addEventListener('input', e => {
        S.search = e.target.value; comboActive = S.search.trim() ? 0 : -1;
        $('#searchClear').hidden = !S.search;
        renderRank();
        if (!comboOpen) openCombo(); else renderCombo();
    });
    box.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            if (!comboOpen) openCombo();
            comboActive = clamp(comboActive + (e.key === 'ArrowDown' ? 1 : -1), 0, comboIds.length - 1);
            renderCombo();
        } else if (e.key === 'Enter') {
            e.preventDefault();
            const i = comboIds[comboActive >= 0 ? comboActive : 0];
            if (i != null) pickCombo(i);
        } else if (e.key === 'Escape') { closeCombo(); box.blur(); }
    });
    box.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== box) closeCombo(); }, 150));
    $('#comboList').addEventListener('mousedown', e => {
        e.preventDefault();   // giữ focus ở ô tìm kiếm cho tới khi chọn xong
        const it = e.target.closest('.combo-item');
        if (it) pickCombo(+it.dataset.i);
    });
    $('#comboList').addEventListener('mousemove', e => {
        const it = e.target.closest('.combo-item');
        if (!it || +it.dataset.j === comboActive) return;
        $('#comboList .combo-item.active')?.classList.remove('active');
        it.classList.add('active'); comboActive = +it.dataset.j;
    });
    $('#searchClear').addEventListener('click', () => {
        box.value = ''; S.search = ''; $('#searchClear').hidden = true; renderRank(); box.focus(); renderCombo();
    });
}

// ---------- Timeline ----------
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
    const n = Math.max(1, S.frames.length - 1);
    const minGap = 26 / Math.max(60, $('#tlYears').clientWidth || 300) * 100;   // ≥ 26px giữa 2 nhãn năm
    let lastPos = -99;
    $('#tlYears').innerHTML = Object.entries(yrs).map(([y, j]) => {
        const pos = j / n * 100;
        if (pos - lastPos < minGap) return '';   // tránh chồng nhãn năm khi thanh thời gian hẹp
        lastPos = pos;
        return `<span style="left:${pos}%">${S.mode === 'year' ? y : "'" + y.slice(2)}</span>`;
    }).join('');
    renderStrip();
}
// dải màu dưới thanh thời gian: tháng ảnh thật (tím) / nội suy (xám)
function renderStrip() {
    const fr = S.frames, n = fr.length, el = $('#tlStrip');
    if (!n) { el.style.background = '#e2e8f0'; return; }
    const OBS = [99, 102, 241], FIL = [203, 213, 225];
    const all = availMonths(S.idx);
    const stops = fr.map((f, j) => {
        let col;
        if (S.mode === 'year') {
            const ms = all.filter(m => m.startsWith(f) && m >= S.from && m <= S.to);
            const obs = ms.filter(m => !isFilled(S.idx, m)).length;
            col = mix(FIL, OBS, ms.length ? obs / ms.length : 0);
        } else col = isFilled(S.idx, f) ? FIL : OBS;
        return `${rgbStr(col)} ${(j / n * 100).toFixed(3)}% ${((j + 1) / n * 100).toFixed(3)}%`;
    });
    el.style.background = `linear-gradient(to right, ${stops.join(', ')})`;
}
function renderTimelineNow() {
    const c = CUR.c;
    const now = $('#tlNow'), sub = $('#tlSub');
    const sc = srcCount();
    if (c.type === 'period') { now.textContent = `${S.from.slice(0, 4)}–${S.to.slice(0, 4)}`; sub.textContent = `TB ${CUR.M[S.idx].length} tháng${sc.fill ? ` (${sc.obs} ảnh thật)` : ''}`; }
    else if (c.type === 'year') { now.textContent = `Năm ${c.year}`; sub.textContent = `${S.frameI + 1}/${S.frames.length} · ${sc.obs} thật, ${sc.fill} nội suy`; }
    else { now.textContent = ymLabel(c.ym); sub.textContent = `${S.frameI + 1}/${S.frames.length} · ${sc.fill ? 'nội suy' : 'ảnh thật'}`; }
    $('#tlRange').value = S.frameI;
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
let playTok = 0;
async function play() {
    if (S.playing) return stop();
    if (S.mode === 'period') { S.mode = 'month'; setModeButtons(); buildFrames(false); S.frameI = 0; refresh({ titleAnim: true }); }
    if (S.frames.length < 2) { toast('Khoảng thời gian chỉ có 1 khung – hãy chọn khoảng rộng hơn.', 'info'); return; }
    S.playing = true; const tok = ++playTok;
    $('#tlPlay').classList.add('playing'); $('#tlPlay').innerHTML = '<i class="fa-solid fa-pause"></i>';
    Backend.log(`Chạy animation ${S.idx} (${S.mode})`);
    while (S.playing && tok === playTok) {
        await sleep(S.speed);
        if (!S.playing || tok !== playTok) break;
        if (S.frameI >= S.frames.length - 1 && !S.loop) { stop(); break; }
        S.frameI = (S.frameI + 1) % S.frames.length;
        refresh({ dur: Math.min(700, S.speed * 0.6), titleAnim: true });
    }
}
function stop() {
    S.playing = false; playTok++;
    $('#tlPlay').classList.remove('playing'); $('#tlPlay').innerHTML = '<i class="fa-solid fa-play"></i>';
}

// ---------- Điều khiển ----------
function setIndex(k) {
    if (k === S.idx) return;
    S.idx = k; S.sortBy = k; S.sortDir = CFG[k].order;
    $$('#idxSeg button').forEach(b => b.classList.toggle('on', b.dataset.idx === k));
    renderDataNote();
    buildFrames(true);
    refresh({ dur: 800, titleAnim: true });
    if (S.point) runPointQuery(S.point.ll, true);
}
function setLayer(l) {
    if (l === 'pixel' && !DATA.overlay) { toast('Dữ liệu chưa có ảnh pixel.', 'err'); return; }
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
    stop(); buildFrames(true); refresh({ titleAnim: true });
    if (S.point) runPointQuery(S.point.ll, true);
}
function setObsOnly(on) {
    S.obsOnly = on;
    stop(); buildFrames(true); refresh({ titleAnim: true });
    wardKey = null; renderRight();
    if (S.point) runPointQuery(S.point.ll, true);
    toast(on ? 'Chỉ dùng các tháng có ảnh vệ tinh thật' : 'Dùng đủ chuỗi tháng (gồm tháng nội suy)', 'info', 2200);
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
        if (i != null && fly) D3.flyTo(i, opt.dur || 1200);
    } else if (i != null && fly) flyToWard2D(i);
    if (i != null) { setTab('ward'); if (window.innerWidth <= 1100) $('#layout').classList.add('show-right'); }
    $$('#rankList .rank-row').forEach(r => r.classList.toggle('sel', +r.dataset.i === i));
    $(`#rankList .rank-row[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    renderRight();
}

let tourTok = 0;
async function tour() {
    if (S.touring) { S.touring = false; tourTok++; $('#btnTour').classList.remove('on'); return; }
    S.touring = true; $('#btnTour').classList.add('on');
    const tok = ++tourTok;
    const k = S.idx, V = CUR.V[k];
    const ids = [...Array(N).keys()].filter(i => isFinite(V[i])).sort((a, b) => CFG[k].order === 'desc' ? V[b] - V[a] : V[a] - V[b]).slice(0, 5);
    toast(`Trình diễn: 5 phường/xã ${k === 'NDVI' ? 'ít cây xanh nhất' : k === 'LST' ? 'nóng nhất' : 'khô hạn nhất'}`, 'info');
    for (const i of ids) {
        if (tok !== tourTok) return;
        selectWard(i, false);
        if (S.view === '3D') { D3.flyTo(i, 2600); map.easeTo({ bearing: map.getBearing() + 30, duration: 2600 }); }
        else { const b = META[i].bbox; map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 150, maxZoom: 12.5, duration: 2600, curve: 1.5 }); }
        await sleep(3600);
    }
    if (tok !== tourTok) return;
    S.touring = false; $('#btnTour').classList.remove('on');
    if (ids.length) flyHome();
}

// =====================================================================
// CỘT PHẢI
// =====================================================================
Chart.defaults.font.family = "'Be Vietnam Pro', system-ui, sans-serif";
Chart.defaults.font.size = 10.5;
Chart.defaults.color = '#64748b';
let wardChart = null, histChart = null, scatChart = null, pointChart = null;

function setTab(t) {
    S.tab = t;
    $$('#rTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    $('#tabWard').hidden = t !== 'ward'; $('#tabStats').hidden = t !== 'stats'; $('#tabPoint').hidden = t !== 'point';
    renderRight();
}
function renderRight() {
    if (!CUR) return;
    if (S.tab === 'ward') renderWardTab();
    else if (S.tab === 'stats') renderStatsTab();
    else renderPointTab();
}
function animateIn(el) { el.classList.remove('anim'); void el.offsetWidth; el.classList.add('anim'); }

function kpiCard(k, i) {
    const v = i == null ? statsOf(k).mean : CUR.V[k][i];
    const col = colorAt(k, v);
    const r = CUR.rank[k];
    const sub = i == null ? `TB ${r.n} phường/xã` : `Hạng ${r.r[i] || '–'}/${r.n} · ${classOf(k, v)}`;
    return `<div class="kpi ${k === S.idx ? 'on' : ''}" data-k="${k}" title="Bấm để xem bản đồ ${k}">
        <div class="k tag ${k}"><i class="fa-solid ${CFG[k].icon}"></i> ${k}</div>
        <div class="v mono">${fmt(k, v)}<small style="font-size:10px;color:var(--muted)"> ${CFG[k].unit}</small></div>
        <div class="s">${sub}</div>
        <div class="bar" style="background:${col ? rgbStr(col) : '#e2e8f0'}"></div></div>`;
}

// style điểm/đoạn của biểu đồ: tháng nội suy vẽ điểm rỗng + nét đứt
function srcStyle(k, ms, col) {
    return {
        pointBackgroundColor: ms.map(m => isFilled(k, m) ? '#fff' : col),
        pointBorderColor: col,
        segment: { borderDash: c => (isFilled(k, ms[c.p0DataIndex]) || isFilled(k, ms[c.p1DataIndex])) ? [4, 3] : undefined }
    };
}

function renderWardTab() {
    const el = $('#tabWard'), i = S.selected, key = `${i}|${S.idx}|${S.obsOnly}`;
    if (key !== wardKey || !$('#wardChart')) {
        wardKey = key;
        if (i == null) {
            el.innerHTML = `<div class="ward-h"><div class="ic" style="background:linear-gradient(135deg,#dbeafe,#bfdbfe);color:#1d4ed8"><i class="fa-solid fa-city"></i></div>
                <div style="flex:1;min-width:0"><h3>Toàn TP. Hồ Chí Minh</h3><p id="wardCtx"></p></div></div>
                <div class="kpis" id="wardKpis"></div><div id="wardMatch"></div>
                <div class="sub-h">Diễn biến ${S.idx} toàn vùng <span>TB và khoảng P5–P95</span></div>
                <div class="chart-box"><canvas id="wardChart"></canvas></div>
                <div class="empty" style="padding:16px 6px"><i class="fa-solid fa-hand-pointer"></i>Bấm vào một phường/xã trên bản đồ hoặc tìm ở cột trái để xem chi tiết</div>`;
        } else {
            const m = META[i];
            el.innerHTML = `<div class="ward-h"><div class="ic"><i class="fa-solid fa-location-dot"></i></div>
                <div style="flex:1;min-width:0"><h3>${esc(m.name)}</h3><p>Mã ${esc(m.ma_xa)} · <span id="wardCtx"></span></p></div>
                <button class="icon-btn" id="btnUnsel" title="Bỏ chọn"><i class="fa-solid fa-xmark"></i></button></div>
                <div class="kpis" id="wardKpis"></div><div id="wardMatch"></div>
                <div class="sub-h">Diễn biến ${S.idx} <span>phường vs. toàn vùng</span></div>
                <div class="chart-box"><canvas id="wardChart"></canvas></div>
                <table class="info-t">
                    <tr><td>Diện tích</td><td>${m.dtich_km2 != null ? m.dtich_km2.toLocaleString('vi-VN') : '–'} km²</td></tr>
                    <tr><td>Dân số</td><td>${fmtInt(m.dan_so)} người</td></tr>
                    <tr><td>Mật độ</td><td>${fmtInt(m.matdo_km2)} người/km²</td></tr>
                    <tr><td>Trụ sở UBND</td><td>${esc(m.tru_so || '–')}</td></tr>
                    <tr><td>Sáp nhập từ</td><td>${esc(m.sap_nhap || '–')}</td></tr>
                </table>`;
            $('#btnUnsel').onclick = () => selectWard(null);
        }
        animateIn(el);
        buildWardChart(i);
    }
    $('#wardCtx').textContent = plainCtx();
    $('#wardKpis').innerHTML = IDX.map(k => kpiCard(k, i)).join('');
    $$('#wardKpis .kpi').forEach(k => k.onclick = () => setIndex(k.dataset.k));
    $('#wardMatch').innerHTML = i != null && CUR.match[i] === 1
        ? '<div class="result-chip" style="margin:0 0 8px"><i class="fa-solid fa-check"></i> Phường/xã này <b style="font-size:12px">thỏa điều kiện lọc</b></div>' : '';
    if (wardChart) {        // làm nổi các tháng đang dùng
        const inCtx = new Set(CUR.M[S.idx]), ms = wardChart.$months, period = CUR.c.type === 'period';
        wardChart.data.datasets[0].pointRadius = ms.map(m => !period && inCtx.has(m) ? 4 : 0);
        wardChart.update();
    }
}

function buildWardChart(i) {
    const k = S.idx, ms = availMonths(k);
    const city = ms.map(m => DATA.series[k][m].city?.mean ?? null);
    const col = CFG[k].color;
    const ds = [];
    if (i != null) ds.push({ label: META[i].ten_xa, data: ms.map(m => DATA.series[k][m].mean[i]), borderColor: col, backgroundColor: col + '22', fill: true, tension: .3, borderWidth: 2, spanGaps: true, pointRadius: 0, ...srcStyle(k, ms, col) });
    ds.push({ label: 'TB toàn vùng', data: city, borderColor: i != null ? '#64748b' : col, borderDash: i != null ? [4, 3] : [], borderWidth: i != null ? 1.5 : 2, tension: .3, pointRadius: 0, fill: false, spanGaps: true, ...(i == null ? srcStyle(k, ms, col) : {}) });
    if (i == null) {
        ds.push({ label: 'P95', data: ms.map(m => DATA.series[k][m].city?.p95 ?? null), borderWidth: 0, pointRadius: 0, backgroundColor: col + '1f', fill: '+1', tension: .3 });
        ds.push({ label: 'P05', data: ms.map(m => DATA.series[k][m].city?.p05 ?? null), borderWidth: 0, pointRadius: 0, fill: false, tension: .3 });
    }
    if (wardChart) wardChart.destroy();
    wardChart = new Chart($('#wardChart'), {
        type: 'line', data: { labels: ms.map(m => ymLabel(m).replace('/20', '/')), datasets: ds },
        options: {
            responsive: true, maintainAspectRatio: false, animation: { duration: 500 }, interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: { display: true, labels: { boxWidth: 10, filter: it => !['P95', 'P05'].includes(it.text) } },
                tooltip: { callbacks: { label: c => `${c.dataset.label}: ${fmtU(k, c.parsed.y)}`, afterTitle: it => isFilled(k, ms[it[0].dataIndex]) ? '(tháng nội suy)' : '(ảnh thật)' } }
            },
            scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: '#f1f5f9' }, title: { display: true, text: k + (CFG[k].unit ? ` (${CFG[k].unit})` : '') } } }
        }
    });
    wardChart.$months = ms;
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
    const el = $('#tabStats'), k = S.idx;
    if (k !== statsKey || !$('#histChart')) {
        statsKey = k;
        el.innerHTML = `<div class="sub-h" style="margin-top:0">${k} theo phường/xã <span id="stCtx"></span></div>
            <div class="stat-grid">
                <div class="stat"><div class="k">Nhỏ nhất</div><div class="v mono" style="color:#2563eb" id="stMin">–</div><div class="n" id="stMinN"></div></div>
                <div class="stat"><div class="k">Lớn nhất</div><div class="v mono" style="color:#dc2626" id="stMax">–</div><div class="n" id="stMaxN"></div></div>
                <div class="stat"><div class="k">Trung bình</div><div class="v mono" style="color:#059669" id="stMean">–</div><div class="n" id="stCity"></div></div>
                <div class="stat"><div class="k">Độ lệch chuẩn</div><div class="v mono" style="color:#7c3aed" id="stSd">–</div><div class="n" id="stN"></div></div>
            </div>
            <div id="stMatch"></div>
            <div class="sub-h">Phân bố ${k} <span>số phường/xã mỗi khoảng</span></div>
            <div class="chart-box" style="height:160px"><canvas id="histChart"></canvas></div>
            <div class="sub-h">Tương quan NDVI – LST <span id="corrR"></span></div>
            <div class="chart-box" style="height:210px"><canvas id="scatChart"></canvas></div>`;
        animateIn(el);
        if (histChart) histChart.destroy();
        histChart = new Chart($('#histChart'), {
            type: 'bar',
            data: { labels: [], datasets: [{ label: 'Số phường/xã', data: [], borderRadius: 4 }, { label: 'Thỏa ngưỡng', data: [], backgroundColor: 'rgba(30,27,75,.75)', borderRadius: 4 }] },
            options: { responsive: true, maintainAspectRatio: false, animation: { duration: 600 }, plugins: { legend: { labels: { boxWidth: 10 } } }, scales: { x: { grid: { display: false } }, y: { grid: { color: '#f1f5f9' }, ticks: { precision: 0 } } } }
        });
        if (scatChart) scatChart.destroy();
        scatChart = new Chart($('#scatChart'), {
            type: 'scatter',
            data: { datasets: [{ label: 'Phường/xã (màu = TVDI)', data: [] }, { label: 'Hồi quy tuyến tính', type: 'line', data: [], borderColor: '#0f172a', borderDash: [5, 4], borderWidth: 1.4, pointRadius: 0 }] },
            options: {
                responsive: true, maintainAspectRatio: false, animation: { duration: 600 },
                onClick: (e, els) => { const e0 = els.find(x => x.datasetIndex === 0); if (e0) selectWard(scatChart.data.datasets[0].data[e0.index].i); },
                plugins: { legend: { labels: { boxWidth: 10 } }, tooltip: { filter: c => c.datasetIndex === 0, callbacks: { label: c => `${META[c.raw.i].name}: NDVI ${c.raw.x.toFixed(3)}, LST ${c.raw.y.toFixed(2)} °C` } } },
                scales: { x: { title: { display: true, text: 'NDVI' }, grid: { color: '#f1f5f9' } }, y: { title: { display: true, text: 'LST (°C)' }, grid: { color: '#f1f5f9' } } }
            }
        });
    }
    updateStats();
}

function updateStats() {
    const k = S.idx, st = statsOf(k), d = CFG[k].dec;
    $('#stCtx').textContent = plainCtx();
    animateNumber($('#stMin'), st.mn, d); animateNumber($('#stMax'), st.mx, d);
    animateNumber($('#stMean'), st.mean, d); animateNumber($('#stSd'), st.sd, d);
    $('#stMinN').textContent = st.imn >= 0 ? META[st.imn].name : '';
    $('#stMaxN').textContent = st.imx >= 0 ? META[st.imx].name : '';
    $('#stCity').textContent = `TB pixel toàn vùng: ${fmtU(k, st.city)}`;
    $('#stN').textContent = `${st.n} phường/xã có dữ liệu`;
    $('#stMatch').innerHTML = CUR.anyF ? `<div class="result-chip"><i class="fa-solid fa-bullseye"></i> <b>${CUR.nMatch}</b> phường/xã thỏa ngưỡng (${(CUR.nMatch / Math.max(st.n, 1) * 100).toFixed(1)}%)</div>` : '';
    const c = CFG[k], bins = 12, lo = Math.min(c.min, st.mn), hi = Math.max(c.max, st.mx);
    const w = (hi - lo) / bins, cnt = new Array(bins).fill(0), cntM = new Array(bins).fill(0);
    for (let i = 0; i < N; i++) { const v = CUR.V[k][i]; if (!isFinite(v)) continue; const b = clamp(Math.floor((v - lo) / w), 0, bins - 1); cnt[b]++; if (CUR.match[i] === 1) cntM[b]++; }
    histChart.data.labels = cnt.map((_, b) => (lo + w * (b + .5)).toFixed(d > 2 ? 2 : 1));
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
    $('#corrR').textContent = isFinite(r) ? `r = ${r.toFixed(3)} · LST = ${a.toFixed(1)} ${b < 0 ? '−' : '+'} ${Math.abs(b).toFixed(1)}·NDVI` : '';
    const ds = scatChart.data.datasets[0];
    ds.data = pts;
    ds.pointRadius = pts.map(p => p.i === S.selected ? 7 : 3.5);
    ds.pointBackgroundColor = pts.map(p => { const c2 = colorAt('TVDI', CUR.V.TVDI[p.i]); return c2 ? rgbStr(c2) : '#cbd5e1'; });
    ds.pointBorderColor = pts.map(p => p.i === S.selected ? '#0f172a' : 'rgba(15,23,42,.35)');
    ds.pointBorderWidth = pts.map(p => p.i === S.selected ? 2 : .6);
    if (pts.length) {
        const xs = pts.map(p => p.x), x0 = Math.min(...xs), x1 = Math.max(...xs);
        scatChart.data.datasets[1].data = isFinite(r) ? [{ x: x0, y: a + b * x0 }, { x: x1, y: a + b * x1 }] : [];
    }
    scatChart.update();
}

// ---------- TRUY VẤN ĐIỂM (đọc trực tiếp ảnh COG qua API) ----------
let ptMarker = null, ptTok = 0;
function setPicking(on) {
    S.picking = on;
    $('#btnQuery').classList.toggle('on', on);
    $('#map').classList.toggle('picking', on);
    if (on) toast('Bấm một điểm trên bản đồ để xem chuỗi giá trị pixel từ ảnh COG', 'info', 3500);
}
async function runPointQuery(ll, silent = false) {
    setPicking(false);
    if (!Backend.online) {
        toast('Truy vấn điểm đọc trực tiếp ảnh COG nên cần máy chủ API – hãy chạy <b>chay_webgis.bat</b>', 'info', 5000);
        return;
    }
    const lng = +(+ll.lng).toFixed(5), lat = +(+ll.lat).toFixed(5);
    if (!ptMarker) { const el = document.createElement('div'); el.className = 'pt-marker'; ptMarker = new maplibregl.Marker({ element: el }); }
    ptMarker.setLngLat([lng, lat]).addTo(map);
    const tok = ++ptTok;
    S.point = { ll: { lng, lat }, loading: true, idx: S.idx };
    if (!silent) setTab('point'); else renderPointTab();
    if (window.innerWidth <= 1100) $('#layout').classList.add('show-right');
    try {
        const q = `api/query/point?lon=${lng}&lat=${lat}&index=${S.idx}&from=${S.from}&to=${S.to}&observed_only=${S.obsOnly}`;
        const j = await Backend.req('GET', q);
        if (tok !== ptTok) return;
        S.point = { ...S.point, loading: false, res: j };
        if (!silent) Backend.log(`Truy vấn điểm ${lat}, ${lng} (${S.idx})`);
    } catch (e) {
        if (tok !== ptTok) return;
        S.point = { ...S.point, loading: false, error: e.message };
    }
    renderPointTab(true);
}
function clearPoint() {
    S.point = null; ptTok++;
    ptMarker?.remove();
    renderPointTab(true);
}
function renderPointTab(force) {
    const el = $('#tabPoint');
    if (S.tab !== 'point' && !force) return;
    const P = S.point;
    if (!P) {
        el.innerHTML = `<div class="empty" style="padding-top:40px"><i class="fa-solid fa-crosshairs"></i>
            <b style="color:var(--text);display:block;margin-bottom:6px">Truy vấn theo toạ độ</b>
            Bấm nút <i class="fa-solid fa-crosshairs" style="font-size:12px;display:inline;color:var(--accent)"></i> trên bản đồ rồi chọn một điểm.<br>
            Hệ thống tra PostGIS để lấy danh sách ảnh, rồi chỉ đọc đúng 1 khối 256×256 pixel trong mỗi ảnh COG.
            ${Backend.online ? '' : '<br><br><span style="color:var(--warn)">Cần chạy máy chủ API (chay_webgis.bat).</span>'}</div>`;
        return;
    }
    const k = P.idx, head = `<div class="ward-h"><div class="ic pt"><i class="fa-solid fa-crosshairs"></i></div>
        <div style="flex:1;min-width:0"><h3>${P.ll.lat.toFixed(4)}°N, ${P.ll.lng.toFixed(4)}°E</h3>
        <p>${P.res?.ward ? `<a href="#" id="ptWard" style="color:var(--accent);font-weight:600">${esc(P.res.ward.name)}</a>` : (P.loading ? 'Đang truy vấn…' : 'Ngoài ranh giới phường/xã')} · ${k}</p></div>
        <button class="icon-btn" id="btnPtClear" title="Xoá điểm"><i class="fa-solid fa-xmark"></i></button></div>`;
    if (P.loading) { el.innerHTML = head + `<div class="empty"><i class="fa-solid fa-circle-notch fa-spin"></i>Đang đọc ảnh COG…</div>`; bindPt(); return; }
    if (P.error) { el.innerHTML = head + `<div class="empty" style="color:var(--bad)"><i class="fa-solid fa-triangle-exclamation"></i>${esc(P.error)}</div>`; bindPt(); return; }
    const r = P.res, items = r.items || [];
    if (!items.length) { el.innerHTML = head + `<div class="empty"><i class="fa-solid fa-map-pin"></i>${esc(r.message || 'Không có ảnh phủ điểm này')}</div>`; bindPt(); return; }
    const st = r.stats || {}, io = r.io || {}, tm = r.timing || {};
    const kp = (lbl, v, col) => `<div class="kpi" style="cursor:default"><div class="k" style="color:${col}">${lbl}</div><div class="v mono">${fmt(k, v)}</div><div class="s">${CFG[k].unit || '&nbsp;'}</div></div>`;
    el.innerHTML = head + `<div class="kpis">${kp('Trung bình', st.mean, '#059669')}${kp('Thấp nhất', st.min, '#2563eb')}${kp('Cao nhất', st.max, '#dc2626')}</div>
        <div class="sub-h">Giá trị pixel ${k} theo tháng <span>${st.n}/${items.length} tháng có dữ liệu</span></div>
        <div class="chart-box"><canvas id="pointChart"></canvas></div>
        <div class="perf"><i class="fa-solid fa-bolt"></i> <b>${fmtInt(tm.total_ms)} ms</b> · PostGIS lọc ${io.files} ảnh (thời gian + ST_Intersects): <b>${fmtNum(tm.db_ms, 1)} ms</b>
            · đọc ${io.blocks_read} khối COG ${io.block}: <b>${fmtInt(tm.cog_read_ms)} ms</b><br>
            Giải nén ${fmtNum(io.pixels_decoded / 1e6, 1)} triệu pixel thay vì ${fmtNum(io.pixels_full_read / 1e9, 2)} tỉ nếu đọc toàn bộ ảnh
            (ít hơn ${fmtInt(io.pixels_full_read / Math.max(io.pixels_decoded, 1))} lần).</div>`;
    bindPt();
    const ms = items.map(x => x.month), col = CFG[k].color;
    if (pointChart) pointChart.destroy();
    pointChart = new Chart($('#pointChart'), {
        type: 'line',
        data: { labels: ms.map(m => ymLabel(m).replace('/20', '/')), datasets: [{ label: `${k} tại điểm`, data: items.map(x => x.value), borderColor: col, backgroundColor: col + '22', fill: true, tension: .25, borderWidth: 2, spanGaps: true, pointRadius: 2.2,
            pointBackgroundColor: items.map(x => x.source === 'gap_filled' ? '#fff' : col), pointBorderColor: col,
            segment: { borderDash: c => (items[c.p0DataIndex].source === 'gap_filled' || items[c.p1DataIndex].source === 'gap_filled') ? [4, 3] : undefined } }] },
        options: {
            responsive: true, maintainAspectRatio: false, animation: { duration: 500 }, interaction: { mode: 'index', intersect: false },
            plugins: { legend: { display: false }, tooltip: { callbacks: { label: c => `${k}: ${fmtU(k, c.parsed.y)}`, afterTitle: it => items[it[0].dataIndex].source === 'gap_filled' ? '(tháng nội suy)' : '(ảnh thật)' } } },
            scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: '#f1f5f9' }, title: { display: true, text: k + (CFG[k].unit ? ` (${CFG[k].unit})` : '') } } }
        }
    });
}
function bindPt() {
    $('#btnPtClear') && ($('#btnPtClear').onclick = clearPoint);
    $('#ptWard') && ($('#ptWard').onclick = e => { e.preventDefault(); selectWard(S.point.res.ward.ward_id, true); });
}
