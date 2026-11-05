/* =====================================================================
   BẢNG QUẢN TRỊ (admin) + CỬA SỔ KIẾN TRÚC & API (mọi người dùng)
   ===================================================================== */
const fmtBytes = b => b == null ? '–' : b >= 1073741824 ? fmtNum(b / 1073741824, 2) + ' GB' : b >= 1048576 ? fmtNum(b / 1048576, 1) + ' MB' : fmtNum(b / 1024, 0) + ' KB';
const monthOpts = sel => ALL_MONTHS.map(m => `<option value="${m}" ${m === sel ? 'selected' : ''}>${ymLabel(m)}</option>`).join('');
const idxOpts = sel => IDX.map(k => `<option ${k === sel ? 'selected' : ''}>${k}</option>`).join('');
const needServer = what => `<div class="box" style="background:#fffbeb;border-color:#fde68a"><h5><i class="fa-solid fa-plug-circle-xmark" style="color:#d97706"></i> Cần máy chủ API</h5>
    <p style="margin:0;font-size:12px;line-height:1.6">${what} chạy trên máy chủ FastAPI + PostgreSQL/PostGIS. Hãy chạy <code class="k">chay_webgis.bat</code> rồi mở <code class="k">http://127.0.0.1:8000</code>.
    Trang hiện đang ở <b>chế độ offline</b> (đọc bản chụp dữ liệu tĩnh trong thư mục <code class="k">data/</code>).</p></div>`;

// =====================================================================
// QUẢN TRỊ
// =====================================================================
function openAdmin(p = 'data') {
    if (!requireAdmin('mở bảng quản trị')) return;
    $('#adminModal').hidden = false;
    showAdminPage(p);
}
async function showAdminPage(p) {
    if (!isAdmin()) return;
    $$('#admNav button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
    const el = $('#admMain');
    const pages = { data: admData, tool: admTool, style: admStyle, users: admUsers, log: admLog };
    el.innerHTML = '<div class="empty"><i class="fa-solid fa-circle-notch fa-spin"></i>Đang tải…</div>';
    try { el.innerHTML = await pages[p](); }
    catch (e) { el.innerHTML = `<div class="empty" style="color:var(--bad)"><i class="fa-solid fa-triangle-exclamation"></i>${esc(e.message)}</div>`; return; }
    el.firstElementChild?.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'ease-out' });
    bindAdmin(p);
}

function catalogRows() {
    return IDX.map(k => {
        const ms = DATA.indices[k].months || [], fill = ms.filter(m => isFilled(k, m)).length;
        return `<tr><td><b class="tag ${k}">${k}</b></td><td class="r">${ms.length}</td><td class="r">${ms.length - fill}</td><td class="r">${fill}</td>
            <td>${ms.length ? ymLabel(ms[0]) : '–'} → ${ms.length ? ymLabel(ms[ms.length - 1]) : '–'}</td></tr>`;
    }).join('');
}
function validationTable() {
    const v = DATA.validation || {};
    if (!Object.keys(v).length) return '<p class="d" style="margin:0">Chưa có kết quả kiểm định.</p>';
    const tauTxt = r => r.tau_inf ? 'τ = ∞' : (r.tau != null ? `τ = ${String(r.tau).replace('.', ',')} tháng` : '');
    const name = { clim_anom: r => `Khí hậu tháng + dị thường suy giảm (${tauTxt(r)})`, linear: () => 'Nội suy tuyến tính theo thời gian', clim: () => 'Khí hậu tháng (TB cùng tháng các năm)' };
    let rows = '';
    for (const k of IDX) for (const m of ['clim_anom', 'linear', 'clim']) {
        const r = v[k]?.[m]; if (!r) continue;
        const d = k === 'LST' ? 2 : 3;
        rows += `<tr ${r.selected ? 'style="font-weight:700;background:#f0fdf4"' : ''}><td><span class="tag ${k}">${k}</span></td><td>${name[m](r)}${r.selected ? ' <span class="badge obs">đang dùng</span>' : ''}</td><td class="r mono">${r.mae.toFixed(d)}</td><td class="r mono">${r.rmse.toFixed(d)}</td><td class="r mono">${r.r != null ? r.r.toFixed(3) : '–'}</td><td class="r">${fmtInt(r.n)}</td></tr>`;
    }
    return `<table class="tbl"><tr><th>Chỉ số</th><th>Phương pháp</th><th class="r">MAE</th><th class="r">RMSE</th><th class="r">r</th><th class="r">Số mẫu</th></tr>${rows}</table>
        <p style="font-size:11px;color:var(--muted);margin:6px 0 0;line-height:1.5">Kiểm định chéo 4-fold: lần lượt giấu ¼ số tháng ảnh thật, nội suy lại từ phần còn lại rồi so sánh từng pixel 30 m.
        Mỗi chỉ số dùng phương pháp có RMSE nhỏ nhất. Sai số theo trung bình phường/xã nhỏ hơn sai số từng pixel.</p>`;
}

