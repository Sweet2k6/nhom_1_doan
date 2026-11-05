"""
CÀI ĐẶT LẦN ĐẦU (chạy bằng cai_dat_csdl.bat)
  1. Hỏi thông tin PostgreSQL (mật khẩu user postgres đặt khi cài PostgreSQL), kiểm tra kết nối
  2. Ghi backend/.env
  3. Chạy pipeline: GeoTIFF -> COG (Object Storage) -> nội suy tháng thiếu -> PostgreSQL/PostGIS -> data/ cho web
"""
import getpass
import os
import sys

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

from . import config

ENV = config.BACKEND_DIR / '.env'


def ask(prompt, default):
    v = input(f'{prompt} [{default}]: ').strip()
    return v or default


def main():
    print('=' * 64)
    print(' GEO BIG DATA – CÀI ĐẶT CSDL PostgreSQL/PostGIS')
    print('=' * 64)
    if ENV.exists() and config.DB['password']:
        print(f'Đã có cấu hình {ENV} (CSDL "{config.DB["dbname"]}" tại {config.DB["host"]}:{config.DB["port"]}).')
        if input('Dùng lại cấu hình này? (Y/n): ').strip().lower() in ('n', 'no', 'k', 'khong'):
            ENV.unlink()
    if not ENV.exists() or not config.DB['password']:
        host = ask('Máy chủ PostgreSQL', 'localhost')
        port = ask('Cổng', '5432')
        user = ask('Tài khoản', 'postgres')
        pw = getpass.getpass(f'Mật khẩu của "{user}" (đặt khi cài PostgreSQL, gõ không hiện chữ): ')
        dbname = ask('Tên CSDL sẽ tạo', 'geobigdata')
        raw = ask('Thư mục ảnh GeoTIFF gốc', config.RAW_TIFF_DIR)
        os.environ.update(PGHOST=host, PGPORT=port, PGUSER=user, PGPASSWORD=pw, PGDATABASE=dbname, RAW_TIFF_DIR=raw)
        config.DB.update(host=host, port=int(port), user=user, password=pw, dbname=dbname)
        config.RAW_TIFF_DIR = raw
        from . import db
        try:
            db.connect('postgres').close()
        except db.DbError as e:
            print('\nLỖI:', e)
            print('-> Kiểm tra lại mật khẩu (thử đăng nhập bằng pgAdmin 4) rồi chạy lại.')
            sys.exit(1)
        ENV.write_text('\n'.join([
            '# Tạo bởi cai_dat_csdl.bat – KHÔNG đưa file này lên GitHub (đã có trong .gitignore)',
            f'PGHOST={host}', f'PGPORT={port}', f'PGDATABASE={dbname}', f'PGUSER={user}', f'PGPASSWORD={pw}',
            f'RAW_TIFF_DIR={raw}', 'API_HOST=127.0.0.1', 'API_PORT=8000', '']), encoding='utf-8')
        print(f'Kết nối PostgreSQL thành công – đã lưu cấu hình vào {ENV}')

    from . import pipeline
    print('\nBắt đầu xử lý dữ liệu (lần đầu có thể mất 20–30 phút; các lần sau chỉ xử lý ảnh mới)…\n')
    pipeline.main(['all', '--input', config.RAW_TIFF_DIR])
    print('\nXONG! Mở pgAdmin 4 -> Servers -> PostgreSQL -> Databases -> '
          f'{config.DB["dbname"]} để xem các bảng. Chạy chay_webgis.bat để mở WebGIS.')


if __name__ == '__main__':
    main()
