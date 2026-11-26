"""
API TRUY VẤN GEO BIG DATA (FastAPI)
==================================
Chạy:  python -m backend.api        (hoặc bấm chay_webgis.bat)
       WebGIS : http://127.0.0.1:8000/
       Tài liệu API (Swagger, bấm thử trực tiếp): http://127.0.0.1:8000/docs

Luồng truy vấn (theo đề tài):
  (1) PostgreSQL/PostGIS: lọc ảnh theo thời gian + loại chỉ số + không gian (ST_Intersects, chỉ mục GiST)
  (2) Đọc đúng vùng pixel cần thiết trong ảnh COG ở Object Storage (khối 256x256 / overview)
  (3) Áp ngưỡng, thống kê và trả về JSON / GeoJSON
"""
import hashlib
import io
import re
import secrets
import threading
import time
import traceback
from collections import OrderedDict
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from typing import Optional

import numpy as np
import psycopg2
import psycopg2.pool
from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from rasterio.warp import transform as warp_transform
from rasterio.warp import transform_geom

from . import config, db, raster, repo
from .store import ObjectStore

API_VERSION = '4.0'
app = FastAPI(
    title='GEO BIG DATA API',
    version=API_VERSION,
    description=('API lưu trữ & truy vấn ảnh viễn thám LST · NDVI · TVDI TP.HCM 2017–2026.\n\n'
                 'Kiến trúc: **Object Storage (COG)** → **PostgreSQL/PostGIS** (metadata, GiST, phân vùng theo năm) '
                 '→ **FastAPI** → **WebGIS**.\n\nCác nhóm truy vấn: theo toạ độ, theo vùng, theo thời gian, '
                 'theo loại chỉ số, theo ngưỡng LST/NDVI/TVDI.'),
    openapi_tags=[
        {'name': 'Truy vấn', 'description': 'Toạ độ · vùng · thời gian · loại chỉ số · ngưỡng'},
        {'name': 'Dữ liệu', 'description': 'Ranh giới, gói dữ liệu WebGIS, danh mục ảnh, tile'},
        {'name': 'Tài khoản', 'description': 'Đăng ký, đăng nhập, quản lý người dùng'},
        {'name': 'Hệ thống', 'description': 'Kiến trúc, hiệu năng, quản trị dữ liệu'},
    ])
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(CORSMiddleware, allow_origins=['*'], allow_methods=['*'], allow_headers=['*'])

STORE = ObjectStore()
IDX_RE = '^(LST|NDVI|TVDI)$'
YM_RE = r'^\d{4}-(0[1-9]|1[0-2])$'
USER_RE = re.compile(r'^[A-Za-z0-9_.-]{3,30}$')


# =====================================================================
# KẾT NỐI CSDL (pool)
# =====================================================================
_pool = None
_pool_lock = threading.Lock()
_db_error = None


def pool():
    global _pool, _db_error
    with _pool_lock:
        if _pool is None:
            try:
                _pool = psycopg2.pool.ThreadedConnectionPool(1, 12, connect_timeout=5, application_name='geobigdata-api',
                                                             **config.DB)
                _db_error = None
            except UnicodeDecodeError:
                _db_error = 'Sai mật khẩu PostgreSQL hoặc CSDL chưa tồn tại (kiểm tra backend/.env)'
                raise HTTPException(503, _db_error)
            except psycopg2.Error as e:
                _db_error = f'Không kết nối được PostgreSQL: {str(e).strip()}'
                raise HTTPException(503, _db_error)
        return _pool


@contextmanager
def get_conn():
    p = pool()
    conn = p.getconn()
    broken = False
    try:
        conn.set_client_encoding('UTF8')
        yield conn
    except psycopg2.OperationalError:
        broken = True
        raise
    finally:
        try:
            if not conn.closed:
                conn.rollback()
        except psycopg2.Error:
            broken = True
        p.putconn(conn, close=broken or bool(conn.closed))


def ms(t0):
    return round((time.perf_counter() - t0) * 1000, 1)


# =====================================================================
# BỘ ĐỆM (gói dữ liệu, ranh giới, danh mục ảnh, tile)
# =====================================================================
class Cache:
    def __init__(self):
        self.lock = threading.Lock()
        self.version = None
        self.items = {}

    def get(self, conn, key, build):
        with conn.cursor() as cur:
            cur.execute("SELECT coalesce(max(ingested_at)::text, '') || ':' || count(*) FROM raster_metadata")
            ver = cur.fetchone()[0]
        with self.lock:
            if ver != self.version:
                self.version, self.items = ver, {}
                TILE_CACHE.clear()
            if key not in self.items:
                self.items[key] = build()
            return self.items[key], ver

    def clear(self):
        with self.lock:
            self.version, self.items = None, {}


CACHE = Cache()


class LRU:
    def __init__(self, maxsize):
        self.maxsize, self.d, self.lock = maxsize, OrderedDict(), threading.Lock()

    def get(self, k):
        with self.lock:
            if k in self.d:
                self.d.move_to_end(k)
                return self.d[k]
        return None

    def put(self, k, v):
        with self.lock:
            self.d[k] = v
            self.d.move_to_end(k)
            while len(self.d) > self.maxsize:
                self.d.popitem(last=False)

    def clear(self):
        with self.lock:
            self.d.clear()