async function admData() {
    return `<div><h3>Dữ liệu ảnh vệ tinh</h3><p class="d">Nguồn: ${esc(DATA.source || '–')} · cập nhật ${esc(DATA.generated || '–')} · ${N} phường/xã</p>
        <div class="box"><h5><i class="fa-solid fa-database" style="color:#2563eb"></i> Danh mục ảnh theo tháng</h5>
            <table class="tbl"><tr><th>Chỉ số</th><th class="r">Tổng tháng</th><th class="r">Ảnh thật</th><th class="r">Nội suy</th><th>Khoảng thời gian</th></tr>${catalogRows()}</table></div>
        <div class="box"><h5><i class="fa-solid fa-scale-balanced" style="color:#7c3aed"></i> Độ tin cậy của tháng nội suy</h5>${validationTable()}</div>
        <div class="box"><h5><i class="fa-solid fa-gears" style="color:#059669"></i> Xử lý lại dữ liệu (GeoTIFF → COG → nội suy → PostGIS → web)</h5>
            ${Backend.online ? `<p style="font-size:12px;margin:0 0 8px;line-height:1.6">Chép ảnh GEE mới (tên <code class="k">LST_HCMC_YYYY_MM.tif</code>, <code class="k">NDVI_HCMC_YYYY_MM.tif</code>, <code class="k">TDVI_HCMC_YYYY_MM.tif</code>) vào thư mục nguồn rồi bấm xử lý. Ảnh thật mới sẽ tự thay thế tháng nội suy tương ứng.</p>
            <div class="field-row" style="grid-template-columns:1fr auto;align-items:end"><div><span class="lbl">Thư mục ảnh GeoTIFF</span><input class="inp" id="admInput" value="D:/data tiff"></div>
                <label class="mini-toggle" style="margin-bottom:8px"><input type="checkbox" id="admForce"> Làm lại toàn bộ</label></div>
            <button class="btn primary" id="admRebuild" style="margin-top:8px"><i class="fa-solid fa-gears"></i> Xử lý dữ liệu</button>
            <pre class="log" id="admRebuildLog" hidden></pre>`
            : `<p style="font-size:12px;margin:0;line-height:1.7">Chế độ offline: chạy trên máy có PostgreSQL<br><code class="k">python -m backend.pipeline all --input "D:/data tiff"</code></p>`}
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
                <button class="btn" id="admReload"><i class="fa-solid fa-rotate-right"></i> Tải lại dữ liệu</button>
                ${Backend.online ? '' : '<label class="btn"><i class="fa-solid fa-file-import"></i> Nạp file du_lieu_phuong.json<input type="file" id="admJson" accept=".json" hidden></label>'}
            </div></div></div>`;
}
async function admTool() {
    return `<div><h3>Tính chỉ số từ ảnh .tif</h3><p class="d">Tải ảnh .tif nhiều kênh (Red, NIR, Thermal) để tính NDVI, LST, TVDI và xuất Excel.</p>
        ${Backend.online ? `<div class="box"><input type="file" id="imageFile" accept=".tif,.tiff" class="inp">
            <button class="btn primary" id="submitBtn" style="margin-top:10px"><i class="fa-solid fa-file-excel"></i> Xuất kết quả Excel</button>
            <div id="uploadStatus" style="margin-top:8px;font-size:12px;font-weight:600"></div></div>` : needServer('Công cụ tính chỉ số')}</div>`;
}
async function admStyle() {
    return `<div><h3>Thang màu &amp; dải giá trị</h3><p class="d">Mặc định theo thang màu GEE (LST 25–45 °C, NDVI −0.2–1). Lưu trên trình duyệt này.</p>
        ${IDX.map(k => `<div class="box"><h5><span class="tag ${k}">${k}</span> ${CFG[k].desc}</h5>
            <div class="field-row"><div><span class="lbl">Giá trị nhỏ nhất</span><input class="inp" type="number" step="0.01" data-f="min" data-k="${k}" value="${CFG[k].min}"></div>
            <div><span class="lbl">Giá trị lớn nhất</span><input class="inp" type="number" step="0.01" data-f="max" data-k="${k}" value="${CFG[k].max}"></div></div>
            <span class="lbl" style="margin-top:8px">Bảng màu (mã HEX, cách nhau dấu phẩy)</span>
            <textarea class="inp" rows="2" data-f="palette" data-k="${k}">${CFG[k].palette.map(p => `"${p}"`).join(', ')}</textarea>
            <div class="pal-prev" data-prev="${k}" style="background:${gradientCss(k)}"></div></div>`).join('')}
        <div style="display:flex;gap:8px"><button class="btn primary" id="admSaveStyle"><i class="fa-solid fa-floppy-disk"></i> Lưu &amp; áp dụng</button><button class="btn" id="admResetStyle"><i class="fa-solid fa-arrow-rotate-left"></i> Khôi phục mặc định</button></div></div>`;
}
async function admUsers() {
    const us = await Backend.users();
    return `<div><h3>Tài khoản</h3><p class="d">Quản trị viên: toàn quyền. Người dùng (kể cả tự đăng ký): xem bản đồ, xếp hạng, thống kê, xuất báo cáo.
        ${Backend.online ? 'Lưu trong bảng <code class="k">app_user</code> (PostgreSQL), mật khẩu băm PBKDF2.' : 'Chế độ offline: lưu trên trình duyệt này.'}</p>
        <div class="box"><table class="tbl"><tr><th>Tài khoản</th><th>Họ tên</th><th>Vai trò</th><th>Tạo lúc</th><th>Đăng nhập gần nhất</th><th class="r">Thao tác</th></tr>
        ${us.map(x => `<tr><td><b>${esc(x.u)}</b></td><td>${esc(x.name)}</td><td><span class="badge ${x.role}">${x.role === 'admin' ? 'Quản trị' : 'Người dùng'}</span></td>
            <td style="font-size:11px">${esc(x.created || '–')}</td><td style="font-size:11px">${esc(x.last_login || '–')}</td>
            <td class="r" style="white-space:nowrap"><button class="btn" data-pw="${esc(x.u)}" title="Đổi mật khẩu"><i class="fa-solid fa-key"></i></button> <button class="btn danger" data-del="${esc(x.u)}" title="Xoá" ${x.u === USER.u ? 'disabled' : ''}><i class="fa-solid fa-trash"></i></button></td></tr>`).join('')}</table>
        <div id="pwBox"></div></div>
        <div class="box"><h5><i class="fa-solid fa-user-plus" style="color:#2563eb"></i> Thêm tài khoản</h5>
            <div class="field-row"><input class="inp" id="nuU" placeholder="Tên đăng nhập"><input class="inp" id="nuN" placeholder="Họ tên"></div>
            <div class="field-row" style="margin-top:8px"><input class="inp" id="nuP" type="password" placeholder="Mật khẩu (≥ 6 ký tự)"><select class="inp" id="nuR"><option value="user">Người dùng (chỉ xem)</option><option value="admin">Quản trị viên</option></select></div>
            <button class="btn primary" id="nuAdd" style="margin-top:10px"><i class="fa-solid fa-plus"></i> Thêm</button></div></div>`;
}
async function admLog() {
    const l = await Backend.logs();
    return `<div><h3>Nhật ký hoạt động</h3><p class="d">300 thao tác gần nhất${Backend.online ? ' (bảng activity_log)' : ' trên trình duyệt này'}.</p>
        <div class="box"><table class="tbl"><tr><th>Thời gian</th><th>Tài khoản</th><th>Thao tác</th></tr>
        ${l.map(x => `<tr><td class="mono" style="white-space:nowrap">${new Date(x.t).toLocaleString('vi-VN')}</td><td>${esc(x.u)}</td><td>${esc(x.a)}</td></tr>`).join('') || '<tr><td colspan="3">Chưa có</td></tr>'}</table></div>
        <button class="btn danger" id="admClearLog"><i class="fa-solid fa-broom"></i> Xoá nhật ký</button></div>`;
}

