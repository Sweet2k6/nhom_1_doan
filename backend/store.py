"""
OBJECT STORAGE (kho đối tượng kiểu S3/MinIO chạy cục bộ)
=======================================================
Mỗi đối tượng được định danh bằng  bucket + key  (vd. rs-data / cog/LST/2017/LST_2017_01.tif),
giống Amazon S3 / MinIO. Dữ liệu nằm trong thư mục OBJECT_STORE_DIR/<bucket>/<key>.

API (backend/api.py) công bố đối tượng qua HTTP tại  /objects/<bucket>/<key>  và hỗ trợ
HTTP Range Request -> GDAL/rasterio có thể đọc từng khối (tile) của ảnh COG mà không tải cả file,
đúng cơ chế "Cloud Optimized GeoTIFF + Object Storage" của đề tài.
Muốn chuyển sang MinIO thật chỉ cần thay lớp này bằng client S3 (giữ nguyên bucket/key).
"""
import os
import shutil
from pathlib import Path

from . import config


class ObjectStore:
    def __init__(self, root=config.OBJECT_STORE_DIR, bucket=config.BUCKET):
        self.root = Path(root)
        self.bucket = bucket
        self.base = (self.root / bucket).resolve()
        self.base.mkdir(parents=True, exist_ok=True)

    # ----- định danh -----
    def path(self, key: str) -> Path:
        p = (self.base / key).resolve()
        if self.base not in p.parents and p != self.base:
            raise ValueError(f'Khoá không hợp lệ: {key}')
        return p

    def url(self, key: str) -> str:
        return f'/objects/{self.bucket}/{key}'

    # ----- thao tác -----
    def exists(self, key: str) -> bool:
        return self.path(key).is_file()

    def size(self, key: str) -> int:
        return self.path(key).stat().st_size

    def put_file(self, key: str, src, move=False):
        """Ghi đối tượng (nguyên tử: ghi file tạm rồi đổi tên)."""
        dst = self.path(key)
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(dst.name + '.part')
        if move:
            shutil.move(str(src), str(tmp))
        else:
            shutil.copyfile(str(src), str(tmp))
        os.replace(tmp, dst)
        return key

    def put_bytes(self, key: str, data: bytes):
        dst = self.path(key)
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name(dst.name + '.part')
        tmp.write_bytes(data)
        os.replace(tmp, dst)
        return key

    def delete(self, key: str):
        p = self.path(key)
        if p.exists():
            p.unlink()

    def list(self, prefix: str = ''):
        """Liệt kê khoá theo tiền tố (giống ListObjectsV2)."""
        start = self.path(prefix) if prefix else self.base
        if start.is_file():
            yield prefix
            return
        if not start.exists():
            return
        for p in sorted(start.rglob('*')):
            if p.is_file() and not p.name.endswith('.part'):
                yield p.relative_to(self.base).as_posix()

    def tmp_dir(self) -> Path:
        d = self.root / '_tmp'
        d.mkdir(parents=True, exist_ok=True)
        return d

    def stats(self):
        """Thống kê số đối tượng và dung lượng theo nhóm tiền tố cấp 1-2 (cog/LST, web/NDVI …).
        Dùng os.scandir: trên Windows kích thước file có sẵn khi liệt kê thư mục (nhanh hơn stat từng file)."""
        out = {}

        def walk(folder, rel):
            with os.scandir(folder) as it:
                for e in it:
                    if e.is_dir(follow_symlinks=False):
                        walk(e.path, rel + [e.name])
                    elif not e.name.endswith('.part'):
                        parts = rel + [e.name]
                        group = '/'.join(parts[:2]) if len(parts) > 2 else parts[0]
                        g = out.setdefault(group, {'objects': 0, 'bytes': 0})
                        g['objects'] += 1
                        g['bytes'] += e.stat(follow_symlinks=False).st_size

        walk(self.base, [])
        return out
