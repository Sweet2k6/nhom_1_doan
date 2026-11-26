/* =====================================================================
   KHỞI ĐỘNG · MENU 3 GẠCH · BẢNG PHÂN TÍCH · TÌM NHANH · PHÍM TẮT
   LIÊN KẾT CHIA SẺ · GIAO DIỆN SÁNG/TỐI · BẢN ĐỒ NỀN
   ===================================================================== */
let layersReady = false;

// =====================================================================
// LIÊN KẾT CHIA SẺ: trạng thái nằm trên địa chỉ trang (#chi-so=…)
// =====================================================================
let hashT = 0, hashReady = false;
function syncHash() {
    if (!hashReady || !CUR) return;
    clearTimeout(hashT);
    hashT = setTimeout(() => {
        const p = new URLSearchParams();
        p.set('chi-so', S.idx);
        if (S.view === '3D') p.set('kieu', 'khoi');
        if (S.layer === 'pixel') p.set('lop', 'o-anh');
        if (S.mode !== 'period') p.set('che-do', S.mode === 'month' ? 'thang' : 'nam');
        if (S.mode !== 'period' && S.frames[S.frameI]) p.set('khung', S.frames[S.frameI]);
        if (S.from !== ALL_MONTHS[0]) p.set('tu', S.from);
        if (S.to !== ALL_MONTHS[ALL_MONTHS.length - 1]) p.set('den', S.to);
        if (S.obsOnly) p.set('anh-that', '1');
        if (S.selected != null) p.set('phuong', META[S.selected].ma_xa);
        try { history.replaceState(null, '', '#' + p.toString()); } catch (e) { }
    }, 250);
}
function readHash() {
    const p = new URLSearchParams(location.hash.slice(1));
    const out = {};
    if (IDX.includes(p.get('chi-so'))) out.idx = p.get('chi-so');
    if (p.get('kieu') === 'khoi') out.view = '3D';
    if (p.get('lop') === 'o-anh') out.layer = 'pixel';
    if (p.get('che-do') === 'thang') out.mode = 'month';
    if (p.get('che-do') === 'nam') out.mode = 'year';
    out.frame = p.get('khung');
    if (ALL_MONTHS.includes(p.get('tu'))) out.from = p.get('tu');
    if (ALL_MONTHS.includes(p.get('den'))) out.to = p.get('den');
    out.obs = p.get('anh-that') === '1';
    const w = p.get('phuong');
    if (w) { const m = META.find(x => String(x.ma_xa) === w); if (m) out.ward = m.i; }
    return out;
}
function applyHashState(h) {
    if (h.idx) { S.idx = h.idx; S.sortBy = h.idx; S.sortDir = CFG[h.idx].order; document.body.dataset.idx = h.idx; $$('#idxSeg button').forEach(b => b.classList.toggle('on', b.dataset.idx === h.idx)); }
    if (h.from) S.from = h.from;
    if (h.to) S.to = h.to;
    if (S.from > S.to) [S.from, S.to] = [S.to, S.from];
    $('#fromSel').value = S.from; $('#toSel').value = S.to;
    if (h.obs) { S.obsOnly = true; $('#obsOnly').checked = true; }
    if (h.layer) { S.layer = 'pixel'; $$('#layerSeg button').forEach(b => b.classList.toggle('on', b.dataset.layer === 'pixel')); }
    if (h.mode) { S.mode = h.mode; setModeButtons(); }
    renderDataNote();
}
async function copyLink() {
    syncHash();
    await sleep(300);
    const url = location.href;
    try { await navigator.clipboard.writeText(url); toast('Đã sao chép liên kết. Người nhận sẽ thấy đúng chỉ số, thời gian và phường này.', 'ok', 3600); }
    catch (e) { prompt('Sao chép liên kết này:', url); }
}

