const pool = require('../config/database');
const courts = require('../models/court.model');
const { id, httpError } = require('../utils/booking-time');

const url = '/chu-he-thong/dia-ban-co-so';

async function areas(req, res) {
  const [[facilities], options] = await Promise.all([
    pool.execute(`SELECT id,code,name,address,ward_name,area_code FROM facilities
       WHERE code<>'DEMO_DN' ORDER BY name`),
    courts.listAreas()
  ]);
  return res.render('owner/facilities/areas', { pageTitle: 'Phường của cơ sở', facilities, options });
}

async function assignArea(req, res) {
  const facilityId = id(req.params.id);
  const area = typeof req.body.area_code === 'string' ? req.body.area_code : '';
  const [result] = await pool.execute(`UPDATE facilities f JOIN facility_areas a ON a.code=?
    SET f.area_code=a.code WHERE f.id=? AND f.code<>'DEMO_DN'`,[area,facilityId]);
  if (!result.affectedRows) throw httpError(422, 'Cơ sở hoặc mã phường không hợp lệ.');
  req.setFlash('success', 'Đã cập nhật phường của cơ sở.');
  return res.redirect(303,url);
}

module.exports = { areas, assignArea };