async function reloadData() {
    PERF.bytes = 0;
    const d = await Backend.loadData();
    applyData(d.bundle, d.wards);
    map.getSource('wards').setData(WARDS);
    if (D3.overlay) D3.build();
    buildFrames(true);
    refresh({ wave: true, dur: 900 });
}

let rebuildPoll = 0;
function bindAdmin(p) {
    if (p === 'data') {
        $('#admReload').onclick = async () => {
            try { await reloadData(); toast('Đã tải lại dữ liệu', 'ok'); Backend.log('Tải lại dữ liệu'); showAdminPage('data'); }
            catch (e) { toast('Lỗi tải dữ liệu: ' + esc(e.message), 'err'); }
        };
        if ($('#admJson')) $('#admJson').onchange = async e => {
            const f = e.target.files[0]; if (!f) return;
            try { applyData(JSON.parse(await f.text()), null); buildFrames(true); refresh({ wave: true, dur: 900 }); toast(`Đã nạp ${esc(f.name)}`, 'ok'); Backend.log('Nạp file dữ liệu ' + f.name); showAdminPage('data'); }
            catch (err) { toast('File không hợp lệ: ' + esc(err.message), 'err'); }
        };
        if ($('#admRebuild')) $('#admRebuild').onclick = async () => {
            const btn = $('#admRebuild'), log = $('#admRebuildLog');
            btn.disabled = true; log.hidden = false; log.textContent = 'Đang gửi yêu cầu…';
            try {
                await Backend.req('POST', 'api/admin/rebuild', { input: $('#admInput').value.trim(), force: $('#admForce').checked });
                clearInterval(rebuildPoll);
                rebuildPoll = setInterval(async () => {
                    try {
                        const st = await Backend.req('GET', 'api/admin/rebuild');
                        if (!$('#admRebuildLog')) { clearInterval(rebuildPoll); return; }
                        log.textContent = st.log.join('\n') || 'Đang xử lý…';
                        log.scrollTop = log.scrollHeight;
                        if (!st.running) {
                            clearInterval(rebuildPoll); btn.disabled = false;
                            if (st.error) toast('Xử lý dữ liệu lỗi: ' + esc(st.error), 'err', 6000);
                            else { toast('Đã xử lý xong dữ liệu', 'ok'); await reloadData(); }
                        }
                    } catch (e) { clearInterval(rebuildPoll); btn.disabled = false; log.textContent += '\nLỗi: ' + e.message; }
                }, 1500);
            } catch (e) { log.textContent = 'Lỗi: ' + e.message; btn.disabled = false; }
        };
    }
    if (p === 'tool' && $('#submitBtn')) $('#submitBtn').onclick = calculateIndices;
    if (p === 'style') {
        $$('#admMain textarea[data-k]').forEach(t => t.oninput = () => {
            const pal = (t.value.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []);
            if (pal.length >= 2) $(`#admMain [data-prev="${t.dataset.k}"]`).style.background = `linear-gradient(to right, ${pal.join(',')})`;
        });
        $('#admSaveStyle').onclick = () => {
            const save = {};
            for (const k of IDX) {
                const mn = parseFloat($(`#admMain [data-k="${k}"][data-f="min"]`).value), mx = parseFloat($(`#admMain [data-k="${k}"][data-f="max"]`).value);
                const pal = ($(`#admMain textarea[data-k="${k}"]`).value.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || []).map(h => '#' + hexToRgb(h).map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase());
                if (!(mx > mn) || pal.length < 2) { toast(`${k}: dải giá trị hoặc bảng màu không hợp lệ`, 'err'); return; }
                save[k] = { min: mn, max: mx, palette: pal };
            }
            store.set(CFG_KEY, save);
            CFG = loadCfg(); rebuildPalettes(); pxCache.clear(); refresh({ dur: 700 }); toast('Đã áp dụng thang màu mới', 'ok'); Backend.log('Đổi thang màu');
        };
        $('#admResetStyle').onclick = () => { store.del(CFG_KEY); CFG = loadCfg(); rebuildPalettes(); pxCache.clear(); refresh({ dur: 700 }); showAdminPage('style'); toast('Đã khôi phục thang màu mặc định', 'ok'); Backend.log('Khôi phục thang màu'); };
    }
    if (p === 'users') {
        $('#nuAdd').onclick = async () => {
            const u = $('#nuU').value.trim(), n = $('#nuN').value.trim() || u, pw = $('#nuP').value, r = $('#nuR').value;
            const err = validateNewUser(u, n, pw);
            if (err) return toast(err, 'err');
            try { await Backend.addUser(u, n, pw, r); toast('Đã thêm tài khoản ' + esc(u), 'ok'); showAdminPage('users'); }
            catch (e) { toast(esc(e.message), 'err'); }
        };
        $$('#admMain [data-del]').forEach(b => b.onclick = async () => {
            const u = b.dataset.del;
            if (b.dataset.confirm !== '1') { b.dataset.confirm = '1'; b.innerHTML = 'Xoá?'; setTimeout(() => { b.dataset.confirm = ''; b.innerHTML = '<i class="fa-solid fa-trash"></i>'; }, 3000); return; }
            try { await Backend.deleteUser(u); toast('Đã xoá ' + esc(u), 'ok'); showAdminPage('users'); }
            catch (e) { toast(esc(e.message), 'err'); }
        });
        $$('#admMain [data-pw]').forEach(b => b.onclick = () => {
            const u = b.dataset.pw;
            $('#pwBox').innerHTML = `<div style="display:flex;gap:8px;margin-top:12px"><input class="inp" id="pwNew" type="password" placeholder="Mật khẩu mới cho ${esc(u)}"><button class="btn primary" id="pwSave">Đổi</button></div>`;
            $('#pwNew').focus();
            $('#pwSave').onclick = async () => {
                const pw = $('#pwNew').value; if (pw.length < 6) return toast('Mật khẩu tối thiểu 6 ký tự', 'err');
                try { await Backend.setPassword(u, pw); toast('Đã đổi mật khẩu ' + esc(u), 'ok'); $('#pwBox').innerHTML = ''; }
                catch (e) { toast(esc(e.message), 'err'); }
            };
        });
    }
    if (p === 'log') $('#admClearLog').onclick = async () => { try { await Backend.clearLogs(); showAdminPage('log'); } catch (e) { toast(esc(e.message), 'err'); } };
}