// =====================================================================
// GIAO DIỆN SÁNG / TỐI · BẢN ĐỒ NỀN · NHÃN · LƯỚI
// =====================================================================
function renderThemeBtn() { $('#chkDark').checked = THEME.dark; }
function toggleTheme(force) { THEME.set(force || (THEME.dark ? 'light' : 'dark')); }
document.addEventListener('themechange', () => {
    renderThemeBtn();
    chartTheme();
    if (Ridge.on) Ridge.paint();
    if (!CUR) return;
    applyThemeToMap();
    wardKey = statsKey = cmpKey = null;
    renderRight(); drawTlBars(); renderLegend(); D3.update(); updateWardStyle(300); renderPin(false);
});
function setBasemap(key) {
    if (!BASEMAPS[key]) key = 'light';
    S.basemap = key;
    $$('#baseList button').forEach(b => b.classList.toggle('on', b.dataset.base === key));
    const hasLabels = !!BASEMAPS[key].labels;
    $('#chkLabels').disabled = !hasLabels;
    $('#chkLabels').closest('.menu-row').style.opacity = hasLabels ? '' : '.45';
    $('#chkLabels').closest('.menu-row').title = hasLabels ? '' : 'Bản đồ nền này đã có sẵn tên đường, địa danh';
    if (layersReady) { addBasemap(key); applyBasePaint(); Backend.log('Đổi bản đồ nền: ' + BASEMAPS[key].name); }
}
function setGrid(on) {
    S.grid = on;
    $('#chkGrid').checked = on;
    drawGrid();
}

// =====================================================================
// MENU 3 GẠCH
// =====================================================================
function openMenu() { $('#menu').hidden = false; $('#btnMenu').setAttribute('aria-expanded', 'true'); }
function closeMenu() {
    if ($('#menu').hidden) return false;
    $('#menu').hidden = true; $('#btnMenu').setAttribute('aria-expanded', 'false');
    return true;
}
function toggleMenu() { $('#menu').hidden ? openMenu() : closeMenu(); }
// mục trong menu: làm xong thì đóng menu
const menuAct = fn => () => { closeMenu(); fn(); };

// =====================================================================
// BẢNG PHÂN TÍCH BÊN PHẢI (ẩn/hiện)
// =====================================================================
const narrow = () => window.innerWidth <= 1060;
function panelOpen() { const L = $('#layout'); return narrow() ? L.classList.contains('show-right') : !L.classList.contains('no-right'); }
function syncPanelBtn() {
    const open = panelOpen();
    $('#toggleRight i').className = `fa-solid fa-chevron-${open ? 'right' : 'left'}`;
    $('#toggleRight').title = open ? 'Ẩn bảng phân tích' : 'Hiện bảng phân tích';
}
function openPanel() {
    const L = $('#layout');
    if (narrow()) L.classList.add('show-right'); else L.classList.remove('no-right');
    syncPanelBtn();
}
function togglePanel() {
    const L = $('#layout');
    if (narrow()) L.classList.toggle('show-right'); else L.classList.toggle('no-right');
    syncPanelBtn();
}
function openTab(t) { setTab(t); openPanel(); }

// ô tùy chọn của dòng thời gian
function toggleTlOpts(force) {
    const p = $('#tlOpts'), on = force ?? p.hidden;
    p.hidden = !on;
    $('#btnTlOpts').setAttribute('aria-expanded', String(on));
}

