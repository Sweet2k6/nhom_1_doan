"""Kết nối PostgreSQL/PostGIS + khởi tạo CSDL, lược đồ, tài khoản mặc định."""
import hashlib
import hmac
import secrets

import psycopg2
import psycopg2.extras
from psycopg2 import sql

from . import config

SCHEMA_FILE = config.BACKEND_DIR / 'schema.sql'


class DbError(RuntimeError):
    pass


def connect(dbname=None):
    params = dict(config.DB)
    if dbname:
        params['dbname'] = dbname
    try:
        conn = psycopg2.connect(connect_timeout=5, application_name='geobigdata', **params)
    except UnicodeDecodeError:
        # PostgreSQL cài tiếng Việt trả thông báo lỗi (sai mật khẩu…) theo bảng mã Windows -> psycopg2 không giải mã được
        raise DbError(f'Không kết nối được PostgreSQL {params["host"]}:{params["port"]} '
                      f'(sai mật khẩu user "{params["user"]}" hoặc CSDL "{params["dbname"]}" chưa có). '
                      'Kiểm tra backend/.env')
    except psycopg2.OperationalError as e:
        raise DbError(f'Không kết nối được PostgreSQL {params["host"]}:{params["port"]}/{params["dbname"]}: '
                      f'{str(e).strip()}  -> kiểm tra PostgreSQL đã chạy và thông tin trong backend/.env')
    conn.set_client_encoding('UTF8')
    return conn


def ensure_database(log=print):
    """Tạo CSDL (vd. geobigdata) nếu chưa có. Trả về True nếu vừa tạo."""
    name = config.DB['dbname']
    c = connect('postgres')
    c.autocommit = True
    try:
        with c.cursor() as cur:
            cur.execute('SELECT 1 FROM pg_database WHERE datname = %s', (name,))
            if cur.fetchone():
                return False
            cur.execute(sql.SQL('CREATE DATABASE {} ENCODING {} TEMPLATE template0').format(
                sql.Identifier(name), sql.Literal('UTF8')))
            log(f'Đã tạo CSDL "{name}"')
            return True
    finally:
        c.close()


def apply_schema(conn):
    with conn.cursor() as cur:
        cur.execute(SCHEMA_FILE.read_text(encoding='utf-8'))
    conn.commit()


# ---------------------------------------------------------------------
# MẬT KHẨU: PBKDF2-SHA256 (200 000 vòng, salt ngẫu nhiên 16 byte)
# ---------------------------------------------------------------------
PBKDF2_ROUNDS = 200_000


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    dk = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), salt, PBKDF2_ROUNDS)
    return f'pbkdf2_sha256${PBKDF2_ROUNDS}${salt.hex()}${dk.hex()}'


def verify_password(password: str, stored: str, username: str = '') -> bool:
    try:
        algo, rest = stored.split('$', 1)
        if algo == 'pbkdf2_sha256':
            rounds, salt, h = rest.split('$')
            dk = hashlib.pbkdf2_hmac('sha256', password.encode('utf-8'), bytes.fromhex(salt), int(rounds))
            return hmac.compare_digest(dk.hex(), h)
        if algo == 'legacy_sha256':
            # mã băm của phiên bản web tĩnh cũ: sha256("user::mật khẩu::webgis-tk13")
            dk = hashlib.sha256(f'{username}::{password}::webgis-tk13'.encode('utf-8')).hexdigest()
            return hmac.compare_digest(dk, rest)
    except (ValueError, TypeError):
        return False
    return False


# Mã băm mật khẩu admin của bản web cũ (giữ nguyên để admin dùng mật khẩu đang dùng);
# lần đăng nhập đầu tiên sẽ tự nâng cấp sang PBKDF2.
LEGACY_ADMIN_HASH = 'acdf0566df99f0edcd44e53b4352234d73d754e887e0bccf1b150755326d5d92'


def seed_users(conn, log=print):
    with conn.cursor() as cur:
        cur.execute('SELECT count(*) FROM app_user')
        if cur.fetchone()[0]:
            return
        cur.execute("""INSERT INTO app_user (username, full_name, password_hash, role) VALUES
                       ('admin', 'Quản trị viên', %s, 'admin'),
                       ('nguoidung', 'Người dùng', %s, 'user')""",
                    ('legacy_sha256$' + LEGACY_ADMIN_HASH, hash_password('123456')))
    conn.commit()
    log('Đã tạo tài khoản mặc định: admin (mật khẩu admin như bản web cũ), nguoidung / 123456')


def set_setting(conn, key, value):
    with conn.cursor() as cur:
        cur.execute("""INSERT INTO system_setting (key, value, updated_at) VALUES (%s, %s, now())
                       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
                    (key, psycopg2.extras.Json(value)))


def get_setting(conn, key, default=None):
    with conn.cursor() as cur:
        cur.execute('SELECT value FROM system_setting WHERE key = %s', (key,))
        r = cur.fetchone()
        return r[0] if r else default
