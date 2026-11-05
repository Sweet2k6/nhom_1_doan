/**************************************************************************************
 * GEO BIG DATA – XUẤT ẢNH THÁNG LST / NDVI / TVDI TP.HCM (01/2017 → 10/2026) TỪ GOOGLE EARTH ENGINE
 * (Script tham khảo – dán vào GEE Code Editor: https://code.earthengine.google.com rồi bấm Run)
 *
 * Vì sao dữ liệu cũ thiếu tháng? Landsat chụp lại mỗi 16 ngày; mùa mưa TP.HCM gần như luôn có mây,
 * nếu lọc cả cảnh theo CLOUD_COVER thì nhiều tháng không còn cảnh nào. Script này lấy thêm tháng bằng cách:
 *   1) Gộp Landsat 8 + Landsat 9 (từ 11/2021) -> 8 ngày có 1 lượt chụp thay vì 16 ngày
 *   2) Che mây theo TỪNG PIXEL (QA_PIXEL) thay vì bỏ cả cảnh -> giữ lại phần không mây
 *   3) Ghép trung vị (median) mọi cảnh trong tháng; chỗ còn mây để NoData (-9999)
 *   4) Chỉ xuất tháng có >= MIN_COVER % diện tích có pixel sạch
 * Tháng nào mây phủ kín (không vệ tinh quang học nào nhìn thấy mặt đất) thì vẫn không có ảnh -> pipeline nội suy.
 *
 * Ảnh xuất CÙNG LƯỚI với dữ liệu đang dùng (EPSG:32648, 30 m, 4609 x 4386, NoData -9999), tên
 * LST_HCMC_YYYY_MM.tif / NDVI_HCMC_YYYY_MM.tif / TDVI_HCMC_YYYY_MM.tif -> tải từ Google Drive, chép vào
 * "D:/data tiff" rồi: chay_webgis.bat > Quản trị > Dữ liệu > "Xử lý dữ liệu" (ảnh thật tự thay tháng nội suy).
 *
 * LƯU Ý: nếu nhóm đã có công thức LST/TVDI riêng theo hướng dẫn của giảng viên, hãy giữ công thức đó
 *        và chỉ áp dụng bước 1–3 (hàm layAnh) để có thêm tháng – tránh lẫn hai cách tính trong một chuỗi.
 **************************************************************************************/

var NAM_DAU = 2017, NAM_CUOI = 2026, THANG_CUOI = 10;   // 01/2017 -> 10/2026
var FOLDER = 'GEE_HCMC_monthly';                           // thư mục trên Google Drive
var MIN_COVER = 5;                                         // % diện tích tối thiểu có pixel sạch
var CRS = 'EPSG:32648';
var TRANSFORM = [30, 0, 644580, 0, -30, 1272690];          // trùng lưới ảnh đang dùng
var REGION = ee.Geometry.Rectangle([644580, 1141110, 782850, 1272690], CRS, false);
// Vùng tính độ phủ & cạnh khô/ướt TVDI. Tốt nhất: tải saigon.geojson lên Assets rồi dùng dòng dưới
var HCMC = REGION;
// var HCMC = ee.FeatureCollection('projects/<du-an-cua-nhom>/assets/saigon').geometry();

// ---- 1 + 2: gộp Landsat 8/9, che mây từng pixel, tính NDVI và LST (°C) ----
function layAnh(img) {
  var qa = img.select('QA_PIXEL');
  // bit 0 fill, 1 mây giãn, 2 mây ti, 3 mây, 4 bóng mây
  var sach = qa.bitwiseAnd(31).eq(0).and(img.select('QA_RADSAT').eq(0));
  var sr = img.select(['SR_B4', 'SR_B5']).multiply(0.0000275).add(-0.2);
  var ndvi = sr.normalizedDifference(['SR_B5', 'SR_B4']).rename('NDVI');
  var lst = img.select('ST_B10').multiply(0.00341802).add(149.0).subtract(273.15).rename('LST');
  return ndvi.addBands(lst).updateMask(sach).copyProperties(img, ['system:time_start']);
}
var anh = ee.ImageCollection('LANDSAT/LC08/C02/T1_L2')
  .merge(ee.ImageCollection('LANDSAT/LC09/C02/T1_L2'))
  .filterBounds(REGION)
  .map(layAnh);