// =====================================================================
// TÌM NHANH (Ctrl + K): phường, xã và các lệnh
// =====================================================================
const COMMANDS = [
    { ic: 'fa-temperature-half', t: 'Tô bản đồ theo nhiệt độ bề mặt', h: 'LST nhiet', key: '1', run: () => setIndex('LST') },
    { ic: 'fa-seedling', t: 'Tô bản đồ theo độ phủ xanh', h: 'NDVI cay', key: '2', run: () => setIndex('NDVI') },
    { ic: 'fa-droplet-slash', t: 'Tô bản đồ theo mức khô hạn', h: 'TVDI han', key: '3', run: () => setIndex('TVDI') },
    { ic: 'fa-cubes-stacked', t: 'Đổi bản đồ phẳng / nổi khối', h: '3D khoi', key: 'D', run: () => setView(S.view === '3D' ? '2D' : '3D') },
    { ic: 'fa-border-all', t: 'Đổi tô theo phường / ô ảnh 120 m', h: 'pixel o anh', key: 'P', run: () => S.view === '2D' && setLayer(S.layer === 'pixel' ? 'ward' : 'pixel') },
    { ic: 'fa-play', t: 'Chạy theo thời gian', h: 'chay thang', key: 'Cách', run: () => play() },
    { ic: 'fa-house', t: 'Về toàn thành phố', h: 'home', key: 'H', run: () => flyHome() },
    { ic: 'fa-seedling', t: 'Tính lợi ích trồng cây xanh theo kịch bản', h: 'trong cay xanh loi ich co2 kich ban yeu cau co', key: 'C', run: () => openPlant('calc') },
    { ic: 'fa-file-lines', t: 'Thuyết minh chức năng trồng cây xanh', h: 'thuyet minh phuong phap kiem tra trong cay', run: () => openPlant('spec') },
    { ic: 'fa-list-ol', t: 'Mở bảng xếp hạng 168 phường, xã', h: 'xep hang', run: () => openTab('rank') },
    { ic: 'fa-file-arrow-down', t: 'Xuất dữ liệu Excel, GeoJSON', h: 'xuat excel geojson csv', run: () => openTab('export') },
    { ic: 'fa-file-excel', t: 'Tải ngay bảng Excel khung đang xem', h: 'excel xlsx', run: () => exportXlsx({ content: 'frame' }) },
    { ic: 'fa-image', t: 'Lưu bản đồ thành ảnh PNG', h: 'anh in', run: () => exportMapPng() },
    { ic: 'fa-map', t: 'Bản đồ nền Google Maps', h: 'google nen', run: () => setBasemap('google') },
    { ic: 'fa-map', t: 'Bản đồ nền trắng', h: 'nen trang mac dinh', run: () => setBasemap('light') },
    { ic: 'fa-route', t: 'Trình diễn 5 nơi nổi bật', h: 'tour', run: () => tour() },
    { ic: 'fa-link', t: 'Sao chép liên kết góc nhìn này', h: 'chia se', run: () => copyLink() },
    { ic: 'fa-moon', t: 'Đổi giao diện sáng / tối', h: 'theme toi', key: 'T', run: () => toggleTheme() },
    { ic: 'fa-expand', t: 'Toàn màn hình', h: 'full', key: 'F', run: () => toggleFull() },
    { ic: 'fa-sitemap', t: 'Kiến trúc lưu trữ và truy vấn', h: 'api csdl kien truc', run: () => openArch() },
    { ic: 'fa-keyboard', t: 'Xem phím tắt', h: 'help phim', key: '?', run: () => openKeys() }
];
let palIds = [], palActive = 0;
function openPalette() {
    if (!CUR) return;
    closeMenu();
    $('#palette').hidden = false;
    $('#palInput').value = '';
    palActive = 0;
    renderPalette();
    setTimeout(() => $('#palInput').focus(), 20);
}
function closePalette() { $('#palette').hidden = true; }
function renderPalette() {
    const q = fold($('#palInput').value.trim());
    const wards = searchWards(q).slice(0, q ? 30 : 6);
    const cmds = COMMANDS.filter(c => !q || fold(c.t + ' ' + c.h).includes(q));
    palIds = [...wards.map(i => ({ w: i })), ...cmds.map(c => ({ c }))];
    palActive = clamp(palActive, 0, Math.max(0, palIds.length - 1));
    const k = S.idx, V = CUR.V[k];
    let j = -1;
    const item = html => { j++; return html.replace('§', `data-j="${j}" class="pal-item ${j === palActive ? 'active' : ''}"`); };
    $('#palList').innerHTML =
        (wards.length ? `<div class="pal-grp">${q ? 'Phường, xã' : 'Phường, xã (gõ để tìm trong 168 nơi)'}</div>` + wards.map(i => item(`<div § ><i class="fa-solid fa-location-dot"></i><span><b>${hiName(META[i].ten_xa, q)}</b><small>${esc(META[i].loai)}, hạng ${CUR.rank[k].r[i] || '–'}/${CUR.rank[k].n} về ${CFG[k].name.toLowerCase()}</small></span><span class="v" style="background:${pillBg(k, V[i], .55)}">${fmtVi(k, V[i])}</span></div>`)).join('') : '') +
        (cmds.length ? `<div class="pal-grp">Việc cần làm</div>` + cmds.map(c => item(`<div § ><i class="fa-solid ${c.ic}"></i><span><b>${c.t}</b></span>${c.key ? `<kbd>${c.key}</kbd>` : '<span></span>'}</div>`)).join('') : '') +
        (!palIds.length ? `<div class="combo-empty">Không tìm thấy “${esc($('#palInput').value)}”</div>` : '');
    $('#palList .pal-item.active')?.scrollIntoView({ block: 'nearest' });
}
function runPalette(j) {
    const it = palIds[j];
    if (!it) return;
    closePalette();
    if (it.w != null) focusWard(it.w);
    else it.c.run();
}
function bindPalette() {
    $('#btnPalette').onclick = openPalette;
    $('#palInput').addEventListener('input', () => { palActive = 0; renderPalette(); });
    $('#palInput').addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); palActive = clamp(palActive + (e.key === 'ArrowDown' ? 1 : -1), 0, palIds.length - 1); renderPalette(); }
        else if (e.key === 'Enter') { e.preventDefault(); runPalette(palActive); }
        else if (e.key === 'Escape') { e.preventDefault(); closePalette(); }
    });
    $('#palList').addEventListener('mousemove', e => { const it = e.target.closest('.pal-item'); if (it && +it.dataset.j !== palActive) { palActive = +it.dataset.j; $$('#palList .pal-item').forEach(x => x.classList.toggle('active', +x.dataset.j === palActive)); } });
    $('#palList').addEventListener('click', e => { const it = e.target.closest('.pal-item'); if (it) runPalette(+it.dataset.j); });
    $('#palette').addEventListener('mousedown', e => { if (e.target.id === 'palette') closePalette(); });
}
function openKeys() { closeMenu(); $('#keysModal').hidden = false; }