TILE_CACHE = LRU(1500)
READ_POOL = ThreadPoolExecutor(max_workers=8)


def json_cached(request: Request, payload_bytes: bytes, etag: str, max_age=0):
    tag = '"' + hashlib.md5(etag.encode()).hexdigest() + '"'
    if request.headers.get('if-none-match') == tag:
        return Response(status_code=304, headers={'ETag': tag})
    return Response(payload_bytes, media_type='application/json',
                    headers={'ETag': tag, 'Cache-Control': f'no-cache, max-age={max_age}'})


def catalog_map(conn):
    """{(chỉ số, 'YYYY-MM'): (object_key, source)} lấy từ raster_metadata."""
    def build():
        with conn.cursor() as cur:
            cur.execute("SELECT index_code, to_char(acq_month, 'YYYY-MM'), object_key, source FROM raster_metadata")
            return {(r[0], r[1]): (r[2], r[3]) for r in cur.fetchall()}
    return CACHE.get(conn, 'catalog', build)[0]


# =====================================================================
# XÁC THỰC: token ngẫu nhiên 256-bit, CSDL chỉ lưu SHA-256 của token
# =====================================================================
def _token_hash(tok):
    return hashlib.sha256(tok.encode()).hexdigest()


def current_user(authorization: Optional[str] = Header(None)):
    if not authorization or not authorization.lower().startswith('bearer '):
        return None
    tok = authorization[7:].strip()
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT u.user_id, u.username, u.full_name, u.role FROM user_session s
                       JOIN app_user u USING (user_id) WHERE s.token_hash = %s AND s.expires_at > now()""",
                    (_token_hash(tok),))
        r = cur.fetchone()
    return {'id': r[0], 'u': r[1], 'name': r[2], 'role': r[3]} if r else None


def require_user(user=Depends(current_user)):
    if not user:
        raise HTTPException(401, 'Phiên đăng nhập đã hết hạn – vui lòng đăng nhập lại')
    return user


def require_admin(user=Depends(require_user)):
    if user['role'] != 'admin':
        raise HTTPException(403, 'Chỉ quản trị viên được thực hiện thao tác này')
    return user


def _new_session(conn, user_id):
    tok = secrets.token_urlsafe(32)
    with conn.cursor() as cur:
        cur.execute("DELETE FROM user_session WHERE expires_at < now()")
        cur.execute(f"INSERT INTO user_session (token_hash, user_id, expires_at) VALUES (%s, %s, now() + interval '{config.SESSION_DAYS} days')",
                    (_token_hash(tok), user_id))
    return tok


class RegisterIn(BaseModel):
    username: str = Field(..., examples=['nguyenvana'])
    full_name: str = Field(..., examples=['Nguyễn Văn A'])
    password: str = Field(..., examples=['matkhau123'])


class LoginIn(BaseModel):
    username: str = Field(..., examples=['nguoidung'])
    password: str = Field(..., examples=['123456'])


class UserIn(RegisterIn):
    role: str = 'user'


class PasswordIn(BaseModel):
    password: str


class ActionIn(BaseModel):
    action: str


def _check_new_user(username, full_name, password):
    if not USER_RE.match(username or ''):
        raise HTTPException(400, 'Tên đăng nhập 3–30 ký tự, chỉ gồm chữ không dấu, số, dấu . _ -')
    if not (full_name or '').strip() or len(full_name) > 80:
        raise HTTPException(400, 'Vui lòng nhập họ tên (tối đa 80 ký tự)')
    if len(password or '') < 6 or len(password) > 128:
        raise HTTPException(400, 'Mật khẩu tối thiểu 6 ký tự')


@app.post('/api/auth/register', tags=['Tài khoản'], summary='Đăng ký tài khoản (vai trò người dùng – chỉ xem)')
def register(body: RegisterIn):
    username = body.username.strip()
    _check_new_user(username, body.full_name, body.password)
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute('SELECT 1 FROM app_user WHERE lower(username) = lower(%s)', (username,))
            if cur.fetchone():
                raise HTTPException(409, 'Tên đăng nhập đã có người dùng')
            cur.execute("""INSERT INTO app_user (username, full_name, password_hash, role, last_login)
                           VALUES (%s, %s, %s, 'user', now()) RETURNING user_id""",
                        (username, body.full_name.strip(), db.hash_password(body.password)))
            uid = cur.fetchone()[0]
            cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)',
                        (uid, username, 'Đăng ký tài khoản'))
        tok = _new_session(conn, uid)
        conn.commit()
    return {'token': tok, 'user': {'u': username, 'name': body.full_name.strip(), 'role': 'user'}}


@app.post('/api/auth/login', tags=['Tài khoản'], summary='Đăng nhập, nhận token')
def login(body: LoginIn):
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute('SELECT user_id, username, full_name, role, password_hash FROM app_user WHERE lower(username) = lower(%s)',
                        (body.username.strip(),))
            r = cur.fetchone()
            if not r or not db.verify_password(body.password, r[4], r[1]):
                raise HTTPException(401, 'Sai tên đăng nhập hoặc mật khẩu')
            if r[4].startswith('legacy_sha256$'):     # nâng cấp mã băm cũ lên PBKDF2
                cur.execute('UPDATE app_user SET password_hash = %s WHERE user_id = %s', (db.hash_password(body.password), r[0]))
            cur.execute('UPDATE app_user SET last_login = now() WHERE user_id = %s', (r[0],))
            cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)', (r[0], r[1], 'Đăng nhập'))
        tok = _new_session(conn, r[0])
        conn.commit()
    return {'token': tok, 'user': {'u': r[1], 'name': r[2], 'role': r[3]}}


@app.get('/api/auth/me', tags=['Tài khoản'], summary='Thông tin người đang đăng nhập')
def me(user=Depends(require_user)):
    return {'user': {k: user[k] for k in ('u', 'name', 'role')}}


@app.post('/api/auth/logout', tags=['Tài khoản'], summary='Đăng xuất (huỷ token)')
def logout(authorization: Optional[str] = Header(None), user=Depends(require_user)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute('DELETE FROM user_session WHERE token_hash = %s', (_token_hash(authorization[7:].strip()),))
        cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)', (user['id'], user['u'], 'Đăng xuất'))
        conn.commit()
    return {'ok': True}


@app.get('/api/users', tags=['Tài khoản'], summary='Danh sách tài khoản (admin)')
def list_users(admin=Depends(require_admin)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute("""SELECT username, full_name, role, to_char(created_at, 'DD/MM/YYYY HH24:MI'),
                              to_char(last_login, 'DD/MM/YYYY HH24:MI') FROM app_user ORDER BY role, username""")
        return [{'u': r[0], 'name': r[1], 'role': r[2], 'created': r[3], 'last_login': r[4]} for r in cur.fetchall()]


@app.post('/api/users', tags=['Tài khoản'], summary='Thêm tài khoản (admin)')
def add_user(body: UserIn, admin=Depends(require_admin)):
    username = body.username.strip()
    _check_new_user(username, body.full_name, body.password)
    if body.role not in ('admin', 'user'):
        raise HTTPException(400, 'Vai trò không hợp lệ')
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute('SELECT 1 FROM app_user WHERE lower(username) = lower(%s)', (username,))
        if cur.fetchone():
            raise HTTPException(409, 'Tài khoản đã tồn tại')
        cur.execute('INSERT INTO app_user (username, full_name, password_hash, role) VALUES (%s, %s, %s, %s)',
                    (username, body.full_name.strip(), db.hash_password(body.password), body.role))
        cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)',
                    (admin['id'], admin['u'], f'Thêm tài khoản {username} ({body.role})'))
        conn.commit()
    return {'ok': True}


@app.put('/api/users/{username}/password', tags=['Tài khoản'], summary='Đổi mật khẩu một tài khoản (admin)')
def set_password(username: str, body: PasswordIn, admin=Depends(require_admin)):
    if len(body.password) < 6:
        raise HTTPException(400, 'Mật khẩu tối thiểu 6 ký tự')
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute('UPDATE app_user SET password_hash = %s WHERE username = %s RETURNING user_id',
                    (db.hash_password(body.password), username))
        r = cur.fetchone()
        if not r:
            raise HTTPException(404, 'Không có tài khoản này')
        cur.execute('DELETE FROM user_session WHERE user_id = %s', (r[0],))
        cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)',
                    (admin['id'], admin['u'], f'Đổi mật khẩu {username}'))
        conn.commit()
    return {'ok': True}


@app.delete('/api/users/{username}', tags=['Tài khoản'], summary='Xoá tài khoản (admin)')
def delete_user(username: str, admin=Depends(require_admin)):
    if username == admin['u']:
        raise HTTPException(400, 'Không thể tự xoá tài khoản đang đăng nhập')
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute('SELECT role FROM app_user WHERE username = %s', (username,))
        r = cur.fetchone()
        if not r:
            raise HTTPException(404, 'Không có tài khoản này')
        cur.execute('DELETE FROM app_user WHERE username = %s', (username,))
        cur.execute("SELECT count(*) FROM app_user WHERE role = 'admin'")
        if cur.fetchone()[0] == 0:
            conn.rollback()
            raise HTTPException(400, 'Phải còn ít nhất 1 quản trị viên')
        cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)',
                    (admin['id'], admin['u'], f'Xoá tài khoản {username}'))
        conn.commit()
    return {'ok': True}


@app.post('/api/logs', tags=['Tài khoản'], summary='Ghi nhật ký thao tác')
def add_log(body: ActionIn, user=Depends(require_user)):
    with get_conn() as conn:
        repo.log_action(conn, user['id'], user['u'], body.action)
    return {'ok': True}


@app.get('/api/logs', tags=['Tài khoản'], summary='Nhật ký hoạt động (admin)')
def list_logs(limit: int = Query(300, ge=1, le=2000), admin=Depends(require_admin)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute('SELECT created_at, username, action FROM activity_log ORDER BY created_at DESC LIMIT %s', (limit,))
        return [{'t': r[0].isoformat(), 'u': r[1] or '—', 'a': r[2]} for r in cur.fetchall()]


@app.delete('/api/logs', tags=['Tài khoản'], summary='Xoá nhật ký (admin)')
def clear_logs(admin=Depends(require_admin)):
    with get_conn() as conn, conn.cursor() as cur:
        cur.execute('TRUNCATE activity_log')
        cur.execute('INSERT INTO activity_log (user_id, username, action) VALUES (%s, %s, %s)', (admin['id'], admin['u'], 'Xoá nhật ký'))
        conn.commit()
    return {'ok': True}


# =====================================================================
# DỮ LIỆU CHO WEBGIS
# =====================================================================
@app.get('/api/health', tags=['Hệ thống'], summary='Kiểm tra API + CSDL')
def health():
    out = {'ok': True, 'api': API_VERSION, 'db': False, 'store': str(STORE.base)}
    try:
        with get_conn() as conn, conn.cursor() as cur:
            cur.execute('SELECT count(*) FROM raster_metadata')
            out['rasters'] = cur.fetchone()[0]
            out['db'] = out['rasters'] > 0
            if not out['db']:
                out['error'] = 'CSDL chưa có dữ liệu – chạy: python -m backend.pipeline all'
    except HTTPException as e:
        out['error'] = e.detail
    except psycopg2.Error as e:
        out['error'] = f'Lỗi CSDL: {str(e).strip()} – chạy: python -m backend.pipeline db'
    return out


@app.get('/api/wards', tags=['Dữ liệu'], summary='Ranh giới phường/xã (GeoJSON, đơn giản hoá cho web)')
def wards(request: Request):
    with get_conn() as conn:
        data, ver = CACHE.get(conn, 'wards', lambda: repo.to_json(repo.wards_geojson(conn)).encode('utf-8'))
    return json_cached(request, data, 'wards' + ver)


@app.get('/api/province', tags=['Dữ liệu'], summary='Ranh giới TP.HCM (GeoJSON)')
def province(request: Request):
    with get_conn() as conn:
        data, ver = CACHE.get(conn, 'province', lambda: repo.to_json(repo.province_geojson(conn)).encode('utf-8'))
    return json_cached(request, data, 'prov' + ver)


@app.get('/api/bundle', tags=['Dữ liệu'], summary='Gói chuỗi thống kê LST/NDVI/TVDI của mọi phường (WebGIS)')
def bundle(request: Request):
    url = lambda idx, ym: f'api/raster/{idx}/{ym}.png'
    with get_conn() as conn:
        data, ver = CACHE.get(conn, 'bundle', lambda: repo.to_json(repo.build_bundle(conn, url)).encode('utf-8'))
    return json_cached(request, data, 'bundle' + ver)


@app.get('/api/raster/{index}/{ym}.png', tags=['Dữ liệu'], summary='Ảnh PNG 8-bit ~120 m (giải mã giá trị trên trình duyệt)')
def raster_png(index: str, ym: str):
    if not re.match(IDX_RE, index) or not re.match(YM_RE, ym):
        raise HTTPException(400, 'Tham số không hợp lệ')
    key = config.web_png_key(index, ym)
    if not STORE.exists(key):
        raise HTTPException(404, 'Không có ảnh')
    return FileResponse(STORE.path(key), media_type='image/png', headers={'Cache-Control': 'public, max-age=3600'})


@app.get('/api/tiles/{index}/{ym}/{z}/{x}/{y}.png', tags=['Dữ liệu'],
         summary='Tile XYZ 256x256 cắt trực tiếp từ COG (tự chọn mức overview của kim tự tháp)')
def tile(index: str, ym: str, z: int, x: int, y: int, vmin: float = Query(...), vmax: float = Query(...),
         pal: str = Query(..., description='Dải màu HEX, cách nhau dấu phẩy, vd. 0000FF,00FF00,FF0000')):
    colors = [c.strip().lstrip('#') for c in pal.split(',')]
    if (not re.match(IDX_RE, index) or not re.match(YM_RE, ym) or not (0 <= z <= 22) or vmax <= vmin
            or len(colors) < 2 or not all(re.fullmatch(r'[0-9A-Fa-f]{6}', c) for c in colors)):
        raise HTTPException(400, 'Tham số không hợp lệ')
    k = (index, ym, z, x, y, vmin, vmax, ','.join(colors))
    png = TILE_CACHE.get(k)
    if png is None:
        with get_conn() as conn:
            item = catalog_map(conn).get((index, ym))
        if not item:
            raise HTTPException(404, 'Không có ảnh tháng này')
        png = raster.render_tile(STORE.path(item[0]), z, x, y, vmin, vmax, colors) or b''
        TILE_CACHE.put(k, png)
    if not png:
        return Response(status_code=204)
    return Response(png, media_type='image/png', headers={'Cache-Control': 'public, max-age=3600'})


@app.get('/objects/{bucket}/{key:path}', tags=['Dữ liệu'],
         summary='Object Storage: tải đối tượng (hỗ trợ HTTP Range – GDAL /vsicurl/ đọc từng khối COG)')
def get_object(bucket: str, key: str):
    if bucket != STORE.bucket:
        raise HTTPException(404, 'Không có bucket này')
    try:
        p = STORE.path(key)
    except ValueError:
        raise HTTPException(400, 'Khoá không hợp lệ')
    if not p.is_file():
        raise HTTPException(404, 'Không có đối tượng')
    media = 'image/tiff' if key.endswith('.tif') else ('image/png' if key.endswith('.png') else 'application/octet-stream')
    return FileResponse(p, media_type=media)


@app.get('/api/catalog', tags=['Dữ liệu'], summary='Danh mục ảnh COG: lọc theo chỉ số, thời gian, nguồn, không gian')
def catalog(index: Optional[str] = Query(None, pattern=IDX_RE), from_: Optional[str] = Query(None, alias='from', pattern=YM_RE),
            to: Optional[str] = Query(None, pattern=YM_RE), source: Optional[str] = Query(None, pattern='^(observed|gap_filled)$'),
            bbox: Optional[str] = Query(None, description='minLon,minLat,maxLon,maxLat'),
            lon: Optional[float] = None, lat: Optional[float] = None):
    bb = None
    if bbox:
        try:
            bb = [float(v) for v in bbox.split(',')]
            assert len(bb) == 4
        except (ValueError, AssertionError):
            raise HTTPException(400, 'bbox phải có dạng minLon,minLat,maxLon,maxLat')
    t0 = time.perf_counter()
    with get_conn() as conn:
        rows = repo.catalog(conn, index, from_, to, bb, (lon, lat) if lon is not None and lat is not None else None, source)
    return {'count': len(rows), 'db_ms': ms(t0), 'items': rows}


# =====================================================================
# 5 KIỂU TRUY VẤN CỦA ĐỀ TÀI
# =====================================================================
def _range(frm, to):
    frm = frm or config.START_MONTH
    to = to or config.END_MONTH
    if frm > to:
        frm, to = to, frm
    return frm, to


@app.get('/api/query/point', tags=['Truy vấn'], summary='1. Theo toạ độ: chuỗi giá trị pixel tại một điểm (đọc COG)')
def query_point(lon: float = Query(..., ge=100, le=115, examples=[106.7009]), lat: float = Query(..., ge=5, le=20, examples=[10.7769]),
                index: str = Query('LST', pattern=IDX_RE), from_: Optional[str] = Query(None, alias='from', pattern=YM_RE),
                to: Optional[str] = Query(None, pattern=YM_RE), observed_only: bool = False):
    frm, to = _range(from_, to)
    t0 = time.perf_counter()
    with get_conn() as conn:
        ward = repo.ward_at_point(conn, lon, lat)
        items = repo.catalog(conn, index, frm, to, point=(lon, lat), source='observed' if observed_only else None)
    db_ms = ms(t0)
    if not items:
        return {'lon': lon, 'lat': lat, 'index': index, 'ward': ward, 'items': [], 'db_ms': db_ms,
                'message': 'Điểm nằm ngoài vùng phủ ảnh'}
    epsg = items[0]['crs_epsg']
    xs, ys = warp_transform('EPSG:4326', f'EPSG:{epsg}', [lon], [lat])
    t1 = time.perf_counter()
    vals = list(READ_POOL.map(lambda it: raster.read_point(STORE.path(it['object_key']), xs[0], ys[0]), items))
    read_ms = ms(t1)
    out = [{'month': it['month'], 'value': None if v is None else round(v, 4), 'source': it['source']} for it, v in zip(items, vals)]
    good = [v for v in vals if v is not None]
    bs = items[0]['block_size'] or 256
    return {
        'lon': lon, 'lat': lat, 'index': index, 'from': frm, 'to': to, 'ward': ward, 'items': out,
        'stats': {'n': len(good), 'mean': float(np.mean(good)) if good else None,
                  'min': min(good) if good else None, 'max': max(good) if good else None},
        'timing': {'db_ms': db_ms, 'cog_read_ms': read_ms, 'total_ms': ms(t0)},
        'io': {'files': len(items), 'blocks_read': len(items), 'block': f'{bs}x{bs}',
               'pixels_decoded': len(items) * bs * bs,
               'pixels_full_read': len(items) * items[0]['width'] * items[0]['height']},
    }


class RegionIn(BaseModel):
    geometry: dict = Field(..., description='GeoJSON Polygon/MultiPolygon (EPSG:4326)')
    index: str = Field('LST', pattern=IDX_RE)
    from_: Optional[str] = Field(None, alias='from', pattern=YM_RE)
    to: Optional[str] = Field(None, pattern=YM_RE)
    observed_only: bool = False


def _region_from_cog(conn, geom4326, index, frm, to, observed_only, ward=None):
    t0 = time.perf_counter()
    items = repo.catalog(conn, index, frm, to, source='observed' if observed_only else None)
    db_ms = ms(t0)
    if not items:
        return {'items': [], 'timing': {'db_ms': db_ms}}
    epsg = items[0]['crs_epsg']
    g = transform_geom('EPSG:4326', f'EPSG:{epsg}', geom4326)
    coords = np.array([pt for ring in _rings(g) for pt in ring])
    bounds = (coords[:, 0].min(), coords[:, 1].min(), coords[:, 0].max(), coords[:, 1].max())
    t1 = time.perf_counter()
    res = list(READ_POOL.map(lambda it: raster.read_region(STORE.path(it['object_key']), g, bounds), items))
    out = []
    for it, r in zip(items, res):
        if r is None:
            continue
        out.append({'month': it['month'], 'source': it['source'], 'mean': r['mean'], 'std': r['std'], 'min': r['min'],
                    'max': r['max'], 'coverage': round(r['coverage'], 3), 'pixels': r['count']})
    win = res[0]['window'] if res and res[0] else None
    return {'ward': ward, 'index': index, 'from': frm, 'to': to, 'method': 'cog', 'items': out,
            'timing': {'db_ms': db_ms, 'cog_read_ms': ms(t1), 'total_ms': ms(t0)},
            'io': {'files': len(items), 'window_px': win, 'full_px': [items[0]['width'], items[0]['height']]}}


def _rings(g):
    if g['type'] == 'Polygon':
        return g['coordinates']
    if g['type'] == 'MultiPolygon':
        return [r for poly in g['coordinates'] for r in poly]
    raise HTTPException(400, 'geometry phải là Polygon hoặc MultiPolygon')


@app.get('/api/query/region', tags=['Truy vấn'],
         summary='2. Theo vùng (phường/xã): chuỗi thống kê từ CSDL (method=db) hoặc tính trực tiếp từ COG (method=cog)')
def query_region(ward_id: int = Query(..., ge=0, examples=[114]), index: str = Query('LST', pattern=IDX_RE),
                 from_: Optional[str] = Query(None, alias='from', pattern=YM_RE), to: Optional[str] = Query(None, pattern=YM_RE),
                 method: str = Query('db', pattern='^(db|cog)$'), observed_only: bool = False):
    frm, to = _range(from_, to)
    with get_conn() as conn:
        geom, name = ward_geom_4326(conn, ward_id)
        if geom is None:
            raise HTTPException(404, 'Không có phường/xã này')
        ward = {'ward_id': ward_id, 'name': name}
        if method == 'cog':
            return _region_from_cog(conn, geom, index, frm, to, observed_only, ward)
        t0 = time.perf_counter()
        rows = repo.time_series(conn, index, frm, to, ward_id, 'month', observed_only)
        return {'ward': ward, 'index': index, 'from': frm, 'to': to, 'method': 'db',
                'items': [{'month': r['period'], 'mean': r['value'], 'source': 'observed' if r['observed_months'] else 'gap_filled'} for r in rows],
                'timing': {'db_ms': ms(t0), 'total_ms': ms(t0)}}


def ward_geom_4326(conn, ward_id):
    with conn.cursor() as cur:
        cur.execute("SELECT ST_AsGeoJSON(geom)::json, loai || ' ' || ten_xa FROM ward_boundary WHERE ward_id = %s", (ward_id,))
        r = cur.fetchone()
        return (r[0], r[1]) if r else (None, None)


@app.post('/api/query/region', tags=['Truy vấn'], summary='2b. Theo vùng tự vẽ: GeoJSON polygon -> thống kê từ COG theo tháng')
def query_region_polygon(body: RegionIn):
    frm, to = _range(body.from_, body.to)
    with get_conn() as conn:
        return _region_from_cog(conn, body.geometry, body.index, frm, to, body.observed_only)


@app.get('/api/query/time', tags=['Truy vấn'], summary='3. Theo thời gian: chuỗi theo tháng/năm (toàn TP hoặc một phường)')
def query_time(index: str = Query('LST', pattern=IDX_RE), from_: Optional[str] = Query(None, alias='from', pattern=YM_RE),
               to: Optional[str] = Query(None, pattern=YM_RE), agg: str = Query('year', pattern='^(month|year)$'),
               ward_id: Optional[int] = Query(None, ge=0), observed_only: bool = False):
    frm, to = _range(from_, to)
    t0 = time.perf_counter()
    with get_conn() as conn:
        rows = repo.time_series(conn, index, frm, to, ward_id, agg, observed_only)
    return {'index': index, 'from': frm, 'to': to, 'agg': agg, 'ward_id': ward_id, 'items': rows, 'db_ms': ms(t0)}


@app.get('/api/query/index', tags=['Truy vấn'], summary='4. Theo loại chỉ số: thống kê LST, NDVI, TVDI toàn TP trong khoảng thời gian')
def query_index(from_: Optional[str] = Query(None, alias='from', pattern=YM_RE), to: Optional[str] = Query(None, pattern=YM_RE),
                index: Optional[str] = Query(None, pattern=IDX_RE), observed_only: bool = False):
    frm, to = _range(from_, to)
    t0 = time.perf_counter()
    with get_conn() as conn:
        rows = repo.index_overview(conn, frm, to, observed_only)
    if index:
        rows = [r for r in rows if r['index_code'] == index]
    return {'from': frm, 'to': to, 'items': rows, 'db_ms': ms(t0)}


COND_RE = re.compile(r'^(gt|lt|gte|lte):(-?\d+(\.\d+)?)$')


@app.get('/api/query/threshold', tags=['Truy vấn'],
         summary='5. Theo ngưỡng: phường/xã thoả LST/NDVI/TVDI (vd. LST=gt:40&NDVI=lt:0.2) trên TB giai đoạn')
def query_threshold(from_: Optional[str] = Query(None, alias='from', pattern=YM_RE), to: Optional[str] = Query(None, pattern=YM_RE),
                    LST: Optional[str] = Query(None, examples=['gt:40']), NDVI: Optional[str] = Query(None, examples=['lt:0.2']),
                    TVDI: Optional[str] = Query(None, examples=['gt:0.4']), observed_only: bool = False,
                    format: str = Query('json', pattern='^(json|geojson)$')):
    frm, to = _range(from_, to)
    conds = {}
    for k, v in (('LST', LST), ('NDVI', NDVI), ('TVDI', TVDI)):
        if v:
            m = COND_RE.match(v.strip())
            if not m:
                raise HTTPException(400, f'{k} phải có dạng gt:số | lt:số | gte:số | lte:số')
            conds[k] = (m.group(1), float(m.group(2)))
    t0 = time.perf_counter()
    with get_conn() as conn:
        rows, total = repo.threshold(conn, frm, to, conds, observed_only)
        db_ms = ms(t0)
        if format == 'geojson':
            gj = {f['id']: f for f in repo.wards_geojson(conn)['features']}
            feats = [{**gj[r['ward_id']], 'properties': {**gj[r['ward_id']]['properties'], **{k: r[k] for k in ('lst', 'ndvi', 'tvdi')}}}
                     for r in rows]
            return {'type': 'FeatureCollection', 'features': feats,
                    'query': {'from': frm, 'to': to, 'conditions': {k: f'{op}:{v}' for k, (op, v) in conds.items()}}}
    return {'from': frm, 'to': to, 'conditions': {k: f'{op}:{v}' for k, (op, v) in conds.items()},
            'matched': len(rows), 'total': total, 'items': rows, 'db_ms': db_ms}


# =====================================================================
# HỆ THỐNG: kiến trúc, hiệu năng, quản trị dữ liệu, công cụ Excel
# =====================================================================
_STORE_STATS = {'t': 0.0, 'v': None, 'busy': False}


def _refresh_store_stats():
    try:
        _STORE_STATS.update(v=STORE.stats(), t=time.time())
    finally:
        _STORE_STATS['busy'] = False


def store_stats(max_age=300):
    """Thống kê Object Storage – lưu đệm 5 phút; khi cũ thì trả ngay số cũ và làm mới ở nền."""
    if _STORE_STATS['v'] is None:
        _refresh_store_stats()
    elif time.time() - _STORE_STATS['t'] > max_age and not _STORE_STATS['busy']:
        _STORE_STATS['busy'] = True
        threading.Thread(target=_refresh_store_stats, daemon=True).start()
    return _STORE_STATS['v']


threading.Thread(target=store_stats, daemon=True).start()     # làm nóng bộ đệm khi khởi động


@app.get('/api/system/summary', tags=['Hệ thống'], summary='Thông tin kiến trúc: Object Storage, bảng, phân vùng, chỉ mục')
def system_summary():
    t0 = time.perf_counter()
    with get_conn() as conn:
        s = repo.summary(conn)
        s['validation'] = repo.validation(conn)
        with conn.cursor() as cur:
            cur.execute("""SELECT DISTINCT ON (scenario, method) scenario, method, n_runs, avg_ms, min_ms, max_ms, bytes_read, notes,
                                  to_char(run_at, 'DD/MM/YYYY HH24:MI')
                           FROM benchmark_result
                           WHERE run_at = (SELECT max(run_at) FROM benchmark_result)   -- chỉ lần đo mới nhất (tên kịch bản chứa số tháng, đổi theo dữ liệu)
                           ORDER BY scenario, method, run_at DESC""")
            s['benchmark'] = [dict(zip(['scenario', 'method', 'n_runs', 'avg_ms', 'min_ms', 'max_ms', 'bytes', 'notes', 'run_at'], r))
                              for r in cur.fetchall()]
    s['object_store'] = {'bucket': STORE.bucket, 'root': str(STORE.root), 'groups': store_stats()}
    s['db_ms'] = ms(t0)
    return s


BENCH = {'running': False, 'log': [], 'error': None}


@app.post('/api/system/benchmark', tags=['Hệ thống'], summary='Chạy đo hiệu năng: đọc file truyền thống vs COG vs CSDL (admin)')
def run_benchmark(admin=Depends(require_admin)):
    if BENCH['running']:
        raise HTTPException(409, 'Đang đo hiệu năng')
    from . import benchmark

    def job():
        BENCH.update(running=True, log=[], error=None)
        try:
            benchmark.run(log=lambda m: BENCH['log'].append(m))
        except Exception as e:  # noqa: BLE001
            BENCH['error'] = str(e)
            BENCH['log'].append(traceback.format_exc())
        finally:
            BENCH['running'] = False
    threading.Thread(target=job, daemon=True).start()
    return {'ok': True}


@app.get('/api/system/benchmark', tags=['Hệ thống'], summary='Trạng thái đo hiệu năng')
def benchmark_status():
    return BENCH


REBUILD = {'running': False, 'log': [], 'error': None, 'finished': None}


class RebuildIn(BaseModel):
    input: Optional[str] = None
    force: bool = False


@app.post('/api/admin/rebuild', tags=['Hệ thống'], summary='Xử lý lại dữ liệu: COG -> nội suy -> CSDL -> web (admin)')
def rebuild(body: RebuildIn, admin=Depends(require_admin)):
    if REBUILD['running']:
        raise HTTPException(409, 'Đang xử lý dữ liệu')
    from pathlib import Path
    src = body.input or config.RAW_TIFF_DIR
    if not Path(src).is_dir():
        raise HTTPException(400, f'Không tìm thấy thư mục: {src}')
    from . import loader, pipeline

    def log(m):
        REBUILD['log'].append(m)

    def job():
        REBUILD.update(running=True, log=[], error=None, finished=None)
        try:
            pipeline.step_cog(src, body.force, log=log)
            pipeline.step_fill(force=body.force, log=log)
            loader.step_db(force=body.force, log=log)
            loader.step_web(log=log)
            CACHE.clear()
            TILE_CACHE.clear()
            _STORE_STATS['t'] = 0.0
        except BaseException as e:  # noqa: BLE001 (SystemExit từ pipeline cũng phải báo lỗi)
            REBUILD['error'] = str(e)
            log('LỖI: ' + str(e))
        finally:
            REBUILD.update(running=False, finished=time.strftime('%H:%M:%S'))
    with get_conn() as conn:
        repo.log_action(conn, admin['id'], admin['u'], f'Xử lý lại dữ liệu từ {src}')
    threading.Thread(target=job, daemon=True).start()
    return {'ok': True}


@app.get('/api/admin/rebuild', tags=['Hệ thống'], summary='Trạng thái xử lý dữ liệu')
def rebuild_status(admin=Depends(require_admin)):
    return {**REBUILD, 'log': REBUILD['log'][-400:]}


@app.post('/api/tools/calculate', tags=['Hệ thống'],
          summary='Tính NDVI, LST, TVDI từ ảnh .tif nhiều kênh (Red, NIR, Thermal) -> Excel (admin)')
def calculate(file: UploadFile = File(...), admin=Depends(require_admin)):
    import pandas as pd
    import rasterio
    from rasterio.io import MemoryFile
    if not file.filename.lower().endswith(('.tif', '.tiff')):
        raise HTTPException(400, 'Chỉ hỗ trợ file .tif')
    data = file.file.read()
    try:
        with MemoryFile(data) as mem, mem.open() as src:
            if src.count < 3:
                raise HTTPException(400, 'Ảnh cần ít nhất 3 kênh (Red, NIR, Thermal)')
            red, nir, thermal = (src.read(i).astype('float32') for i in (1, 2, 3))
    except rasterio.errors.RasterioIOError:
        raise HTTPException(400, 'File không phải GeoTIFF hợp lệ')
    with np.errstate(divide='ignore', invalid='ignore'):
        ndvi = np.where(nir + red == 0, np.nan, (nir - red) / (nir + red))
        lst = thermal
        lo, hi = np.nanmin(lst), np.nanmax(lst)
        tvdi = np.zeros_like(lst) if hi == lo else (lst - lo) / (hi - lo)
    rows = []
    for name, arr in (('NDVI', ndvi), ('LST', lst), ('TVDI', tvdi)):
        v = arr[np.isfinite(arr)]
        rows.append({'Chỉ số': name, 'Min': float(v.min()) if v.size else None, 'Max': float(v.max()) if v.size else None,
                     'Mean': float(v.mean()) if v.size else None, 'Std': float(v.std()) if v.size else None})
    buf = io.BytesIO()
    pd.DataFrame(rows).to_excel(buf, index=False, engine='openpyxl')
    with get_conn() as conn:
        repo.log_action(conn, admin['id'], admin['u'], f'Xử lý ảnh {file.filename}')
    return Response(buf.getvalue(), media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                    headers={'Content-Disposition': 'attachment; filename="KetQua_ChiSoVienTham.xlsx"'})


# =====================================================================
# PHỤC VỤ GIAO DIỆN WEBGIS (chỉ các file công khai, không lộ backend/.env)
# =====================================================================
@app.get('/', include_in_schema=False)
def root():
    return RedirectResponse('/webgis_v2.html')


for _name in ('webgis_v2.html', 'index.html', 'saigon.geojson'):
    def _make(name=_name):
        def serve():
            return FileResponse(config.ROOT / name, headers={'Cache-Control': 'no-cache'})
        return serve
    app.add_api_route('/' + _name, _make(), include_in_schema=False)

class NoCacheStatic(StaticFiles):
    """File tĩnh luôn được trình duyệt hỏi lại máy chủ (ETag -> 304 nếu không đổi):
    sửa CSS/JS xong chỉ cần tải lại trang, không bị dùng bản cũ trong bộ nhớ đệm."""

    async def get_response(self, path, scope):
        resp = await super().get_response(path, scope)
        resp.headers['Cache-Control'] = 'no-cache'
        return resp


app.mount('/assets', NoCacheStatic(directory=config.ROOT / 'assets'), name='assets')
if config.WEB_DATA_DIR.exists():
    app.mount('/data', NoCacheStatic(directory=config.WEB_DATA_DIR), name='data')


@app.exception_handler(psycopg2.Error)
def _db_exc(request: Request, exc: psycopg2.Error):
    return JSONResponse({'detail': f'Lỗi CSDL: {str(exc).strip()}'}, status_code=500)


def main():
    import uvicorn
    print(f'GEO BIG DATA API  ->  WebGIS: http://{config.API_HOST}:{config.API_PORT}/   ·   Swagger: http://{config.API_HOST}:{config.API_PORT}/docs')
    uvicorn.run(app, host=config.API_HOST, port=config.API_PORT, log_level='warning')


if __name__ == '__main__':
    main()
