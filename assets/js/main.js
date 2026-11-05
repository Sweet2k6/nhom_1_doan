/* =====================================================================
   KHỞI ĐỘNG · ĐĂNG NHẬP / ĐĂNG KÝ · SỰ KIỆN GIAO DIỆN · XUẤT DỮ LIỆU
   ===================================================================== */

// ---------- Xuất dữ liệu ----------
function exportCsv() {
    const k = S.sortBy;
    const ids = [...Array(N).keys()].filter(i => isFinite(CUR.V[k][i]))
        .sort((a, b) => S.sortDir === 'desc' ? CUR.V[k][b] - CUR.V[k][a] : CUR.V[k][a] - CUR.V[k][b]);
    const head = ['Hang', 'Ma_xa', 'Loai', 'Ten_phuong_xa', 'LST_C', 'NDVI', 'TVDI', 'Hang_LST', 'Hang_NDVI', 'Hang_TVDI', 'Thoa_nguong', 'Thoi_gian'];
    const when = plainCtx();
    const rows = ids.map((i, j) => [j + 1, META[i].ma_xa, META[i].loai, META[i].ten_xa, fmt('LST', CUR.V.LST[i]), fmt('NDVI', CUR.V.NDVI[i]), fmt('TVDI', CUR.V.TVDI[i]),
    CUR.rank.LST.r[i], CUR.rank.NDVI.r[i], CUR.rank.TVDI.r[i], CUR.match[i] === 1 ? 'Co' : (CUR.match[i] === 0 ? 'Khong' : ''), when]);
    const csv = '\ufeff' + [head, ...rows].map(r => r.map(x => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const tag = CUR.c.type === 'period' ? `${S.from}_${S.to}` : (CUR.c.ym || CUR.c.year);
    download(`XepHang_${k}_${tag}.csv`, csv, 'text/csv;charset=utf-8');
    Backend.log('Xuất CSV xếp hạng'); toast('Đã xuất bảng xếp hạng CSV', 'ok');
}
function exportGeo() {
    const num = (k, i) => isFinite(CUR.V[k][i]) ? +CUR.V[k][i].toFixed(CFG[k].dec) : null;
    const feats = WARDS.features.filter((f, i) => !CUR.anyF || CUR.match[i] === 1).map(f => {
        const i = f.properties.idx;
        return { ...f, properties: { ...f.properties, LST: num('LST', i), NDVI: num('NDVI', i), TVDI: num('TVDI', i), thoi_gian: plainCtx() } };
    });
    download(`PhuongXa_${CUR.anyF ? 'thoa_nguong' : 'tat_ca'}.geojson`, JSON.stringify({ type: 'FeatureCollection', features: feats }), 'application/geo+json');
    Backend.log('Xuất GeoJSON'); toast(`Đã xuất ${feats.length} phường/xã (GeoJSON)`, 'ok');
}

// Thành lập bản đồ: khung, lưới toạ độ, la bàn, tên, thang màu, thước tỉ lệ
async function exportMapPng() {
    busy(true, 'Đang thành lập bản đồ…');
    $('#tip').hidden = true;
    for (let t = 0; (TW.raf || D3.liftRaf || map.isMoving()) && t < 60; t++) await sleep(50);
    await new Promise(r => { map.once('render', r); map.triggerRepaint(); });
    const src = map.getCanvas(), dpr = src.width / src.clientWidth;
    const W = src.clientWidth, H = src.clientHeight, M = 70, TOP = 92, BOT = 120;
    const cv = document.createElement('canvas');
    cv.width = (W + M * 2) * dpr; cv.height = (H + TOP + BOT) * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    g.fillStyle = '#fff'; g.fillRect(0, 0, W + M * 2, H + TOP + BOT);
    g.drawImage(src, M, TOP, W, H);
    g.strokeStyle = '#0f172a'; g.lineWidth = 2; g.strokeRect(M, TOP, W, H);
    g.lineWidth = 1; g.strokeRect(M - 8, TOP - 8, W + 16, H + 16);
    g.fillStyle = '#0f172a'; g.textAlign = 'center';
    g.font = "800 22px 'Be Vietnam Pro', sans-serif";
    g.fillText(`BẢN ĐỒ ${CFG[S.idx].title} TP. HỒ CHÍ MINH`, M + W / 2, 40);
    g.font = "500 13px 'Be Vietnam Pro', sans-serif"; g.fillStyle = '#475569';
    const sc = srcCount();
    g.fillText(`${plainCtx()} · ${S.view === '3D' ? 'khối 3D theo phường/xã' : S.layer === 'pixel' ? 'ảnh pixel ~120 m' : 'trung bình theo phường/xã'}${sc.fill ? ` · ${sc.obs} tháng ảnh thật, ${sc.fill} tháng nội suy` : ''}`, M + W / 2, 62);
    if (S.view === '2D') {
        const { b, lngs, lats } = graticuleTicks();
        g.font = "600 10px Consolas, monospace"; g.fillStyle = '#0f172a';
        const cy = (b.getNorth() + b.getSouth()) / 2, cx = (b.getEast() + b.getWest()) / 2;
        for (const x of lngs) {
            const px = map.project([x, cy]).x; if (px < 30 || px > W - 30) continue;
            g.textAlign = 'center'; g.fillText(dms(x, false), M + px, TOP - 13); g.fillText(dms(x, false), M + px, TOP + H + 22);
            g.fillRect(M + px - .5, TOP - 8, 1, 8); g.fillRect(M + px - .5, TOP + H, 1, 8);
        }
        for (const y of lats) {
            const py = map.project([cx, y]).y; if (py < 30 || py > H - 30) continue;
            g.fillRect(M - 8, TOP + py - .5, 8, 1); g.fillRect(M + W, TOP + py - .5, 8, 1);
            g.save(); g.translate(M - 13, TOP + py); g.rotate(-Math.PI / 2); g.textAlign = 'center'; g.fillText(dms(y, true), 0, 0); g.restore();
            g.save(); g.translate(M + W + 13, TOP + py); g.rotate(Math.PI / 2); g.textAlign = 'center'; g.fillText(dms(y, true), 0, 0); g.restore();
        }
    }
    const nx = M + W - 40, ny = TOP + 22;
    g.save(); g.translate(nx, ny + 22); g.rotate(-map.getBearing() * Math.PI / 180);
    g.fillStyle = '#fff'; g.strokeStyle = '#0f172a'; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(0, -20); g.lineTo(10, 16); g.lineTo(0, 9); g.lineTo(-10, 16); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = '#0f172a'; g.beginPath(); g.moveTo(0, -20); g.lineTo(0, 9); g.lineTo(-10, 16); g.closePath(); g.fill();
    g.font = "800 14px 'Be Vietnam Pro', sans-serif"; g.textAlign = 'center'; g.fillText('N', 0, -25);
    g.restore();
    const lx = M, ly = TOP + H + 44, lw = Math.min(380, W * 0.5), c = CFG[S.idx];
    g.textAlign = 'left'; g.fillStyle = '#0f172a'; g.font = "700 12px 'Be Vietnam Pro', sans-serif";
    g.fillText(`${S.idx}${c.unit ? ' (' + c.unit + ')' : ''} – ${c.desc}`, lx, ly - 6);
    const grd = g.createLinearGradient(lx, 0, lx + lw, 0);
    c.palette.forEach((p, j) => grd.addColorStop(j / (c.palette.length - 1), p));
    g.fillStyle = grd; g.fillRect(lx, ly, lw, 14); g.strokeStyle = '#334155'; g.strokeRect(lx, ly, lw, 14);
    g.font = "600 10px Consolas, monospace"; g.fillStyle = '#0f172a'; g.textAlign = 'center';
    for (const v of niceTicks(c.min, c.max)) { const tx = lx + lw * (v - c.min) / (c.max - c.min); g.fillText(String(+v.toFixed(2)), tx, ly + 27); g.fillRect(tx - .5, ly + 14, 1, 4); }
    g.textAlign = 'left'; g.fillStyle = '#64748b'; g.font = "500 10px 'Be Vietnam Pro', sans-serif";
    g.fillText(`◀ ${c.lowTxt}`, lx, ly + 42); g.textAlign = 'right'; g.fillText(`${c.highTxt} ▶`, lx + lw, ly + 42);
    if (S.view === '2D') {
        const lat = map.getCenter().lat, mpp = 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
        const target = 150 * mpp, pow = 10 ** Math.floor(Math.log10(target)), nice = [1, 2, 5, 10].map(x => x * pow).filter(x => x <= target).pop() || pow;
        const sw = nice / mpp, sx = M + W - sw - 10, sy = TOP + H + 50;
        g.fillStyle = '#0f172a'; g.fillRect(sx, sy, sw / 2, 6); g.strokeStyle = '#0f172a'; g.strokeRect(sx, sy, sw, 6);
        g.font = "600 10px Consolas, monospace"; g.textAlign = 'center';
        g.fillText('0', sx, sy + 20); g.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, sx + sw, sy + 20);
        g.fillText(`Tỉ lệ ≈ 1:${fmtInt(mpp * 96 / 0.0254)}`, sx + sw / 2, sy - 8);
    }
    g.textAlign = 'left'; g.fillStyle = '#64748b'; g.font = "500 10px 'Be Vietnam Pro', sans-serif";
    g.fillText(`Nguồn: Landsat 8/9 (Google Earth Engine) · lưu trữ COG + PostgreSQL/PostGIS · ranh giới 168 phường/xã TP.HCM · WGS 84 · GEO BIG DATA · ${new Date().toLocaleDateString('vi-VN')}`, M, TOP + H + BOT - 12);
    busy(false);
    cv.toBlob(b => { download(`BanDo_${S.idx}_${(CUR.c.ym || CUR.c.year || S.from + '_' + S.to)}.png`, b); toast('Đã xuất bản đồ PNG', 'ok'); }, 'image/png');
    Backend.log('Xuất bản đồ PNG');
}

// ---------- Gắn sự kiện ----------
function bindUi() {
    $$('#idxSeg button').forEach(b => b.onclick = () => setIndex(b.dataset.idx));
    $$('#viewSeg button').forEach(b => b.onclick = () => setView(b.dataset.view));
    $$('#layerSeg button').forEach(b => b.onclick = () => setLayer(b.dataset.layer));
    $$('#modeSeg button').forEach(b => b.onclick = () => { stop(); setMode(b.dataset.mode); });
    $$('#rTabs button').forEach(b => b.onclick = () => setTab(b.dataset.tab));
    $('#baseSel').onchange = e => { S.basemap = e.target.value; addBasemap(S.basemap); };
    $('#fromSel').onchange = onRangeChange; $('#toSel').onchange = onRangeChange;
    $('#obsOnly').onchange = e => setObsOnly(e.target.checked);
    $('#tlPlay').onclick = play;
    $('#tlPrev').onclick = () => { stop(); gotoFrame(S.frameI - 1); };
    $('#tlNext').onclick = () => { stop(); gotoFrame(S.frameI + 1); };
    $('#tlRange').oninput = e => { stop(); gotoFrame(+e.target.value, 300); };
    $('#speedSel').onchange = e => S.speed = +e.target.value;
    $('#loopChk').onchange = e => S.loop = e.target.checked;
    $('#onlyMatch').onchange = e => { S.onlyMatch = e.target.checked; renderRank(); };
    $$('#rankHead button').forEach(b => b.onclick = () => {
        const s = b.dataset.sort;
        if (S.sortBy === s) S.sortDir = S.sortDir === 'desc' ? 'asc' : 'desc';
        else { S.sortBy = s; S.sortDir = CFG[s].order; }
        renderRank();
    });
    $('#rankList').onclick = e => { const r = e.target.closest('.rank-row'); if (r) selectWard(+r.dataset.i); };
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
    $('#btnCsv').onclick = exportCsv; $('#btnGeo').onclick = exportGeo;
    $('#btnHome').onclick = () => flyHome();
    $('#btnQuery').onclick = () => setPicking(!S.picking);
    $('#btnGrid').onclick = () => { S.grid = !S.grid; $('#btnGrid').classList.toggle('on', S.grid); drawGrid(); };
    $('#btnExport').onclick = exportMapPng;
    $('#btnTour').onclick = tour;
    $('#north').onclick = () => map.easeTo({ bearing: 0, duration: 800 });
    $('#toggleLeft').onclick = () => {
        const L = $('#layout');
        if (window.innerWidth <= 780) L.classList.toggle('show-left'); else L.classList.toggle('no-left');
        $('#toggleLeft i').className = `fa-solid fa-chevron-${L.classList.contains('no-left') ? 'right' : 'left'}`;
    };
    $('#toggleRight').onclick = () => {
        const L = $('#layout');
        if (window.innerWidth <= 1100) L.classList.toggle('show-right'); else L.classList.toggle('no-right');
        $('#toggleRight i').className = `fa-solid fa-chevron-${L.classList.contains('no-right') ? 'left' : 'right'}`;
    };
    $('#btnAdmin').onclick = () => openAdmin();
    $('#admClose').onclick = () => $('#adminModal').hidden = true;
    $('#adminModal').onclick = e => { if (e.target.id === 'adminModal') $('#adminModal').hidden = true; };
    $$('#admNav button').forEach(b => b.onclick = () => showAdminPage(b.dataset.p));
    $('#btnArch').onclick = () => openArch();
    $('#archClose').onclick = () => $('#archModal').hidden = true;
    $('#archModal').onclick = e => { if (e.target.id === 'archModal') $('#archModal').hidden = true; };
    $$('#archNav button').forEach(b => b.onclick = () => showArchPage(b.dataset.p));
    $('#btnLogout').onclick = async () => { Backend.log('Đăng xuất'); await Backend.logout(); location.reload(); };
    new ResizeObserver(() => { map.resize(); scheduleGrid(); if (CUR) buildFrames(true); }).observe($('#mapwrap'));
    document.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            if (!$('#adminModal').hidden || !$('#archModal').hidden) { $('#adminModal').hidden = true; $('#archModal').hidden = true; return; }
            if (S.picking) { setPicking(false); return; }
        }
        if (!CUR || ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
        if (!$('#adminModal').hidden || !$('#archModal').hidden) return;
        if (e.code === 'Space') { e.preventDefault(); play(); }
        else if (e.key === 'ArrowRight') { stop(); gotoFrame(S.frameI + 1); }
        else if (e.key === 'ArrowLeft') { stop(); gotoFrame(S.frameI - 1); }
        else if (e.key === 'Escape') selectWard(null);
    });
    document.addEventListener('mousedown', e => { if (comboOpen && !e.target.closest('#searchWrap')) closeCombo(); });
}