// ---------- Toàn màn hình ----------
function toggleFull() {
    const on = !document.body.classList.contains('full');
    document.body.classList.toggle('full', on);
    $('#btnFull').innerHTML = `<i class="fa-solid ${on ? 'fa-compress' : 'fa-expand'}"></i>${on ? 'Thoát toàn màn hình' : 'Toàn màn hình'}<kbd>F</kbd>`;
    if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.().catch(() => { });
    if (!on && document.fullscreenElement) document.exitFullscreen?.().catch(() => { });
    setTimeout(() => { map.resize(); placePin(); }, 80);
}
document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && document.body.classList.contains('full')) toggleFull(); });

// =====================================================================
// GẮN SỰ KIỆN
// =====================================================================
function closeModals() {
    let any = false;
    for (const id of ['adminModal', 'archModal', 'keysModal']) if (!$('#' + id).hidden) { $('#' + id).hidden = true; any = true; }
    if (closePlant()) any = true;
    if (!$('#palette').hidden) { closePalette(); any = true; }
    if (closeMenu()) any = true;
    if (!$('#tlOpts').hidden) { toggleTlOpts(false); any = true; }
    return any;
}
function bindUi() {
    $$('#idxSeg button').forEach(b => b.onclick = () => setIndex(b.dataset.idx));
    $$('#viewSeg button').forEach(b => b.onclick = () => setView(b.dataset.view));
    $$('#layerSeg button').forEach(b => b.onclick = () => setLayer(b.dataset.layer));
    $$('#modeSeg button').forEach(b => b.onclick = () => { stop(); setMode(b.dataset.mode); });
    $$('#rTabs button').forEach(b => b.onclick = () => setTab(b.dataset.tab));
    $('#fromSel').onchange = onRangeChange; $('#toSel').onchange = onRangeChange;
    $('#obsOnly').onchange = e => { setObsOnly(e.target.checked); renderDataNote(); };
    $('#tlPlay').onclick = play;
    $('#tlPrev').onclick = () => { stop(); gotoFrame(S.frameI - 1); };
    $('#tlNext').onclick = () => { stop(); gotoFrame(S.frameI + 1); };
    $('#tlRange').oninput = e => { stop(); gotoFrame(+e.target.value, 300); };
    $('#speedSel').onchange = e => S.speed = +e.target.value;
    $('#loopChk').onchange = e => S.loop = e.target.checked;
    $('#btnTlOpts').onclick = () => toggleTlOpts();
    $('#onlyMatch').onchange = e => { S.onlyMatch = e.target.checked; renderRank(); };
    $$('#rankHead button').forEach(b => b.onclick = () => {
        const s = b.dataset.sort;
        if (S.sortBy === s) S.sortDir = S.sortDir === 'desc' ? 'asc' : 'desc';
        else { S.sortBy = s; S.sortDir = CFG[s].order; }
        renderRank();
    });
    $('#rankList').onclick = e => { const r = e.target.closest('.rank-row'); if (!r) return; const i = +r.dataset.i; if (S.pin?.i === i) closePin(true); else focusWard(i); };
    $('#rankList').onmouseover = e => { const r = e.target.closest('.rank-row'); setHover(r ? +r.dataset.i : null); };
    $('#rankList').onmouseleave = () => setHover(null);
    $$('.presets .chip').forEach(c => c.onclick = () => {
        const p = c.dataset.preset;
        for (const k of IDX) S.filters[k].on = false;
        if (p === 'hot') Object.assign(S.filters.LST, { on: true, op: '>', val: 40 });
        if (p === 'bare') Object.assign(S.filters.NDVI, { on: true, op: '<', val: 0.2 });
        if (p === 'dry') Object.assign(S.filters.TVDI, { on: true, op: '>', val: 0.4 });
        buildThresholds(); refreshFilters();
    });
    // công cụ trên bản đồ
    $('#btnHome').onclick = () => flyHome();
    $('#btnZoomIn').onclick = () => map.zoomIn({ duration: 300 });
    $('#btnZoomOut').onclick = () => map.zoomOut({ duration: 300 });
    $('#btnQuery').onclick = () => setPicking(!S.picking);
    $('#north').onclick = () => map.easeTo({ bearing: 0, duration: 800 });
    $('#toggleRight').onclick = togglePanel;
    // menu 3 gạch
    $('#btnMenu').onclick = toggleMenu;
    $('#btnUser').onclick = toggleMenu;
    $('#menu').addEventListener('mousedown', e => { if (e.target.id === 'menu') closeMenu(); });
    $$('#baseList button').forEach(b => b.onclick = () => setBasemap(b.dataset.base));
    $('#chkDark').onchange = e => toggleTheme(e.target.checked ? 'dark' : 'light');
    $('#chkGrid').onchange = e => setGrid(e.target.checked);
    $('#chkLabels').onchange = e => { S.labels = e.target.checked; applyLabels(); };
    $('#btnExportTab').onclick = menuAct(() => openTab('export'));
    $('#btnExport').onclick = menuAct(exportMapPng);
    $('#btnTour').onclick = menuAct(tour);
    $('#btnShare').onclick = menuAct(copyLink);
    $('#btnFull').onclick = menuAct(toggleFull);
    $('#btnArch').onclick = menuAct(() => openArch());
    $('#btnAdmin').onclick = menuAct(() => openAdmin());
    $('#btnKeys').onclick = menuAct(openKeys);
    $('#btnLogout').onclick = async () => { closeMenu(); Backend.log('Đăng xuất'); await Backend.logout(); location.hash = ''; location.reload(); };
    // hộp thoại
    $('#admClose').onclick = () => $('#adminModal').hidden = true;
    $('#adminModal').onclick = e => { if (e.target.id === 'adminModal') $('#adminModal').hidden = true; };
    $$('#admNav button').forEach(b => b.onclick = () => showAdminPage(b.dataset.p));
    $('#archClose').onclick = () => $('#archModal').hidden = true;
    $('#archModal').onclick = e => { if (e.target.id === 'archModal') $('#archModal').hidden = true; };
    $$('#archNav button').forEach(b => b.onclick = () => showArchPage(b.dataset.p));
    $('#keysModal').onclick = e => { if (e.target.id === 'keysModal' || e.target.closest('[data-close]')) $('#keysModal').hidden = true; };
    bindPalette();
    bindPlant();
    bindD3Panel();
    bindTimelineHover();
    let rzT = 0, lastW = 0;
    new ResizeObserver(() => {
        map.resize(); scheduleGrid(); placePin();
        clearTimeout(rzT);
        rzT = setTimeout(() => {
            const w = $('#mapwrap').clientWidth;
            if (CUR && w !== lastW) { lastW = w; buildFrames(true); }
            if (CUR) drawCalendar($('#wardCal'), S.selected);
            moveInk('#idxSeg', '#idxSeg .band-ink');
        }, 120);
    }).observe($('#mapwrap'));
    window.addEventListener('resize', () => { moveInk('#idxSeg', '#idxSeg .band-ink'); moveTabInk(); syncPanelBtn(); });
    new ResizeObserver(() => moveTabInk()).observe($('#rTabs'));
    document.addEventListener('mousedown', e => { if (!$('#tlOpts').hidden && !e.target.closest('.tl-more')) toggleTlOpts(false); });
    document.addEventListener('keydown', e => {
        if (!CUR) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); $('#palette').hidden ? openPalette() : closePalette(); return; }
        if (e.key === 'Escape') {
            if (closeModals()) return;
            if (S.picking) { setPicking(false); return; }
            if (S.pin) { closePin(true); return; }
            if (document.body.classList.contains('full')) { toggleFull(); return; }
            if (S.selected != null) selectWard(null);
            return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
        if (!$('#adminModal').hidden || !$('#archModal').hidden || !$('#palette').hidden || !$('#plantModal').hidden) return;
        const k = e.key.toLowerCase();
        if (e.code === 'Space') { e.preventDefault(); play(); }
        else if (e.key === 'ArrowRight') { stop(); gotoFrame(S.frameI + 1); }
        else if (e.key === 'ArrowLeft') { stop(); gotoFrame(S.frameI - 1); }
        else if (k === '1' || k === '2' || k === '3') setIndex(IDX[+k - 1]);
        else if (k === 'd') setView(S.view === '3D' ? '2D' : '3D');
        else if (k === 'p') { if (S.view === '2D') setLayer(S.layer === 'pixel' ? 'ward' : 'pixel'); }
        else if (k === 'h') flyHome();
        else if (k === 't') toggleTheme();
        else if (k === 'f') toggleFull();
        else if (k === 'm') toggleMenu();
        else if (k === 'c') openPlant('calc');
        else if (e.key === '?') openKeys();
    });
}

