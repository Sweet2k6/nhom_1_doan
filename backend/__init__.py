"""Backend GEO BIG DATA: Object Storage (COG) + PostgreSQL/PostGIS + FastAPI."""
import importlib.util
import os


def _fix_geo_env():
    """Bộ cài PostGIS đặt biến PROJ_LIB / GDAL_DATA toàn hệ thống trỏ tới PROJ/GDAL cũ của nó,
    làm rasterio báo "The EPSG code is unknown". Trỏ lại về dữ liệu đi kèm rasterio."""
    spec = importlib.util.find_spec('rasterio')
    if not spec or not spec.origin:
        return
    base = os.path.dirname(spec.origin)
    proj = os.path.join(base, 'proj_data')
    gdal = os.path.join(base, 'gdal_data')
    if os.path.isdir(proj):
        os.environ['PROJ_LIB'] = proj
        os.environ['PROJ_DATA'] = proj
    if os.path.isdir(gdal):
        os.environ['GDAL_DATA'] = gdal


_fix_geo_env()
