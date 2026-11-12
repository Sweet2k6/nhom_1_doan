/* =====================================================================
   BACKEND
   - Chế độ "api"   : chạy qua máy chủ FastAPI -> PostgreSQL/PostGIS + Object Storage (COG)
   - Chế độ "static": mở trang tĩnh (GitHub Pages / http.server) -> đọc bản chụp data/,
                      tài khoản lưu trên trình duyệt (localStorage)
   ===================================================================== */
const TOKEN_KEY = 'gbd_token_v1';
const USER_RE = /^[A-Za-z0-9_.-]{3,30}$/;

function validateNewUser(u, name, p, p2) {
    if (!String(name || '').trim()) return 'Vui lòng nhập họ và tên';
    if (!USER_RE.test(u || '')) return 'Tên đăng nhập 3–30 ký tự, chữ không dấu, số hoặc . _ -';
    if (String(p || '').length < 6) return 'Mật khẩu tối thiểu 6 ký tự';
    if (p2 !== undefined && p !== p2) return 'Mật khẩu nhập lại không khớp';
    return '';
}

// ---------------------------------------------------------------------
// Tài khoản cục bộ (chế độ offline) – mật khẩu chỉ lưu dạng băm SHA-256
// ---------------------------------------------------------------------
const Local = {
    USERS: 'webgis_users_v1', SESSION: 'webgis_session_v1', LOG: 'webgis_log_v1',
    // mã băm mật khẩu admin (không lưu mật khẩu gốc)
    ADMIN_HASH: '9541e1fa4d34128e7b4a4329d746331fa4c529e4865222b5d612046ae4d107ec',
    hash: (u, p) => sha256(`${u}::${p}::webgis-tk13`),
    users() { return store.get(this.USERS, []) || []; },
    save(us) { store.set(this.USERS, us); },
    init() {
        let us = this.users();
        if (!us.length) us = [
            { u: 'admin', name: 'Quản trị viên', role: 'admin', h: this.ADMIN_HASH },
            { u: 'nguoidung', name: 'Người dùng', role: 'user', h: this.hash('nguoidung', '123456') }
        ];
        if (store.get('webgis_admin_seed') !== this.ADMIN_HASH) {
            const a = us.find(x => x.u === 'admin');
            if (a) Object.assign(a, { h: this.ADMIN_HASH, role: 'admin' });
            else us.push({ u: 'admin', name: 'Quản trị viên', role: 'admin', h: this.ADMIN_HASH });
            store.set('webgis_admin_seed', this.ADMIN_HASH);
        }
        this.save(us);
    },
    pub: x => ({ u: x.u, name: x.name, role: x.role }),
    restore() {
        const s = store.get(this.SESSION) || store.get(this.SESSION, null, true);
        const x = s && this.users().find(y => y.u === s.u);
        return x ? this.pub(x) : null;
    },
    login(u, p, remember) {
        const x = this.users().find(y => y.u.toLowerCase() === String(u).trim().toLowerCase());
        if (!x || x.h !== this.hash(x.u, p)) throw new Error('Sai tên đăng nhập hoặc mật khẩu');
        store.del(this.SESSION);
        store.set(this.SESSION, { u: x.u }, !remember);
        this.log(x.u, 'Đăng nhập');
        return this.pub(x);
    },
    register(u, name, p) {
        const us = this.users();
        if (us.some(x => x.u.toLowerCase() === u.toLowerCase())) throw new Error('Tên đăng nhập đã có người dùng');
        const x = { u, name: name.trim(), role: 'user', h: this.hash(u, p), created: new Date().toISOString() };
        us.push(x); this.save(us);
        store.set(this.SESSION, { u }, false);
        this.log(u, 'Đăng ký tài khoản');
        return this.pub(x);
    },
    logout(u) { this.log(u, 'Đăng xuất'); store.del(this.SESSION); },
    log(u, a) {
        const l = store.get(this.LOG, []) || [];
        l.unshift({ t: new Date().toISOString(), u: u || '—', a });
        store.set(this.LOG, l.slice(0, 300));
    }
};