// =====================================================================
// KHỞI ĐỘNG
// =====================================================================
function setProgress(p, t) {
    if (!$('#progFill')) return;
    $('#progFill').style.width = p + '%';
    if (t) $('#progText').textContent = t;
}
function renderModeBadge() {
    const on = Backend.online;
    $('#modeBadge').innerHTML = `<span class="dot ${on ? 'on' : ''}"></span>${on ? 'Máy chủ và CSDL PostgreSQL/PostGIS' : 'Chạy không cần máy chủ'}`;
    $('#modeBadge').title = on ? 'Đang kết nối máy chủ API và cơ sở dữ liệu' : 'Đọc bản chụp dữ liệu trong thư mục data/; tài khoản lưu trên trình duyệt này';
    $('#srcDot').classList.toggle('on', on);
    $('#btnArch').title = on ? 'Đang kết nối cơ sở dữ liệu' : 'Đang chạy không cần máy chủ';
}
function applyRole() {
    document.body.dataset.role = USER.role;
    const ini = USER.name.split(/\s+/).filter(Boolean).map(w => w[0]).slice(-2).join('').toUpperCase() || '?';
    const role = USER.role === 'admin' ? 'Quản trị viên' : 'Người xem';
    for (const s of ['', '2']) {
        $('#whoName' + s).textContent = USER.name;
        $('#whoRole' + s).textContent = role;
        $('#avatar' + s).textContent = ini;
    }
    $('#btnUser').title = `${USER.name} (${USER.u}), ${role.toLowerCase()}`;
}