async function calculateIndices() {
    const fileInput = $('#imageFile'), btn = $('#submitBtn'), st = $('#uploadStatus');
    if (!fileInput.files.length) { st.textContent = 'Vui lòng chọn một file .tif trước!'; st.style.color = 'var(--bad)'; return; }
    const fd = new FormData(); fd.append('file', fileInput.files[0]);
    st.textContent = 'Đang xử lý…'; st.style.color = 'var(--accent)'; btn.disabled = true;
    try {
        const r = await Backend.req('POST', 'api/tools/calculate', undefined, { form: fd, raw: true });
        download('KetQua_ChiSoVienTham.xlsx', await r.blob());
        st.textContent = 'Thành công! File Excel đã được tải xuống.'; st.style.color = 'var(--ok)';
    } catch (e) { st.textContent = 'Lỗi: ' + e.message; st.style.color = 'var(--bad)'; }
    finally { btn.disabled = false; }
}

// =====================================================================
// KIẾN TRÚC & API
// =====================================================================
let SYS = null;
function openArch(p = 'overview') {
    $('#archModal').hidden = false;
    showArchPage(p);
}
async function loadSys(force) {
    if (!Backend.online) return null;
    if (!SYS || force) SYS = await Backend.req('GET', 'api/system/summary');
    return SYS;
}
async function showArchPage(p) {
    $$('#archNav button').forEach(b => b.classList.toggle('on', b.dataset.p === p));
    const el = $('#archMain');
    el.innerHTML = '<div class="empty"><i class="fa-solid fa-circle-notch fa-spin"></i>Đang tải…</div>';
    try {
        const s = await loadSys();
        el.innerHTML = ({ overview: archOverview, query: archQuery, db: archDb, perf: archPerf })[p](s);
    } catch (e) { el.innerHTML = `<div class="empty" style="color:var(--bad)"><i class="fa-solid fa-triangle-exclamation"></i>${esc(e.message)}</div>`; return; }
    el.firstElementChild?.animate([{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], { duration: 350, easing: 'ease-out' });
    bindArch(p);
}

function archOverview(s) {
    const tot = IDX.reduce((a, k) => a + (DATA.indices[k].months || []).length, 0);
    const fill = IDX.reduce((a, k) => a + (DATA.indices[k].months || []).filter(m => isFilled(k, m)).length, 0);
    const cogBytes = s ? Object.entries(s.object_store.groups).filter(([g]) => g.startsWith('cog')).reduce((a, [, v]) => a + v.bytes, 0) : null;
    const c = s?.counts;
    const pix = s ? 4609 * 4386 : null;
    const v = DATA.validation || {};
    const node = (col, icon, h, sub, items) => `<div class="node"><div class="ic" style="background:${col}"><i class="fa-solid ${icon}"></i></div><h6>${h}</h6><p>${sub}</p><ul>${items.map(x => `<li>${x}</li>`).join('')}</ul></div>`;
    return `<div><h3>Kiến trúc lưu trữ &amp; truy vấn dữ liệu lớn viễn thám</h3>
        <p class="d">${Backend.online ? '<span style="color:var(--ok);font-weight:700">● Đang chạy qua máy chủ API + PostgreSQL/PostGIS</span>' : '<span style="color:var(--warn);font-weight:700">● Chế độ offline</span> – hiển thị bản chụp tĩnh; số liệu kiến trúc chỉ có khi chạy máy chủ API'}</p>
        <div class="arch">
            ${node('linear-gradient(135deg,#f97316,#ea580c)', 'fa-box-archive', 'Object Storage', `bucket <b>${s ? esc(s.object_store.bucket) : 'rs-data'}</b>`,
                [`<b>${tot}</b> ảnh GeoTIFF chuẩn <b>COG</b>`, 'khối 256×256, nén DEFLATE', 'kim tự tháp overview 2×…32×', s ? `dung lượng <b>${fmtBytes(cogBytes)}</b>` : 'HTTP Range Request'])}
            ${node('linear-gradient(135deg,#2563eb,#1d4ed8)', 'fa-database', 'PostgreSQL / PostGIS', 'metadata · vector · thống kê',
                [`<b>${c ? c.rasters : tot}</b> dòng <code>raster_metadata</code>`, `<b>${c ? fmtInt(c.ts_rows) : '–'}</b> dòng chuỗi thời gian`, `phân vùng theo năm (<b>${s ? s.partitions.length : 11}</b> bảng con)`, `chỉ mục không gian <b>GiST</b>`])}
            ${node('linear-gradient(135deg,#059669,#047857)', 'fa-bolt', 'API truy vấn (FastAPI)', 'REST · JSON / GeoJSON',
                ['toạ độ · vùng · thời gian', 'loại chỉ số · ngưỡng', 'tile XYZ từ COG', Backend.online ? '<a href="docs" target="_blank">Swagger /docs ↗</a>' : 'Swagger /docs'])}
            ${node('linear-gradient(135deg,#7c3aed,#6d28d9)', 'fa-map-location-dot', 'WebGIS', 'MapLibre GL · deck.gl',
                [`${N} phường/xã · 2D/3D`, 'xếp hạng, lọc ngưỡng', 'chuỗi thời gian, thống kê', 'xuất CSV/GeoJSON/PNG'])}
        </div>
        <div class="sub-h" style="margin-top:4px">Đặc điểm 5V của dữ liệu</div>
        <div class="v5">
            <div><b>Volume</b><span>${tot} ảnh × ${fmtNum((pix || 4609 * 4386) / 1e6, 1)} triệu pixel ≈ ${fmtNum((tot * 4609 * 4386) / 1e9, 1)} tỉ giá trị${cogBytes ? ` (${fmtBytes(cogBytes)})` : ''}</span></div>
            <div><b>Velocity</b><span>Ảnh mới theo tháng; nạp lại tự động, ảnh thật thay tháng nội suy</span></div>
            <div><b>Variety</b><span>Raster (COG) + vector (ranh giới) + chuỗi thời gian 3 chỉ số</span></div>
            <div><b>Veracity</b><span>${tot - fill} tháng ảnh thật, ${fill} tháng nội suy có gắn nhãn, kiểm định chéo 4-fold${(() => { const s = Object.values(v.NDVI || {}).find(x => x.selected); return s ? ` (NDVI r = ${s.r.toFixed(2)})` : ''; })()}</span></div>
            <div><b>Value</b><span>Xếp hạng nóng – khô hạn – thiếu cây xanh cho 168 phường/xã</span></div>
        </div>
        <div class="box" style="margin-bottom:0"><h5><i class="fa-solid fa-route" style="color:#059669"></i> Luồng một truy vấn</h5>
            <ol style="margin:0;padding-left:18px;font-size:12px;line-height:1.75">
                <li><b>PostGIS</b> lọc danh sách ảnh theo thời gian + loại chỉ số + không gian (<code class="k">ST_Intersects</code>, chỉ mục GiST, partition pruning).</li>
                <li><b>Object Storage</b>: chỉ đọc đúng khối pixel cần thiết trong ảnh COG (không tải cả file hàng chục MB).</li>
                <li><b>API</b> áp ngưỡng, thống kê và trả JSON/GeoJSON cho <b>WebGIS</b>.</li>
            </ol></div></div>`;
}

// ---------- Bảng điều khiển truy vấn API ----------
const QDEF = {
    point: { t: 'Toạ độ', i: 'fa-location-crosshairs' }, region: { t: 'Vùng', i: 'fa-draw-polygon' }, time: { t: 'Thời gian', i: 'fa-clock' },
    index: { t: 'Loại chỉ số', i: 'fa-layer-group' }, threshold: { t: 'Ngưỡng', i: 'fa-sliders' }
};
let qTab = 'point';
function archQuery() {
    if (!Backend.online) return `<div><h3>Truy vấn API</h3><p class="d">5 nhóm truy vấn theo đề tài.</p>${needServer('Các truy vấn')}</div>`;
    return `<div><h3>Truy vấn API</h3><p class="d">Gửi trực tiếp tới API, đo thời gian phản hồi. Xem đầy đủ tham số tại <a href="docs" target="_blank">Swagger /docs</a>.</p>
        <div class="qtabs" id="qTabs">${Object.entries(QDEF).map(([k, d]) => `<button data-q="${k}" class="${k === qTab ? 'on' : ''}"><i class="fa-solid ${d.i}"></i> ${d.t}</button>`).join('')}</div>
        <div class="box" id="qBox">${qForm(qTab)}</div><div class="qres" id="qRes"></div></div>`;
}
function qForm(t) {
    const fr = `<div><span class="lbl">Từ tháng</span><select class="inp" id="qFrom">${monthOpts(S.from)}</select></div><div><span class="lbl">Đến tháng</span><select class="inp" id="qTo">${monthOpts(S.to)}</select></div>`;
    const ix = `<div><span class="lbl">Chỉ số</span><select class="inp" id="qIdx">${idxOpts(S.idx)}</select></div>`;
    const wards = [...META].sort((a, b) => a.ten_xa.localeCompare(b.ten_xa, 'vi')).map(m => `<option value="${m.i}" ${m.i === S.selected ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    const c = map.getCenter();
    const run = `<div><button class="btn primary" id="qRun" style="width:100%"><i class="fa-solid fa-play"></i> Chạy</button></div>`;
    if (t === 'point') return `<div class="qform"><div><span class="lbl">Kinh độ</span><input class="inp" id="qLon" value="${c.lng.toFixed(4)}"></div><div><span class="lbl">Vĩ độ</span><input class="inp" id="qLat" value="${c.lat.toFixed(4)}"></div>${ix}${run}${fr}</div>`;
    if (t === 'region') return `<div class="qform"><div style="grid-column:span 2"><span class="lbl">Phường/xã</span><select class="inp" id="qWard">${wards}</select></div>${ix}<div><span class="lbl">Cách tính</span><select class="inp" id="qMethod"><option value="db">Bảng thống kê (PostgreSQL)</option><option value="cog">Đọc trực tiếp ảnh COG</option></select></div>${fr}${run}</div>`;
    if (t === 'time') return `<div class="qform">${ix}<div><span class="lbl">Gộp theo</span><select class="inp" id="qAgg"><option value="year">Năm</option><option value="month">Tháng</option></select></div><div style="grid-column:span 2"><span class="lbl">Phạm vi</span><select class="inp" id="qWard"><option value="">Toàn TP.HCM</option>${wards}</select></div>${fr}${run}</div>`;
    if (t === 'index') return `<div class="qform">${fr}<div></div>${run}</div>`;
    const cond = k => { const f = S.filters[k]; return `<div><span class="lbl"><label><input type="checkbox" id="qOn${k}" ${f.on ? 'checked' : ''}> ${k}</label></span><div style="display:flex;gap:4px"><select class="inp" id="qOp${k}" style="width:62px"><option value="gt" ${f.op === '>' ? 'selected' : ''}>&gt;</option><option value="lt" ${f.op === '<' ? 'selected' : ''}>&lt;</option></select><input class="inp" id="qVal${k}" value="${f.val}"></div></div>`; };
    return `<div class="qform">${IDX.map(cond).join('')}<div></div>${fr}${run}</div>`;
}
function qUrl(t) {
    const v = id => encodeURIComponent($('#' + id).value.trim());
    const rng = `from=${v('qFrom')}&to=${v('qTo')}&observed_only=${S.obsOnly}`;
    if (t === 'point') return `api/query/point?lon=${v('qLon')}&lat=${v('qLat')}&index=${v('qIdx')}&${rng}`;
    if (t === 'region') return `api/query/region?ward_id=${v('qWard')}&index=${v('qIdx')}&method=${v('qMethod')}&${rng}`;
    if (t === 'time') return `api/query/time?index=${v('qIdx')}&agg=${v('qAgg')}${$('#qWard').value !== '' ? '&ward_id=' + v('qWard') : ''}&${rng}`;
    if (t === 'index') return `api/query/index?${rng}`;
    const conds = IDX.filter(k => $('#qOn' + k).checked).map(k => `${k}=${$('#qOp' + k).value}:${encodeURIComponent($('#qVal' + k).value.trim())}`);
    return `api/query/threshold?${rng}${conds.length ? '&' + conds.join('&') : ''}`;
}
function qSummary(t, j) {
    const k = j.index;
    const row = (a, b) => `<tr><td>${a}</td><td class="r mono">${b}</td></tr>`;
    if (t === 'point') {
        if (!j.items?.length) return esc(j.message || 'Không có dữ liệu');
        return `Phường: <b>${esc(j.ward?.name || 'ngoài ranh giới')}</b> · ${j.stats.n}/${j.items.length} tháng có giá trị · TB <b>${fmtU(k, j.stats.mean)}</b> (min ${fmt(k, j.stats.min)}, max ${fmt(k, j.stats.max)})<br>
            PostGIS ${j.timing.db_ms} ms · đọc ${j.io.blocks_read} khối COG ${j.timing.cog_read_ms} ms · giải nén ${fmtNum(j.io.pixels_decoded / 1e6, 1)} triệu / ${fmtNum(j.io.pixels_full_read / 1e9, 2)} tỉ pixel
            <div style="margin-top:6px"><button class="btn" id="qShowPt"><i class="fa-solid fa-map-pin"></i> Hiện trên bản đồ</button></div>`;
    }
    if (t === 'region') {
        const vals = j.items.map(x => x.mean).filter(x => x != null);
        const avg = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : NaN;
        return `<b>${esc(j.ward.name)}</b> · ${j.items.length} tháng · TB ${fmtU(k, avg)} · cách tính: <b>${j.method === 'db' ? 'bảng time_series_stats' : 'đọc cửa sổ COG ' + (j.io?.window_px || []).join('×') + ' px thay vì ' + (j.io?.full_px || []).join('×')}</b>`;
    }
    if (t === 'time') return `<table class="tbl" style="margin-top:6px"><tr><th>Kỳ</th><th class="r">Giá trị TB</th><th class="r">Tháng (thật)</th></tr>${j.items.slice(0, 40).map(r => `<tr><td>${r.period}</td><td class="r mono">${fmt(k, r.value)}</td><td class="r">${r.months} (${r.observed_months})</td></tr>`).join('')}</table>`;
    if (t === 'index') return `<table class="tbl" style="margin-top:6px"><tr><th>Chỉ số</th><th class="r">Số tháng</th><th class="r">TB</th><th class="r">Thấp nhất (phường)</th><th class="r">Cao nhất (phường)</th><th class="r">SD</th></tr>${j.items.map(r => `<tr><td><b class="tag ${r.index_code}">${r.index_code}</b></td><td class="r">${r.months}</td><td class="r mono">${fmt(r.index_code, r.mean)}</td><td class="r mono">${fmt(r.index_code, r.ward_min)}</td><td class="r mono">${fmt(r.index_code, r.ward_max)}</td><td class="r mono">${fmt(r.index_code, r.sd)}</td></tr>`).join('')}</table>`;
    return `<b>${j.matched}</b>/${j.total} phường/xã thỏa ${Object.entries(j.conditions).map(([a, b]) => `${a} ${b.replace('gt:', '> ').replace('lt:', '< ').replace('gte:', '≥ ').replace('lte:', '≤ ')}`).join(' và ') || '(không điều kiện)'}
        <div style="margin:6px 0"><button class="btn" id="qApply"><i class="fa-solid fa-map"></i> Áp điều kiện lên bản đồ</button></div>
        <table class="tbl"><tr><th>Phường/xã</th><th class="r">LST</th><th class="r">NDVI</th><th class="r">TVDI</th></tr>${j.items.slice(0, 25).map(r => `<tr><td>${esc(r.loai + ' ' + r.ten_xa)}</td><td class="r mono">${fmt('LST', r.lst)}</td><td class="r mono">${fmt('NDVI', r.ndvi)}</td><td class="r mono">${fmt('TVDI', r.tvdi)}</td></tr>`).join('')}</table>
        ${j.items.length > 25 ? `<p style="font-size:11px;color:var(--muted)">… và ${j.items.length - 25} phường/xã khác</p>` : ''}`;
}
async function runQuery() {
    const url = qUrl(qTab), res = $('#qRes'), btn = $('#qRun');
    btn.disabled = true;
    res.innerHTML = '<div class="empty"><i class="fa-solid fa-circle-notch fa-spin"></i>Đang truy vấn…</div>';
    const t0 = performance.now();
    try {
        const j = await Backend.req('GET', url);
        const ms = performance.now() - t0;
        const json = JSON.stringify(j, null, 1);
        res.innerHTML = `<div class="sum"><span class="t"><i class="fa-solid fa-bolt"></i> ${ms.toFixed(0)} ms</span> (máy chủ: ${j.db_ms ?? j.timing?.total_ms ?? '–'} ms) · <a href="${esc(url)}" target="_blank" class="mono" style="font-size:11px">${esc(url)}</a><br>${qSummary(qTab, j)}</div>
            <details style="margin-top:8px"><summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--muted)">Xem JSON (${fmtBytes(json.length)})</summary><pre class="log">${esc(json.length > 6000 ? json.slice(0, 6000) + '\n…' : json)}</pre></details>`;
        $('#qShowPt') && ($('#qShowPt').onclick = () => { $('#archModal').hidden = true; map.easeTo({ center: [j.lon, j.lat], zoom: Math.max(map.getZoom(), 11.5), duration: 900 }); runPointQuery({ lng: j.lon, lat: j.lat }); });
        $('#qApply') && ($('#qApply').onclick = () => applyThresholdQuery(j));
        Backend.log(`Truy vấn API: ${QDEF[qTab].t}`);
    } catch (e) { res.innerHTML = `<div class="sum" style="color:var(--bad)"><i class="fa-solid fa-triangle-exclamation"></i> ${esc(e.message)}</div>`; }
    finally { btn.disabled = false; }
}
// đưa điều kiện của truy vấn ngưỡng (API) lên bản đồ để đối chiếu với lọc trên trình duyệt
function applyThresholdQuery(j) {
    for (const k of IDX) S.filters[k].on = false;
    for (const [k, c] of Object.entries(j.conditions)) {
        const [op, val] = c.split(':');
        Object.assign(S.filters[k], { on: true, op: op.startsWith('g') ? '>' : '<', val: parseFloat(val) });
    }
    S.from = j.from; S.to = j.to; $('#fromSel').value = j.from; $('#toSel').value = j.to;
    S.mode = 'period'; setModeButtons();
    buildThresholds(); buildFrames(false); refresh({ titleAnim: true });
    $('#archModal').hidden = true;
    toast(`Bản đồ: ${CUR.nMatch} phường/xã thỏa – API: ${j.matched}`, CUR.nMatch === j.matched ? 'ok' : 'info', 4500);
}

