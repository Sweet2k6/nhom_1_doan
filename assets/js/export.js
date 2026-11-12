/* =====================================================================
   XUẤT DỮ LIỆU: Excel (.xlsx), CSV, GeoJSON, ảnh bản đồ PNG, ảnh gốc GeoTIFF (COG)
   File Excel được tạo ngay trên trình duyệt (SpreadsheetML + nén ZIP kiểu "store"),
   không cần thư viện ngoài nên chạy được cả khi không có mạng / không có máy chủ.
   ===================================================================== */

// ---------------------------------------------------------------------
// 1. BỘ GHI FILE .XLSX TỐI GIẢN
// ---------------------------------------------------------------------
const Xlsx = (() => {
    const enc = new TextEncoder();
    let crcT = null;
    function crc32(u8) {
        if (!crcT) {
            crcT = new Uint32Array(256);
            for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
        }
        let c = 0xFFFFFFFF;
        for (let i = 0; i < u8.length; i++) c = crcT[(c ^ u8[i]) & 0xFF] ^ (c >>> 8);
        return (c ^ 0xFFFFFFFF) >>> 0;
    }
    // ZIP không nén (method 0) – Excel, LibreOffice, Google Sheets đều đọc được
    function zip(files) {
        const now = new Date();
        const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
        const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
        const parts = [], central = [];
        let offset = 0;
        for (const f of files) {
            const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
            const h = new DataView(new ArrayBuffer(30));
            h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
            h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
            h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
            parts.push(new Uint8Array(h.buffer), name, data);
            const c = new DataView(new ArrayBuffer(46));
            c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
            c.setUint16(12, dosTime, true); c.setUint16(14, dosDate, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true);
            c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint16(30, 0, true); c.setUint16(32, 0, true);
            c.setUint16(34, 0, true); c.setUint16(36, 0, true); c.setUint32(38, 0, true); c.setUint32(42, offset, true);
            central.push(new Uint8Array(c.buffer), name);
            offset += 30 + name.length + data.length;
        }
        const cdSize = central.reduce((a, b) => a + b.length, 0);
        const e = new DataView(new ArrayBuffer(22));
        e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
        e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
        return new Blob([...parts, ...central, new Uint8Array(e.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }
    const x = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    const colName = n => { let s = ''; n++; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = (n - m - 1) / 26; } return s; };
    // kiểu ô: 0 thường · 1 tiêu đề cột · 2 số 2 lẻ · 3 số 3 lẻ · 4 số nguyên có phân cách · 5 tiêu đề lớn · 6 chữ nghiêng nhạt
    const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="0.000"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF697572"/><name val="Calibri"/></font></fonts>
<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8ECEA"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF9AA5A2"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="7">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
    // sheet: { name, rows: [[ô…]…], head: số dòng tiêu đề (đóng băng), widths: [độ rộng cột], fmt: [kiểu ô theo cột], rowStyle: {chỉ số dòng: kiểu} }
    function sheetXml(sh) {
        const out = [];
        sh.rows.forEach((row, r) => {
            const cells = [];
            row.forEach((v, c) => {
                if (v == null || v === '' || (typeof v === 'number' && !isFinite(v))) return;
                const ref = colName(c) + (r + 1);
                let st = sh.rowStyle?.[r] ?? (r < (sh.head || 0) ? 1 : (typeof v === 'number' ? (sh.fmt?.[c] ?? 0) : 0));
                if (typeof v === 'number') cells.push(`<c r="${ref}"${st ? ` s="${st}"` : ''}><v>${v}</v></c>`);
                else cells.push(`<c r="${ref}" t="inlineStr"${st ? ` s="${st}"` : ''}><is><t xml:space="preserve">${x(v)}</t></is></c>`);
            });
            out.push(`<row r="${r + 1}">${cells.join('')}</row>`);
        });
        const nCol = Math.max(1, ...sh.rows.map(r => r.length));
        const cols = sh.widths ? `<cols>${sh.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>` : '';
        const pane = sh.head ? `<sheetViews><sheetView workbookViewId="0"><pane ${sh.freezeCols ? `xSplit="${sh.freezeCols}" ` : ''}ySplit="${sh.head}" topLeftCell="${colName(sh.freezeCols || 0)}${sh.head + 1}" activePane="${sh.freezeCols ? 'bottomRight' : 'bottomLeft'}" state="frozen"/></sheetView></sheetViews>`
            : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
        const filter = sh.filter && sh.rows.length > sh.head ? `<autoFilter ref="A${sh.head}:${colName(nCol - 1)}${sh.rows.length}"/>` : '';
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${pane}<sheetFormatPr defaultRowHeight="15"/>${cols}<sheetData>${out.join('')}</sheetData>${filter}</worksheet>`;
    }
    const safeName = (n, used) => {
        let s = String(n).replace(/[\[\]:*?\/\\]/g, ' ').slice(0, 31).trim() || 'Trang';
        let t = s, k = 2;
        while (used.has(t.toLowerCase())) t = s.slice(0, 28) + ' ' + k++;
        used.add(t.toLowerCase());
        return t;
    };
    function build(sheets) {
        const used = new Set();
        const names = sheets.map(s => safeName(s.name, used));
        const files = [
            { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>` },
            { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
            { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${x(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
            { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>` },
            { name: 'xl/styles.xml', data: STYLES },
            ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) }))
        ];
        return zip(files);
    }
    return { build, crc32 };
})();

// ---------------------------------------------------------------------
// 2. CHUẨN BỊ SỐ LIỆU
// ---------------------------------------------------------------------
const EXP = { scope: 'all', content: 'frame', idx: { LST: true, NDVI: true, TVDI: true } };
const IDX_COL = { LST: 'Nhiệt độ bề mặt LST (°C)', NDVI: 'Phủ xanh NDVI', TVDI: 'Khô hạn TVDI' };
const STYLE_OF = k => CFG[k].dec <= 2 ? 2 : 3;
const roundV = (k, v) => (v == null || !isFinite(v)) ? null : +(+v).toFixed(CFG[k].dec);
const ctxTag = () => CUR.c.type === 'period' ? `${S.from}_${S.to}` : (CUR.c.ym || CUR.c.year);

function expWards(scope = EXP.scope) {
    const k = S.sortBy, V = CUR.V[k];
    let ids = [...Array(N).keys()];
    if (scope === 'match') ids = ids.filter(i => CUR.match[i] === 1);
    if (scope === 'cmp') ids = S.compare.slice();
    if (scope !== 'cmp') ids.sort((a, b) => {
        const va = V[a], vb = V[b];
        if (!isFinite(va)) return 1; if (!isFinite(vb)) return -1;
        return S.sortDir === 'desc' ? vb - va : va - vb;
    });
    return ids;
}
const expIdx = () => IDX.filter(k => EXP.idx[k]);
function seriesMonths(k) { return availMonths(k).filter(m => m >= S.from && m <= S.to); }
function seriesPeriods(k, by) {
    const ms = seriesMonths(k);
    if (by === 'month') return ms.map(m => ({ key: m, label: ymLabel(m), months: [m] }));
    const ys = [...new Set(ms.map(m => m.slice(0, 4)))];
    return ys.map(y => ({ key: y, label: y, months: ms.filter(m => m.startsWith(y)) }));
}
function periodValue(k, i, months) {
    let s = 0, n = 0;
    for (const m of months) { const v = DATA.series[k][m]?.mean[i]; if (v != null) { s += v; n++; } }
    return n ? s / n : NaN;
}
function filterText() {
    const on = IDX.filter(k => S.filters[k].on);
    return on.length ? on.map(k => `${k} ${S.filters[k].op} ${S.filters[k].val}${CFG[k].unit ? ' ' + CFG[k].unit : ''}`).join(' và ') : 'không';
}
function scopeText(scope = EXP.scope) {
    return scope === 'match' ? 'phường, xã thỏa bộ lọc' : scope === 'cmp' ? 'phường, xã đang so sánh' : 'phường, xã';
}

// bảng chính: giá trị của khung thời gian đang xem
function frameSheet(ids, ks) {
    const head = ['Hạng', 'Mã xã', 'Loại', 'Tên phường, xã', ...ks.map(k => IDX_COL[k]), ...ks.map(k => `Hạng ${k}`), 'Thỏa bộ lọc', 'Diện tích (km²)', 'Dân số (người)', 'Mật độ (người/km²)'];
    const rows = ids.map(i => {
        const m = META[i];
        return [CUR.rank[S.sortBy].r[i] || null, String(m.ma_xa ?? ''), m.loai, m.ten_xa, ...ks.map(k => roundV(k, CUR.V[k][i])), ...ks.map(k => CUR.rank[k].r[i] || null),
            CUR.match[i] === 1 ? 'Có' : (CUR.match[i] === 0 ? 'Không' : ''), m.dtich_km2 ?? null, m.dan_so ?? null, m.matdo_km2 ?? null];
    });
    const fmt = [0, 0, 0, 0, ...ks.map(STYLE_OF), ...ks.map(() => 0), 0, 2, 4, 4];
    return { name: 'Số liệu', head: 1, freezeCols: 4, filter: true, rows: [head, ...rows], fmt, widths: [7, 9, 9, 24, ...ks.map(() => 15), ...ks.map(() => 10), 11, 13, 13, 15] };
}
// chuỗi theo tháng/năm: mỗi chỉ số một trang, dòng = phường, cột = kỳ
function seriesSheet(k, ids, by) {
    const ps = seriesPeriods(k, by);
    const head = ['Mã xã', 'Tên phường, xã', ...ps.map(p => p.label)];
    const src = ['', by === 'month' ? 'Nguồn ảnh' : 'Số tháng ảnh thật', ...ps.map(p => by === 'month' ? (isFilled(k, p.key) ? 'nội suy' : 'ảnh thật') : `${p.months.filter(m => !isFilled(k, m)).length}/${p.months.length}`)];
    const city = ['', 'Trung bình toàn thành', ...ps.map(p => roundV(k, cityMean(k, p.months)))];
    const rows = ids.map(i => [String(META[i].ma_xa ?? ''), META[i].name, ...ps.map(p => roundV(k, periodValue(k, i, p.months)))]);
    return {
        name: `${k} theo ${by === 'month' ? 'tháng' : 'năm'}`, head: 3, freezeCols: 2, rows: [head, src, city, ...rows],
        fmt: [0, 0, ...ps.map(() => STYLE_OF(k))], widths: [9, 26, ...ps.map(() => by === 'month' ? 9 : 8)],
        rowStyle: { 1: 6 }
    };
}
function infoSheet(ids, ks, content) {
    const c = CUR.c;
    const rows = [
        ['GEO BIG DATA – Số liệu nhiệt độ, phủ xanh, khô hạn TP. Hồ Chí Minh'],
        [],
        ['Ngày xuất', new Date().toLocaleString('vi-VN')],
        ['Người xuất', USER ? `${USER.name} (${USER.u})` : ''],
        ['Phạm vi', `${ids.length} ${scopeText()}`],
        ['Chỉ số', ks.map(k => `${k}: ${CFG[k].desc}${CFG[k].unit ? ' (' + CFG[k].unit + ')' : ''}`).join('; ')],
        ['Khung thời gian của trang Số liệu', plainCtx()],
        ['Khoảng thời gian của chuỗi', `${ymLabel(S.from)} – ${ymLabel(S.to)}${S.obsOnly ? ', chỉ tính tháng có ảnh thật' : ''}`],
        ['Nội dung', content === 'frame' ? 'Giá trị trung bình mỗi phường trong khung đang xem' : `Giá trị trung bình mỗi phường theo từng ${content === 'month' ? 'tháng' : 'năm'}`],
        ['Bộ lọc ngưỡng đang bật', filterText()],
        ['Xếp hạng theo', `${CFG[S.sortBy].name} (${S.sortBy}), ${S.sortDir === 'desc' ? 'cao xuống thấp' : 'thấp lên cao'}`],
        ['Nguồn dữ liệu', DATA.source || 'Landsat 7/8/9 và Sentinel-2 qua Google Earth Engine'],
        ['Cập nhật dữ liệu', DATA.generated || ''],
        [],
        ['Ghi chú', 'Tháng "nội suy" là tháng mây che kín, giá trị ước lượng từ các tháng ảnh thật lân cận (khí hậu tháng + dị thường suy giảm, đã kiểm định chéo 4-fold).'],
        ['', 'Ô trống: phường không đủ ô ảnh hợp lệ trong tháng đó (mây che trên 90 % diện tích).']
    ];
    return { name: 'Thông tin', rows, widths: [32, 110], rowStyle: { 0: 5 } };
}
// danh sách nguồn từng tháng (ảnh thật / nội suy) + trung bình toàn thành
function sourceSheet(ks) {
    const ms = [...new Set(ks.flatMap(k => seriesMonths(k)))].sort();
    const head = ['Tháng', ...ks.flatMap(k => [`${k} nguồn`, `${k} TB toàn thành`])];
    const rows = ms.map(m => [ymLabel(m), ...ks.flatMap(k => DATA.series[k][m] ? [isFilled(k, m) ? 'nội suy' : srcText(k, m), roundV(k, DATA.series[k][m].city?.mean)] : ['', null])]);
    return { name: 'Nguồn từng tháng', head: 1, freezeCols: 1, rows: [head, ...rows], fmt: [0, ...ks.flatMap(k => [0, STYLE_OF(k)])], widths: [10, ...ks.flatMap(() => [13, 15])] };
}

// ---------------------------------------------------------------------
// 3. CÁC LỆNH XUẤT
// ---------------------------------------------------------------------
function exportXlsx(opt = {}) {
    const scope = opt.scope || EXP.scope, content = opt.content || EXP.content, ks = opt.idx || expIdx();
    const ids = expWards(scope);
    if (!ids.length) { toast('Không có phường, xã nào trong phạm vi đã chọn.', 'info'); return false; }
    if (!ks.length) { toast('Chọn ít nhất một chỉ số để xuất.', 'info'); return false; }
    const sheets = [infoSheet(ids, ks, content), frameSheet(ids, ks)];
    if (content !== 'frame') { for (const k of ks) sheets.push(seriesSheet(k, ids, content)); sheets.push(sourceSheet(ks)); }
    const name = `GEOBIGDATA_${scope === 'cmp' ? 'SoSanh' : 'SoLieu'}_${content === 'frame' ? ctxTag() : `${content === 'month' ? 'theoThang' : 'theoNam'}_${S.from}_${S.to}`}.xlsx`;
    download(name, Xlsx.build(sheets));
    Backend.log(`Xuất Excel: ${ids.length} phường, xã (${content === 'frame' ? plainCtx() : 'chuỗi theo ' + (content === 'month' ? 'tháng' : 'năm')})`);
    toast(`Đã tải <b>${esc(name)}</b>`, 'ok', 3600);
    return true;
}
function exportCompareXlsx() { exportXlsx({ scope: 'cmp', content: 'month', idx: IDX.slice() }); }

function exportCsv(opt = {}) {
    const scope = opt.scope || EXP.scope, content = opt.content || EXP.content, ks = opt.idx || expIdx();
    const ids = expWards(scope);
    if (!ids.length || !ks.length) { toast('Không có số liệu để xuất với lựa chọn hiện tại.', 'info'); return false; }
    let rows;
    if (content === 'frame') rows = frameSheet(ids, ks).rows;
    else {
        // dạng dài: mỗi dòng một phường × một kỳ, tiện đưa vào Excel/R/Python
        const all = [...new Set(ks.flatMap(k => seriesPeriods(k, content).map(p => p.key)))].sort();
        const monthsOf = (k, key) => content === 'month' ? (seriesMonths(k).includes(key) ? [key] : []) : seriesMonths(k).filter(m => m.startsWith(key));
        rows = [['Mã xã', 'Tên phường, xã', content === 'month' ? 'Tháng' : 'Năm', ...ks.map(k => IDX_COL[k]), ...(content === 'month' ? ks.map(k => `Nguồn ${k}`) : [])]];
        for (const i of ids) for (const key of all) {
            rows.push([String(META[i].ma_xa ?? ''), META[i].name, content === 'month' ? ymLabel(key) : key,
                ...ks.map(k => roundV(k, periodValue(k, i, monthsOf(k, key)))),
                ...(content === 'month' ? ks.map(k => monthsOf(k, key).length ? (isFilled(k, key) ? 'nội suy' : 'ảnh thật') : '') : [])]);
        }
    }
    const csv = '﻿' + rows.map(r => r.map(v => v == null ? '' : `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\r\n');
    const name = `GEOBIGDATA_SoLieu_${content === 'frame' ? ctxTag() : content + '_' + S.from + '_' + S.to}.csv`;
    download(name, csv, 'text/csv;charset=utf-8');
    Backend.log('Xuất CSV');
    toast(`Đã tải <b>${esc(name)}</b>`, 'ok');
    return true;
}

function exportGeo(opt = {}) {
    const scope = opt.scope || EXP.scope;
    const ids = new Set(expWards(scope));
    if (!ids.size) { toast('Không có phường, xã nào trong phạm vi đã chọn.', 'info'); return false; }
    const feats = WARDS.features.filter(f => ids.has(f.properties.idx)).map(f => {
        const i = f.properties.idx, p = f.properties;
        return {
            type: 'Feature', geometry: f.geometry, properties: {
                ma_xa: p.ma_xa, ten_xa: p.ten_xa, loai: p.loai, dtich_km2: p.dtich_km2, dan_so: p.dan_so, matdo_km2: p.matdo_km2,
                LST_C: roundV('LST', CUR.V.LST[i]), NDVI: roundV('NDVI', CUR.V.NDVI[i]), TVDI: roundV('TVDI', CUR.V.TVDI[i]),
                hang_LST: CUR.rank.LST.r[i] || null, hang_NDVI: CUR.rank.NDVI.r[i] || null, hang_TVDI: CUR.rank.TVDI.r[i] || null,
                thoa_loc: CUR.match[i] === -1 ? null : CUR.match[i] === 1, thoi_gian: plainCtx(), sap_nhap: p.sap_nhap || null
            }
        };
    });
    const gj = { type: 'FeatureCollection', name: 'GEOBIGDATA_phuong_xa', crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } }, features: feats };
    const name = `GEOBIGDATA_PhuongXa_${scope === 'match' ? 'thoaLoc_' : scope === 'cmp' ? 'soSanh_' : ''}${ctxTag()}.geojson`;
    download(name, JSON.stringify(gj), 'application/geo+json');
    Backend.log(`Xuất GeoJSON: ${feats.length} phường, xã`);
    toast(`Đã tải ${feats.length} phường, xã dạng GeoJSON`, 'ok');
    return true;
}

// ảnh gốc 30 m (COG) của tháng đang xem, lấy thẳng từ Object Storage qua máy chủ
function cogUrl(k, ym) { return `objects/rs-data/cog/${k}/${ym.slice(0, 4)}/${k}_${ym.replace('-', '_')}.tif`; }
function exportCog() {
    if (!Backend.online || CUR.c.type !== 'month' || !CUR.M[S.idx].length) return false;
    const ym = CUR.M[S.idx][0], a = document.createElement('a');
    a.href = cogUrl(S.idx, ym); a.download = `${S.idx}_${ym.replace('-', '_')}_COG.tif`;
    document.body.appendChild(a); a.click(); a.remove();
    Backend.log(`Tải ảnh COG ${S.idx} ${ym}`);
    toast(`Đang tải ảnh GeoTIFF ${S.idx} tháng ${ymLabel(ym)} (vài chục MB)`, 'info', 4000);
    return true;
}

// Thành lập bản đồ PNG: khung, lưới toạ độ, kim chỉ bắc, tên, thang màu, thước tỉ lệ
async function exportMapPng() {
    busy(true, 'Đang thành lập bản đồ…');
    $('#hov').hidden = true;
    for (let t = 0; (TW.raf || D3.liftRaf || map.isMoving()) && t < 60; t++) await sleep(50);
    await new Promise(r => { map.once('render', r); map.triggerRepaint(); });
    const src = map.getCanvas(), dpr = src.width / src.clientWidth;
    const W = src.clientWidth, H = src.clientHeight, M = 70, TOP = 92, BOT = 120;
    const ink = '#1d2725', mute = '#697572';
    const cv = document.createElement('canvas');
    cv.width = (W + M * 2) * dpr; cv.height = (H + TOP + BOT) * dpr;
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    g.fillStyle = '#fff'; g.fillRect(0, 0, W + M * 2, H + TOP + BOT);
    g.drawImage(src, M, TOP, W, H);
    g.strokeStyle = ink; g.lineWidth = 2; g.strokeRect(M, TOP, W, H);
    g.lineWidth = 1; g.strokeRect(M - 8, TOP - 8, W + 16, H + 16);
    g.fillStyle = ink; g.textAlign = 'center';
    g.font = "600 22px 'Source Serif 4', serif";
    g.fillText(`Bản đồ ${CFG[S.idx].short.toLowerCase()} (${S.idx}) TP. Hồ Chí Minh`, M + W / 2, 40);
    g.font = "400 13px 'Source Sans 3', sans-serif"; g.fillStyle = mute;
    const sc = srcCount();
    g.fillText(`${plainCtx()}; ${howText()}${sc.fill ? `; ${sc.obs} tháng ảnh thật, ${sc.fill} tháng nội suy` : ''}`, M + W / 2, 62);
    if (S.view === '2D') {
        const { b, lngs, lats } = graticuleTicks();
        g.font = "600 11px 'Source Sans 3', sans-serif"; g.fillStyle = ink;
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
    g.fillStyle = '#fff'; g.strokeStyle = ink; g.lineWidth = 1.4;
    g.beginPath(); g.moveTo(0, -20); g.lineTo(10, 16); g.lineTo(0, 9); g.lineTo(-10, 16); g.closePath(); g.fill(); g.stroke();
    g.fillStyle = ink; g.beginPath(); g.moveTo(0, -20); g.lineTo(0, 9); g.lineTo(-10, 16); g.closePath(); g.fill();
    g.font = "700 14px 'Source Sans 3', sans-serif"; g.textAlign = 'center'; g.fillText('B', 0, -25);
    g.restore();
    const lx = M, ly = TOP + H + 44, lw = Math.min(380, W * 0.5), c = CFG[S.idx];
    g.textAlign = 'left'; g.fillStyle = ink; g.font = "600 12px 'Source Sans 3', sans-serif";
    g.fillText(`${c.short}${c.unit ? ' (' + c.unit + ')' : ''}: ${c.desc.toLowerCase()}`, lx, ly - 6);
    const grd = g.createLinearGradient(lx, 0, lx + lw, 0);
    c.palette.forEach((p, j) => grd.addColorStop(j / (c.palette.length - 1), p));
    g.fillStyle = grd; g.fillRect(lx, ly, lw, 14); g.strokeStyle = '#3e4b48'; g.strokeRect(lx, ly, lw, 14);
    g.font = "600 11px 'Source Sans 3', sans-serif"; g.fillStyle = ink; g.textAlign = 'center';
    for (const v of niceTicks(c.min, c.max)) { const tx = lx + lw * (v - c.min) / (c.max - c.min); g.fillText((+v.toFixed(2)).toLocaleString('vi-VN'), tx, ly + 27); g.fillRect(tx - .5, ly + 14, 1, 4); }
    g.textAlign = 'left'; g.fillStyle = mute; g.font = "400 11px 'Source Sans 3', sans-serif";
    g.fillText(c.lowTxt, lx, ly + 42); g.textAlign = 'right'; g.fillText(c.highTxt, lx + lw, ly + 42);
    if (S.view === '2D') {
        const lat = map.getCenter().lat, mpp = 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
        const target = 150 * mpp, pow = 10 ** Math.floor(Math.log10(target)), nice = [1, 2, 5, 10].map(x => x * pow).filter(x => x <= target).pop() || pow;
        const sw = nice / mpp, sx = M + W - sw - 10, sy = TOP + H + 50;
        g.fillStyle = ink; g.fillRect(sx, sy, sw / 2, 6); g.strokeStyle = ink; g.strokeRect(sx, sy, sw, 6);
        g.font = "600 11px 'Source Sans 3', sans-serif"; g.textAlign = 'center';
        g.fillText('0', sx, sy + 20); g.fillText(nice >= 1000 ? `${nice / 1000} km` : `${nice} m`, sx + sw, sy + 20);
        g.fillText(`Tỉ lệ khoảng 1:${fmtInt(mpp * 96 / 0.0254)}`, sx + sw / 2, sy - 8);
    }
    g.textAlign = 'left'; g.fillStyle = mute; g.font = "400 10.5px 'Source Sans 3', sans-serif";
    g.fillText(`Nguồn: Landsat 7/8/9, Sentinel-2 (Google Earth Engine); lưu trữ COG và PostgreSQL/PostGIS; ranh giới 168 phường, xã TP.HCM; hệ toạ độ WGS 84. GEO BIG DATA, ${new Date().toLocaleDateString('vi-VN')}.`, M, TOP + H + BOT - 12);
    busy(false);
    cv.toBlob(b => { download(`BanDo_${S.idx}_${ctxTag()}.png`, b); toast('Đã lưu bản đồ thành ảnh PNG', 'ok'); }, 'image/png');
    Backend.log('Lưu bản đồ PNG');
}

// ---------------------------------------------------------------------
// 4. THẺ "XUẤT FILE"
// ---------------------------------------------------------------------
// nút tải: quay khi đang tạo file, hiện dấu tích "Đã tải xong" rồi trở lại như cũ
async function btnRun(btn, fn, doneText = 'Đã tải xong') {
    if (!btn || btn.classList.contains('working')) return;
    const html = btn.innerHTML;
    btn.classList.add('working');
    btn.innerHTML = '<i class="fa-solid fa-circle-notch fa-spin"></i>Đang tạo file';
    await new Promise(r => requestAnimationFrame(() => setTimeout(r, 30)));
    let ok;
    try { ok = await fn(); }
    catch (e) { console.error(e); toast('Không xuất được file: ' + esc(e.message), 'err'); ok = false; }
    btn.classList.remove('working');
    if (ok === false) { btn.innerHTML = html; return; }
    btn.classList.add('ok');
    btn.innerHTML = `<i class="fa-solid fa-check"></i>${doneText}`;
    setTimeout(() => { if (btn.isConnected) { btn.classList.remove('ok'); btn.innerHTML = html; } }, 1900);
}
function renderExportTab() {
    const el = $('#tabExport');
    if (EXP.scope === 'match' && !CUR.anyF) EXP.scope = 'all';
    if (EXP.scope === 'cmp' && !S.compare.length) EXP.scope = 'all';
    const ids = expWards(), ks = expIdx();
    const nPer = EXP.content === 'frame' ? 1 : seriesPeriods(ks[0] || S.idx, EXP.content).length;
    const nVal = ids.length * nPer * ks.length;
    const isMonth = CUR.c.type === 'month' && CUR.M[S.idx].length;
    const segBtn = (grp, v, t, dis, title = '') => `<button data-${grp}="${v}" class="${EXP[grp] === v ? 'on' : ''}" ${dis ? 'disabled' : ''} title="${title}">${t}</button>`;
    const prevSeg = segPositions(el);
    el.innerHTML = `
        <section class="exp-sec" style="--c:#1d6f42">
            <div class="exp-ic"><i class="fa-solid fa-file-excel"></i></div>
            <div class="exp-body">
                <h3>Bảng số liệu Excel</h3>
                <p>Mỗi phường, xã một dòng, kèm thứ hạng, diện tích, dân số. Chọn chuỗi theo tháng hoặc năm để có thêm một trang cho mỗi chỉ số.</p>
                <div class="exp-opt">
                    <span>Phạm vi</span>
                    <div class="seg">${segBtn('scope', 'all', `Tất cả (${N})`)}${segBtn('scope', 'match', `Thỏa lọc (${CUR.anyF ? CUR.nMatch : 0})`, !CUR.anyF, CUR.anyF ? '' : 'Bật bộ lọc ngưỡng ở thẻ Xếp hạng trước')}${segBtn('scope', 'cmp', `So sánh (${S.compare.length})`, !S.compare.length, S.compare.length ? '' : 'Chưa có phường nào trong So sánh')}</div>
                    <span>Nội dung</span>
                    <div class="seg">${segBtn('content', 'frame', 'Khung đang xem')}${segBtn('content', 'month', 'Theo tháng')}${segBtn('content', 'year', 'Theo năm')}</div>
                    <span>Chỉ số</span>
                    <div class="exp-checks">${IDX.map(k => `<label title="${CFG[k].short}"><input type="checkbox" data-k="${k}" ${EXP.idx[k] ? 'checked' : ''}><span class="tag ${k}">${k}</span>&nbsp;${CFG[k].name.toLowerCase()}</label>`).join('')}</div>
                </div>
                <div class="exp-sum">${ids.length ? `<b>${ids.length}</b> ${scopeText()}, ${EXP.content === 'frame' ? esc(plainCtx().replace(/^./, c => c.toLowerCase())) : `<b>${nPer}</b> ${EXP.content === 'month' ? 'tháng' : 'năm'} từ ${ymLabel(S.from)} đến ${ymLabel(S.to)}`}, khoảng <b>${fmtInt(nVal)}</b> giá trị.` : 'Không có phường, xã nào trong phạm vi này.'}</div>
                <div class="exp-btns">
                    <button class="btn primary" id="expXlsx" ${!ids.length || !ks.length ? 'disabled' : ''}><i class="fa-solid fa-download"></i>Tải Excel (.xlsx)</button>
                    <button class="btn" id="expCsv" ${!ids.length || !ks.length ? 'disabled' : ''}><i class="fa-solid fa-file-csv"></i>Tải CSV</button>
                </div>
            </div>
        </section>
        <section class="exp-sec" style="--c:#0d6e78">
            <div class="exp-ic"><i class="fa-solid fa-draw-polygon"></i></div>
            <div class="exp-body">
                <h3>Ranh giới GeoJSON</h3>
                <p>Đa giác ranh giới của ${ids.length} ${scopeText()} kèm số liệu của khung đang xem. Mở được bằng QGIS, ArcGIS hoặc geojson.io.</p>
                <div class="exp-chips"><span>LST, NDVI, TVDI</span><span>thứ hạng</span><span>dân số, diện tích</span><span>WGS 84</span></div>
                <div class="exp-btns"><button class="btn" id="expGeo" ${!ids.length ? 'disabled' : ''}><i class="fa-solid fa-download"></i>Tải GeoJSON</button></div>
            </div>
        </section>
        <section class="exp-sec" style="--c:#7048e8">
            <div class="exp-ic"><i class="fa-regular fa-image"></i></div>
            <div class="exp-body">
                <h3>Ảnh bản đồ</h3>
                <p>Bản đồ đang xem, dàn trang sẵn để chèn vào báo cáo.</p>
                <div class="exp-chips"><span>khung, lưới toạ độ</span><span>kim chỉ bắc</span><span>thang màu</span><span>thước tỉ lệ</span></div>
                <div class="exp-btns"><button class="btn" id="expPng"><i class="fa-solid fa-download"></i>Lưu ảnh PNG</button></div>
            </div>
        </section>
        <section class="exp-sec" style="--c:#9c5b12">
            <div class="exp-ic"><i class="fa-solid fa-satellite"></i></div>
            <div class="exp-body">
                <h3>Ảnh vệ tinh gốc GeoTIFF</h3>
                ${!Backend.online ? '<p>Cần mở web qua máy chủ (chay_webgis.bat) để tải ảnh gốc 30 m từ kho Object Storage.</p>'
            : isMonth ? `<p>Ảnh ${S.idx} tháng ${ymLabel(CUR.M[S.idx][0])} lấy thẳng từ kho Object Storage (${srcText(S.idx, CUR.M[S.idx][0])}).</p>
                <div class="exp-chips"><span>30 m</span><span>Cloud Optimized GeoTIFF</span><span>vài chục MB</span></div>
                <div class="exp-btns"><button class="btn" id="expCog"><i class="fa-solid fa-download"></i>Tải ảnh ${S.idx} ${ymLabel(CUR.M[S.idx][0])}</button></div>`
            : '<p>Chuyển dòng thời gian sang chế độ <b>Tháng</b> rồi chọn một tháng để tải ảnh gốc của tháng đó.</p>'}
            </div>
        </section>`;
    initSegs(el, prevSeg);
    $$('#tabExport [data-scope]').forEach(b => b.onclick = () => { EXP.scope = b.dataset.scope; renderExportTab(); });
    $$('#tabExport [data-content]').forEach(b => b.onclick = () => { EXP.content = b.dataset.content; renderExportTab(); });
    $$('#tabExport .exp-checks input').forEach(c => c.onchange = () => { EXP.idx[c.dataset.k] = c.checked; renderExportTab(); });
    $('#expXlsx').onclick = e => btnRun(e.currentTarget, () => exportXlsx());
    $('#expCsv').onclick = e => btnRun(e.currentTarget, () => exportCsv());
    $('#expGeo').onclick = e => btnRun(e.currentTarget, () => exportGeo());
    $('#expPng').onclick = e => btnRun(e.currentTarget, () => exportMapPng(), 'Đã lưu ảnh');
    $('#expCog') && ($('#expCog').onclick = e => btnRun(e.currentTarget, () => exportCog(), 'Đang tải về'));
}