async function enterApp() {
    applyRole();
    const h = readHash();
    applyHashState(h);
    buildThresholds();
    buildFrames(false);
    if (h.mode && h.frame) { const j = S.frames.indexOf(h.frame); if (j >= 0) S.frameI = j; }
    computeAll();
    renderLegend(); renderTitle(); renderRank(); renderTimelineNow(); renderResultChip(); renderRight();
    syncPanelBtn();
    initSegs();
    moveTabInk();
    document.body.classList.add('enter');
    setTimeout(() => document.body.classList.remove('enter'), 1600);
    requestAnimationFrame(() => { moveInk('#idxSeg', '#idxSeg .band-ink'); moveTabInk(); });
    map.resize();
    map.jumpTo({ center: [106.9, 12.4], zoom: 5.4, pitch: 0, bearing: 0 });
    await sleep(200);
    const cam = map.cameraForBounds(HOME_BOUNDS, { padding: HOME_PAD });
    // tên đường/địa danh (ảnh ô xếp) bị phóng to nhoè khi bay vào -> ẩn trong lúc bay, hiện dần khi tới nơi
    if (map.getLayer('labels')) map.setPaintProperty('labels', 'raster-opacity', 0);
    map.once('moveend', () => { if (map.getLayer('labels')) { map.setPaintProperty('labels', 'raster-opacity-transition', { duration: 700 }); map.setPaintProperty('labels', 'raster-opacity', 0.95); } });
    map.flyTo({ ...cam, duration: 2600, curve: 1.5, essential: true });
    setTimeout(() => {
        updateWardStyle(1200, true); updatePixels();
        hashReady = true;
        if (h.ward != null) { selectWard(h.ward, false, { keepPin: true }); setTimeout(() => { S.pin = { i: h.ward, ll: META[h.ward].lp }; renderPin(true); }, 900); }
        if (h.view === '3D') setTimeout(() => setView('3D'), 600);
        syncHash();
    }, 1200);
    toast(`Xin chào ${esc(USER.name)}. ${isAdmin() ? 'Bạn đang dùng quyền quản trị.' : 'Bạn đang ở chế độ xem và thống kê.'}`, 'ok', 4000);
    if (!store.get('gbd_tip_v3')) {
        setTimeout(() => toast('Mẹo: các mục phụ (bản đồ nền, giao diện tối, xuất dữ liệu, quản trị) nằm trong nút menu ☰ ở góc trái. Nhấn <b>Ctrl + K</b> để tìm nhanh.', 'info', 8000), 3600);
        store.set('gbd_tip_v3', 1);
    }
}