// ---------------------------------------------------------------------
const Backend = {
    mode: 'static', health: null, token: null,
    get online() { return this.mode === 'api'; },

    async detect() {
        try {
            const ctl = new AbortController();
            const t = setTimeout(() => ctl.abort(), 4000);
            const r = await fetch('api/health', { cache: 'no-store', signal: ctl.signal });
            clearTimeout(t);
            if (r.ok && (r.headers.get('content-type') || '').includes('json')) {
                this.health = await r.json();
                if (this.health.db) this.mode = 'api';
            }
        } catch (e) { /* không có máy chủ API -> chế độ tĩnh */ }
        if (!this.online) Local.init();
        return this.mode;
    },

    async req(method, path, body, opt = {}) {
        const headers = {};
        if (this.token) headers.Authorization = 'Bearer ' + this.token;
        let payload;
        if (opt.form) payload = opt.form;
        else if (body !== undefined) { headers['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
        let r;
        try { r = await fetch(path, { method, headers, body: payload, cache: 'no-cache' }); }
        catch (e) { throw new Error('Không kết nối được máy chủ API (đã chạy chay_webgis.bat chưa?)'); }
        if (!r.ok) {
            let msg = `Lỗi máy chủ (HTTP ${r.status})`;
            try {
                const j = await r.json();
                if (j.detail) msg = typeof j.detail === 'string' ? j.detail : j.detail.map(d => `${(d.loc || []).slice(-1)[0]}: ${d.msg}`).join('; ');
            } catch (e) { }
            const err = new Error(msg); err.status = r.status; throw err;
        }
        if (opt.raw) return r;
        return r.status === 204 ? null : r.json();
    },

    // ---------- DỮ LIỆU ----------
    async loadData(progress) {
        const get = async url => {
            const r = await fetch(url, { cache: 'no-cache' });
            if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
            const txt = await r.text();
            PERF.bytes += txt.length;
            return JSON.parse(txt);
        };
        const P = this.online
            ? { b: 'api/bundle', w: 'api/wards', p: 'api/province' }
            : { b: 'data/du_lieu_phuong.json', w: 'data/phuong_xa.geojson', p: 'saigon.geojson' };
        const t0 = performance.now();
        progress?.(15, 'Đang tải ranh giới 168 phường/xã…');
        const wP = get(P.w).then(r => { progress?.(45, 'Đang tải chuỗi LST · NDVI · TVDI…'); return r; });
        const [w, b, p] = await Promise.all([wP, get(P.b), get(P.p).catch(() => null)]);
        PERF.loadMs = performance.now() - t0;
        // tương thích file tĩnh cũ: đường dẫn ảnh tương đối thư mục data/
        for (const k of IDX) {
            const f = b.indices?.[k]?.files || {};
            for (const m in f) if (!/^(data|api)\//.test(f[m])) f[m] = 'data/' + f[m];
        }
        return { bundle: b, wards: w, province: p };
    },

    // ---------- TÀI KHOẢN ----------
    // Mỗi lần mở trang đều phải đăng nhập: token chỉ giữ trong bộ nhớ của trang, không lưu lại trên máy.
    _keep(tok) { this.token = tok; },
    // phiên còn lưu từ phiên bản cũ (từng tự vào thẳng bản đồ) -> huỷ trên máy chủ rồi xoá khỏi trình duyệt
    async dropOldSession() {
        const old = store.get(TOKEN_KEY) || store.get(TOKEN_KEY, null, true);
        store.del(TOKEN_KEY);
        store.del(Local.SESSION);
        if (old && this.online) {
            try { await fetch('api/auth/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + old } }); } catch (e) { }
        }
    },
    async login(u, p) {
        if (!this.online) { const x = Local.login(u, p, false); store.del(Local.SESSION); return x; }
        const j = await this.req('POST', 'api/auth/login', { username: String(u).trim(), password: p });
        this._keep(j.token);
        return j.user;
    },
    async register(u, name, p) {
        if (!this.online) { const x = Local.register(u, name, p); store.del(Local.SESSION); return x; }
        const j = await this.req('POST', 'api/auth/register', { username: u, full_name: name.trim(), password: p });
        this._keep(j.token);
        return j.user;
    },
    async logout() {
        if (!this.online) return Local.logout(USER?.u);
        try { await this.req('POST', 'api/auth/logout'); } catch (e) { }
        this.token = null;
    },

    // ---------- QUẢN TRỊ ----------
    async users() {
        if (this.online) return this.req('GET', 'api/users');
        return Local.users().map(x => ({ u: x.u, name: x.name, role: x.role, created: x.created ? new Date(x.created).toLocaleString('vi-VN') : '', last_login: '' }));
    },
    async addUser(u, name, p, role) {
        if (this.online) return this.req('POST', 'api/users', { username: u, full_name: name, password: p, role });
        const us = Local.users();
        if (us.some(x => x.u.toLowerCase() === u.toLowerCase())) throw new Error('Tài khoản đã tồn tại');
        us.push({ u, name, role, h: Local.hash(u, p), created: new Date().toISOString() }); Local.save(us);
        Local.log(USER.u, `Thêm tài khoản ${u} (${role})`);
    },
    async setPassword(u, p) {
        if (this.online) return this.req('PUT', `api/users/${encodeURIComponent(u)}/password`, { password: p });
        const us = Local.users(), x = us.find(y => y.u === u);
        if (!x) throw new Error('Không có tài khoản này');
        x.h = Local.hash(u, p); Local.save(us); Local.log(USER.u, 'Đổi mật khẩu ' + u);
    },
    async deleteUser(u) {
        if (this.online) return this.req('DELETE', `api/users/${encodeURIComponent(u)}`);
        if (u === USER.u) throw new Error('Không thể tự xoá tài khoản đang đăng nhập');
        const us = Local.users().filter(x => x.u !== u);
        if (!us.some(x => x.role === 'admin')) throw new Error('Phải còn ít nhất 1 quản trị viên');
        Local.save(us); Local.log(USER.u, 'Xoá tài khoản ' + u);
    },
    log(action) {
        if (!USER) return;
        if (this.online) this.req('POST', 'api/logs', { action }).catch(() => { });
        else Local.log(USER.u, action);
    },
    async logs() {
        if (this.online) return this.req('GET', 'api/logs?limit=300');
        return store.get(Local.LOG, []) || [];
    },
    async clearLogs() {
        if (this.online) return this.req('DELETE', 'api/logs');
        store.del(Local.LOG); Local.log(USER.u, 'Xoá nhật ký');
    }
};