function archDb(s) {
    if (!s) return `<div><h3>CSDL PostgreSQL/PostGIS</h3>${needServer('Thông tin CSDL')}</div>`;
    const c = s.counts, pr = s.pruning_demo;
    return `<div><h3>CSDL PostgreSQL ${esc(c.pg_version)} + PostGIS ${esc(c.postgis)}</h3><p class="d">Dung lượng CSDL ${fmtBytes(c.db_bytes)} · mở bằng <b>pgAdmin 4</b>: Servers → PostgreSQL → Databases → <b>geobigdata</b> → Schemas → public → Tables</p>
        <div class="box"><h5><i class="fa-solid fa-table" style="color:#2563eb"></i> Bảng chính</h5><table class="tbl">
            <tr><th>Bảng</th><th>Vai trò</th><th class="r">Số dòng</th></tr>
            <tr><td><code class="k">raster_metadata</code></td><td>Danh mục ảnh COG: khoá đối tượng, hộp bao (geometry), CRS, overview, thống kê, nguồn thật/nội suy</td><td class="r">${fmtInt(c.rasters)}</td></tr>
            <tr><td><code class="k">time_series_stats</code></td><td>Chuỗi TB/độ lệch/độ phủ theo phường × tháng × chỉ số (phân vùng theo năm)</td><td class="r">${fmtInt(c.ts_rows)}</td></tr>
            <tr><td><code class="k">ward_boundary</code></td><td>Ranh giới 168 phường/xã (MultiPolygon, EPSG:4326) + dân số, diện tích</td><td class="r">${fmtInt(c.wards)}</td></tr>
            <tr><td><code class="k">app_user</code> · <code class="k">user_session</code> · <code class="k">activity_log</code></td><td>Tài khoản (PBKDF2), phiên đăng nhập, nhật ký</td><td class="r">${fmtInt(c.users)} tài khoản</td></tr>
            <tr><td><code class="k">gapfill_validation</code> · <code class="k">benchmark_result</code></td><td>Kiểm định nội suy · kết quả đo hiệu năng</td><td class="r">–</td></tr></table></div>
        <div class="box"><h5><i class="fa-solid fa-layer-group" style="color:#7c3aed"></i> Phân vùng theo thời gian (Declarative Partitioning)</h5>
            <p style="font-size:12px;margin:0 0 8px">Truy vấn <code class="k">${esc(pr.query)}</code> chỉ quét <b>${pr.partitions_scanned.length}/${pr.partitions_total}</b> phân vùng: ${pr.partitions_scanned.map(x => `<code class="k">${esc(x)}</code>`).join(' ')}</p>
            <table class="tbl"><tr><th>Phân vùng</th><th>Khoảng</th><th class="r">Số dòng</th><th class="r">Dung lượng</th></tr>
            ${s.partitions.map(p => `<tr><td class="mono">${esc(p.partition)}</td><td style="font-size:11px">${esc(p.bound.replace('FOR VALUES ', ''))}</td><td class="r">${fmtInt(p.rows)}</td><td class="r">${fmtBytes(p.bytes)}</td></tr>`).join('')}</table></div>
        <div class="box"><h5><i class="fa-solid fa-diagram-project" style="color:#059669"></i> Chỉ mục không gian GiST (R-Tree)</h5>
            ${s.spatial_indexes.map(x => `<div class="mono" style="font-size:11px;margin:3px 0">${esc(x.indexdef)}</div>`).join('')}</div>
        <div class="box" style="margin-bottom:0"><h5><i class="fa-solid fa-terminal" style="color:#0f172a"></i> Thử trong pgAdmin 4 (Query Tool)</h5>
<pre class="log">-- Phường có LST TB năm 2020 > 35 °C và NDVI < 0.3
SELECT w.loai || ' ' || w.ten_xa AS phuong, round(a.lst::numeric, 2) AS lst, round(a.ndvi::numeric, 3) AS ndvi
FROM fn_ward_period_avg('2020-01-01', '2020-12-01') a JOIN ward_boundary w USING (ward_id)
WHERE a.lst > 35 AND a.ndvi < 0.3 ORDER BY a.lst DESC;

-- Ảnh LST năm 2024 phủ một toạ độ (PostGIS + GiST)
SELECT to_char(acq_month, 'MM/YYYY'), source, object_key FROM raster_metadata
WHERE index_code = 'LST' AND acq_month BETWEEN '2024-01-01' AND '2024-12-01'
  AND ST_Intersects(footprint, ST_SetSRID(ST_Point(106.7009, 10.7769), 4326));</pre>
            <p style="font-size:11px;color:var(--muted);margin:6px 0 0">Thêm nhiều truy vấn mẫu trong file <code class="k">backend/truy_van_mau.sql</code>.</p></div></div>`;
}