async function loadAllData() {
    const [d] = await Promise.all([Backend.loadData(setProgress), mapLoaded]);
    applyData(d.bundle, d.wards);
    PROVINCE = d.province;
    setProgress(88, 'Đang dựng bản đồ');
    setupLayers();
    layersReady = true;
    setProgress(100, 'Dữ liệu đã sẵn sàng');
    $('#progBar').classList.add('done');
}
function showLoadError(e) {
    $('#progBar').style.display = 'none';
    $('#progText').innerHTML = `<span style="color:var(--bad)">Không tải được dữ liệu: ${esc(e.message)}.</span> Hãy bấm đúp <b>chay_webgis.bat</b> rồi mở <b>http://127.0.0.1:8000</b>.`;
}

async function boot() {
    const missing = [!window.maplibregl && 'MapLibre GL (bản đồ)', !window.Chart && 'Chart.js (biểu đồ)'].filter(Boolean);
    if (missing.length) {
        $('#progBar').style.display = 'none';
        $('#progText').innerHTML = `<span style="color:var(--bad)">Không tải được thư viện ${missing.join(', ')}.</span> Trang cần Internet để tải các thư viện này; kiểm tra mạng (hoặc tường lửa của trường chặn unpkg.com, cdn.jsdelivr.net) rồi tải lại trang.`;
        try { Ridge.start('2020-04'); } catch (e) { }
        return;
    }
    renderThemeBtn();
    bindUi();
    bindSearch();
    initSegs();
    setBasemap('light');
    Ridge.start('2020-04');
    setProgress(6, 'Đang kết nối máy chủ');
    await Backend.detect();
    await Backend.dropOldSession();
    renderModeBadge();
    setProgress(12, Backend.online ? 'Đã kết nối cơ sở dữ liệu' : 'Chạy không cần máy chủ: đọc dữ liệu có sẵn');
    const dataReady = loadAllData();
    dataReady.then(() => Ridge.setMonths()).catch(e => { console.error(e); showLoadError(e); });
    Auth.waitData = () => dataReady;
    USER = await Auth.show();
    await Auth.leave();
    enterApp();
}
boot();