// ---- TVDI: cạnh khô/ướt hồi quy theo các khoảng NDVI (Sandholt et al., 2002) ----
function tinhTVDI(img) {
  var ndvi = img.select('NDVI'), lst = img.select('LST');
  var khoang = ee.List.sequence(0.10, 0.80, 0.05);
  var diem = ee.FeatureCollection(khoang.map(function (b) {
    b = ee.Number(b);
    var trong = ndvi.gte(b.subtract(0.05)).and(ndvi.lt(b));
    var p = lst.updateMask(trong).reduceRegion({
      reducer: ee.Reducer.percentile([1, 99]), geometry: HCMC, scale: 90, maxPixels: 1e10, bestEffort: true
    });
    return ee.Feature(null, { ndvi: b.subtract(0.025), uot: p.get('LST_p1'), kho: p.get('LST_p99') });
  })).filter(ee.Filter.notNull(['uot', 'kho']));
  var kho = ee.Dictionary(diem.reduceColumns(ee.Reducer.linearFit(), ['ndvi', 'kho']));
  var uot = ee.Dictionary(diem.reduceColumns(ee.Reducer.linearFit(), ['ndvi', 'uot']));
  var lmax = ndvi.multiply(ee.Number(kho.get('scale'))).add(ee.Number(kho.get('offset')));
  var lmin = ndvi.multiply(ee.Number(uot.get('scale'))).add(ee.Number(uot.get('offset')));
  return lst.subtract(lmin).divide(lmax.subtract(lmin)).rename('TVDI');
}

function xuat(img, ten) {
  Export.image.toDrive({
    image: img.toFloat(), description: ten, fileNamePrefix: ten, folder: FOLDER,
    region: REGION, crs: CRS, crsTransform: TRANSFORM, maxPixels: 1e13,
    formatOptions: { cloudOptimized: true, noData: -9999 }
  });
}

// ---- 3 + 4: ghép trung vị theo tháng, chỉ tạo tác vụ xuất cho tháng có đủ pixel sạch ----
for (var y = NAM_DAU; y <= NAM_CUOI; y++) {
  for (var m = 1; m <= 12; m++) {
    if (y === NAM_CUOI && m > THANG_CUOI) break;
    (function (y, m) {
      var dau = ee.Date.fromYMD(y, m, 1), cuoi = dau.advance(1, 'month');
      var thang = anh.filterDate(dau, cuoi);
      var ghep = thang.median();
      var phu = ghep.select('LST').mask().reduceRegion({
        reducer: ee.Reducer.mean(), geometry: HCMC, scale: 300, maxPixels: 1e9
      }).get('LST');
      var nhan = y + '_' + (m < 10 ? '0' + m : m);
      ee.Dictionary({ n: thang.size(), phu: phu }).evaluate(function (r, loi) {
        if (loi || !r || !r.n || r.phu === null || r.phu * 100 < MIN_COVER) {
          print('Bỏ qua ' + nhan + ': không có pixel sạch (' + (r ? r.n : 0) + ' cảnh)');
          return;
        }
        print('Tạo tác vụ ' + nhan + ': ' + r.n + ' cảnh, phủ ' + (r.phu * 100).toFixed(1) + '%');
        xuat(ghep.select('LST'), 'LST_HCMC_' + nhan);
        xuat(ghep.select('NDVI'), 'NDVI_HCMC_' + nhan);
        xuat(tinhTVDI(ghep), 'TDVI_HCMC_' + nhan);
      });
    })(y, m);
  }
}
// Sau khi chạy: mở tab "Tasks" (bên phải) và bấm RUN cho các tháng cần lấy.