let benchPoll = 0;
function archPerf(s) {
    const v = validationTable();
    if (!s) return `<div><h3>Hiệu năng</h3>${needServer('Đo hiệu năng')}<div class="box"><h5>Độ tin cậy tháng nội suy</h5>${v}</div></div>`;
    const by = {};
    for (const r of s.benchmark) (by[r.scenario] = by[r.scenario] || []).push(r);
    const blocks = Object.entries(by).sort().map(([sc, rows]) => {
        const mx = Math.max(...rows.map(r => r.avg_ms));
        return `<div class="box"><h5>${esc(sc)}</h5><table class="tbl"><tr><th>Phương pháp</th><th class="r">TB (ms)</th><th style="width:34%"></th><th class="r">RAM giải nén</th><th>Ghi chú</th></tr>
            ${rows.sort((a, b) => b.avg_ms - a.avg_ms).map(r => `<tr><td>${esc(r.method)}</td><td class="r mono"><b>${r.avg_ms.toLocaleString('vi-VN', { maximumFractionDigits: 1 })}</b></td>
            <td><div class="bar-cmp" style="width:${Math.max(1, r.avg_ms / mx * 100)}%"></div></td><td class="r">${r.bytes ? fmtBytes(r.bytes) : '–'}</td><td style="font-size:11px">${esc(r.notes || '')}</td></tr>`).join('')}</table></div>`;
    }).join('');
    return `<div><h3>Đánh giá hiệu năng</h3><p class="d">So sánh cách đọc file GeoTIFF truyền thống với kiến trúc COG + PostGIS (lần đo gần nhất${s.benchmark[0] ? ': ' + esc(s.benchmark[0].run_at) : ''}).</p>
        ${isAdmin() ? `<div style="margin-bottom:12px"><button class="btn primary" id="benchRun"><i class="fa-solid fa-gauge-high"></i> Chạy đo hiệu năng (~1–2 phút)</button><pre class="log" id="benchLog" hidden></pre></div>` : ''}
        ${blocks || '<div class="box"><p style="margin:0;font-size:12px">Chưa có kết quả đo. Quản trị viên bấm “Chạy đo hiệu năng” hoặc chạy <code class="k">python -m backend.benchmark</code>.</p></div>'}
        <div class="box"><h5><i class="fa-solid fa-scale-balanced" style="color:#7c3aed"></i> Độ tin cậy tháng nội suy</h5>${v}</div></div>`;
}