// ---------- Khởi động ----------
function setProgress(p, t) {
    if (!$('#progFill')) return;
    $('#progFill').style.width = p + '%';
    if (t) $('#progText').textContent = t;
}
function splitTitle() {
    const h = $('#spTitle'), chars = [...h.textContent];
    const stops = ['#1d4ed8', '#059669', '#ea580c'].map(hexToRgb);
    h.innerHTML = chars.map((ch, i) => {
        const t = i / Math.max(1, chars.length - 1) * 2, j = Math.min(1, Math.floor(t));
        return `<span style="animation-delay:${i * 40}ms;color:${rgbStr(mix(stops[j], stops[j + 1], t - j).map(Math.round))}">${ch === ' ' ? '&nbsp;' : ch}</span>`;
    }).join('');
}
function renderModeBadge() {
    const on = Backend.online;
    $('#modeBadge').innerHTML = `<span class="dot ${on ? 'on' : ''}"></span><span>${on ? 'Kết nối máy chủ PostgreSQL/PostGIS' : 'Chế độ offline – tài khoản lưu trên trình duyệt này'}</span>`;
    $('#srcDot').classList.toggle('on', on);
    $('#btnArch').title = on ? 'Kiến trúc lưu trữ & API (đang kết nối PostgreSQL/PostGIS)' : 'Kiến trúc lưu trữ & API (chế độ offline)';
}
function applyRole() {
    document.body.dataset.role = USER.role;
    $('#whoName').textContent = USER.name;
    $('#whoRole').textContent = USER.role === 'admin' ? 'QUẢN TRỊ VIÊN' : 'NGƯỜI DÙNG';
    $('#avatar').textContent = USER.name.split(/\s+/).filter(Boolean).map(w => w[0]).slice(-2).join('').toUpperCase() || '?';
}

