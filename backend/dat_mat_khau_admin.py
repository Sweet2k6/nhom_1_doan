"""
ĐẶT LẠI MẬT KHẨU TÀI KHOẢN QUẢN TRỊ (admin)
==========================================
Chạy: bấm đúp  dat_mat_khau_admin.bat   (hoặc: python -m backend.dat_mat_khau_admin)

- Đổi mật khẩu admin trong PostgreSQL (bảng app_user, băm PBKDF2-SHA256) và đăng xuất mọi phiên cũ của admin.
  Nếu CSDL chưa có tài khoản admin thì tạo mới.
- Đổi luôn mã băm admin của chế độ không máy chủ (assets/js/backend.js, mở web tĩnh / GitHub Pages)
  để hai chế độ dùng chung một mật khẩu.
Mật khẩu gốc không được lưu ở đâu cả, chỉ lưu mã băm.
"""
import getpass
import hashlib
import re
import sys

from . import config, db

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')


def ask_password():
    while True:
        pw = getpass.getpass('Mật khẩu mới cho admin (tối thiểu 6 ký tự, khi gõ không hiện chữ): ')
        if len(pw) < 6:
            print('  Mật khẩu quá ngắn, nhập lại.')
            continue
        if getpass.getpass('Nhập lại mật khẩu: ') != pw:
            print('  Hai lần nhập không khớp, nhập lại.')
            continue
        return pw


def update_database(pw):
    conn = db.connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT user_id FROM app_user WHERE username = 'admin'")
            r = cur.fetchone()
            if r:
                uid = r[0]
                cur.execute("UPDATE app_user SET password_hash = %s, role = 'admin' WHERE user_id = %s", (db.hash_password(pw), uid))
            else:
                cur.execute("""INSERT INTO app_user (username, full_name, password_hash, role)
                               VALUES ('admin', 'Quản trị viên', %s, 'admin') RETURNING user_id""", (db.hash_password(pw),))
                uid = cur.fetchone()[0]
            cur.execute('DELETE FROM user_session WHERE user_id = %s', (uid,))
            cur.execute("INSERT INTO activity_log (user_id, username, action) VALUES (%s, 'admin', 'Đặt lại mật khẩu quản trị')", (uid,))
        conn.commit()
    finally:
        conn.close()


def update_static_hash(pw):
    """Chế độ không máy chủ kiểm tra mật khẩu bằng sha256('admin::mật khẩu::webgis-tk13')."""
    h = hashlib.sha256(f'admin::{pw}::webgis-tk13'.encode('utf-8')).hexdigest()
    js = config.ROOT / 'assets' / 'js' / 'backend.js'
    s = js.read_text(encoding='utf-8')
    js.write_text(re.sub(r"ADMIN_HASH: '[0-9a-f]{64}'", f"ADMIN_HASH: '{h}'", s), encoding='utf-8')
    py = config.BACKEND_DIR / 'db.py'
    t = py.read_text(encoding='utf-8')
    py.write_text(re.sub(r"LEGACY_ADMIN_HASH = '[0-9a-f]{64}'", f"LEGACY_ADMIN_HASH = '{h}'", t), encoding='utf-8')


def main():
    print('ĐẶT LẠI MẬT KHẨU TÀI KHOẢN QUẢN TRỊ (tên đăng nhập: admin)\n')
    pw = ask_password()
    try:
        update_database(pw)
        print('- Đã đổi mật khẩu admin trong CSDL PostgreSQL (các phiên đăng nhập cũ của admin đã bị huỷ).')
    except Exception as e:  # noqa: BLE001
        print(f'- Chưa đổi được trong CSDL: {e}')
        print('  (Nếu chưa cài CSDL thì bỏ qua; web chạy không máy chủ vẫn dùng mật khẩu mới.)')
    update_static_hash(pw)
    print('- Đã đổi mật khẩu admin cho chế độ không máy chủ (assets/js/backend.js).')
    print('\nXong. Mở web, đăng nhập bằng tên "admin" và mật khẩu vừa đặt.')


if __name__ == '__main__':
    main()