function bindArch(p) {
    if (p === 'query' && Backend.online) {
        $$('#qTabs button').forEach(b => b.onclick = () => { qTab = b.dataset.q; $$('#qTabs button').forEach(x => x.classList.toggle('on', x === b)); $('#qBox').innerHTML = qForm(qTab); $('#qRes').innerHTML = ''; $('#qRun').onclick = runQuery; });
        $('#qRun').onclick = runQuery;
    }
    if (p === 'perf' && $('#benchRun')) $('#benchRun').onclick = async () => {
        const btn = $('#benchRun'), log = $('#benchLog');
        btn.disabled = true; log.hidden = false; log.textContent = 'Đang đo…';
        try {
            await Backend.req('POST', 'api/system/benchmark');
            clearInterval(benchPoll);
            benchPoll = setInterval(async () => {
                try {
                    const st = await Backend.req('GET', 'api/system/benchmark');
                    if (!$('#benchLog')) { clearInterval(benchPoll); return; }
                    log.textContent = st.log.join('\n'); log.scrollTop = log.scrollHeight;
                    if (!st.running) {
                        clearInterval(benchPoll);
                        if (st.error) { toast('Đo hiệu năng lỗi: ' + esc(st.error), 'err', 6000); btn.disabled = false; }
                        else { toast('Đã đo xong hiệu năng', 'ok'); await loadSys(true); showArchPage('perf'); }
                    }
                } catch (e) { clearInterval(benchPoll); btn.disabled = false; }
            }, 1500);
        } catch (e) { log.textContent = 'Lỗi: ' + e.message; btn.disabled = false; }
    };
}