function showAuth() {
    return new Promise(resolve => {
        const card = $('#authCard');
        card.hidden = false;
        const tab = t => {
            $$('#authTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
            $('#loginForm').hidden = t !== 'login'; $('#regForm').hidden = t !== 'register';
            (t === 'login' ? $('#lgUser') : $('#rgName')).focus();
        };
        $$('#authTabs button').forEach(b => b.onclick = () => tab(b.dataset.tab));
        $('#toRegister').onclick = e => { e.preventDefault(); tab('register'); };
        const fail = (errEl, msg) => { errEl.textContent = msg; card.classList.remove('shake'); void card.offsetWidth; card.classList.add('shake'); };
        const busyBtn = (form, on) => { const b = $('button[type=submit]', form); b.disabled = on; b.style.opacity = on ? .7 : ''; };
        $('#lgUser').focus();
        $('#btnDemo').onclick = () => { $('#lgUser').value = 'nguoidung'; $('#lgPass').value = '123456'; $('#loginForm').requestSubmit(); };
        $('#loginForm').onsubmit = async e => {
            e.preventDefault();
            const u = $('#lgUser').value.trim(), p = $('#lgPass').value;
            if (!u || !p) return fail($('#lgErr'), 'Vui lòng nhập tên đăng nhập và mật khẩu');
            busyBtn(e.target, true);
            try { resolve(await Backend.login(u, p, $('#lgRemember').checked)); }
            catch (err) { fail($('#lgErr'), err.message); }
            finally { busyBtn(e.target, false); }
        };
        $('#regForm').onsubmit = async e => {
            e.preventDefault();
            const name = $('#rgName').value.trim(), u = $('#rgUser').value.trim(), p = $('#rgPass').value, p2 = $('#rgPass2').value;
            const err = validateNewUser(u, name, p, p2);
            if (err) return fail($('#rgErr'), err);
            busyBtn(e.target, true);
            try {
                const user = await Backend.register(u, name, p);
                toast(`Đã tạo tài khoản <b>${esc(u)}</b>`, 'ok');
                resolve(user);
            } catch (er) { fail($('#rgErr'), er.message); }
            finally { busyBtn(e.target, false); }
        };
    });
}

async function enterApp() {
    applyRole();
    // màn hình thấp: thu gọn thẻ ngưỡng để danh sách xếp hạng có đủ chỗ (bấm tiêu đề để mở)
    if (window.innerHeight < 860) $('#secFilter').open = false;
    buildThresholds();
    buildFrames(false);
    computeAll();
    renderLegend(); renderTitle(); renderRank(); renderTimelineNow(); renderResultChip(); renderRight();
    document.body.classList.add('enter');
    $('#splash').classList.add('out');
    setTimeout(() => $('#splash').remove(), 1000);
    map.jumpTo({ center: [106.9, 12.4], zoom: 5.4, pitch: 0, bearing: 0 });
    await sleep(350);
    const cam = map.cameraForBounds(HOME_BOUNDS, { padding: { top: 80, bottom: 50, left: 40, right: 80 } });
    map.flyTo({ ...cam, duration: 3000, curve: 1.5, essential: true });
    setTimeout(() => { updateWardStyle(1200, true); updatePixels(); }, 1300);
    toast(`Xin chào ${esc(USER.name)}! ${isAdmin() ? 'Bạn có toàn quyền quản trị.' : 'Bạn đang ở chế độ xem & thống kê.'}`, 'ok', 4200);
}

async function boot() {
    splitTitle();
    bindUi();
    bindSearch();
    setProgress(5, 'Đang kết nối máy chủ…');
    await Backend.detect();
    renderModeBadge();
    setProgress(10, Backend.online ? 'Đã kết nối PostgreSQL/PostGIS' : 'Chế độ offline: dữ liệu tĩnh');
    try {
        const [d] = await Promise.all([Backend.loadData(setProgress), mapLoaded]);
        applyData(d.bundle, d.wards);
        PROVINCE = d.province;
        setProgress(80, 'Đang dựng bản đồ…');
        setupLayers();
        setProgress(100, 'Sẵn sàng!');
    } catch (e) {
        console.error(e);
        $('#progBar').style.display = 'none';
        $('#progText').innerHTML = `<div class="login" style="text-align:left"><h3 style="color:var(--bad);margin:0 0 6px"><i class="fa-solid fa-triangle-exclamation"></i> Không tải được dữ liệu</h3>
            <p style="color:var(--muted);font-size:12px;margin:0 0 8px">${esc(e.message)}</p><ol style="font-size:12px;line-height:1.7;padding-left:18px;margin:0">
            <li>Chạy <b>chay_webgis.bat</b> rồi mở <b>http://127.0.0.1:8000</b> (không mở trực tiếp file HTML).</li>
            <li>Nếu chưa có dữ liệu: <b>python -m backend.pipeline all --input "D:/data tiff"</b>.</li></ol></div>`;
        return;
    }
    USER = await Backend.restore();
    if (!USER) {
        await sleep(250);
        $('#progBar').style.display = 'none'; $('#progText').style.display = 'none';
        USER = await showAuth();
    } else await sleep(400);
    enterApp();
}
boot();
