const pool = require('../config/database');
const courts = require('../models/court.model');
const { id, httpError } = require('../utils/booking-time');

const url = '/chu-he-thong/dia-ban-co-so';

async function areas(req, res) {
  const [[facilities], options] = await Promise.all([
    pool.execute(`SELECT id,code,name,address,district_label,ward_name,area_code,contact_phone,status FROM facilities
       WHERE code<>'DEMO_DN' ORDER BY id DESC`),
    courts.listAreas()
  ]);
  return res.render('owner/facilities/areas', { pageTitle: 'Quản lý cơ sở & Địa bàn · N01SPORT', facilities, options });
}

async function create(req, res) {
  const code = typeof req.body.code === 'string' ? req.body.code.trim().toUpperCase() : '';
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const address = typeof req.body.address === 'string' ? req.body.address.trim() : '';
  const areaCode = typeof req.body.area_code === 'string' ? req.body.area_code.trim() : '';
  const districtLabel = typeof req.body.district_label === 'string' ? req.body.district_label.trim().slice(0, 80) : '';
  const contactPhone = typeof req.body.contact_phone === 'string' ? req.body.contact_phone.trim().slice(0, 20) : '';

  if (!/^[A-Z0-9_]{2,32}$/.test(code)) {
    req.setFlash('error', 'Mã cơ sở phải gồm 2–32 ký tự chữ in hoa, số hoặc gạch dưới (vd: DN_NGUHANHSON).');
    return res.redirect(303, url);
  }
  if (!name || name.length > 150 || !address || address.length > 255) {
    req.setFlash('error', 'Vui lòng nhập đầy đủ Tên cơ sở và Địa chỉ hợp lệ.');
    return res.redirect(303, url);
  }

  const [[area]] = await pool.execute('SELECT code, name FROM facility_areas WHERE code = ? LIMIT 1', [areaCode]);
  if (!area) {
    req.setFlash('error', 'Vui lòng chọn khu vực / phường hợp lệ.');
    return res.redirect(303, url);
  }

  try {
    const [result] = await pool.execute(
      `INSERT INTO facilities (created_by, code, name, address, district_label, ward_name, area_code, contact_phone, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [req.user.id, code, name, address, districtLabel || area.name, area.name, area.code, contactPhone || null]
    );
    await pool.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
       VALUES (?, 'FACILITY_CREATED', 'facilities', ?, JSON_OBJECT('code', ?, 'name', ?, 'area_code', ?))`,
      [req.user.id, String(result.insertId), code, name, area.code]
    ).catch(() => {});
    req.setFlash('success', `Đã thêm cụm cơ sở mới "${name}" (${code}).`);
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      req.setFlash('error', `Mã cơ sở "${code}" đã tồn tại. Vui lòng chọn mã khác.`);
    } else {
      throw err;
    }
  }
  return res.redirect(303, url);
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

module.exports = { areas, create, assignArea };
