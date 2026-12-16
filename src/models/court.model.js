const pool = require('../config/database');
const facilityModel = require('./facility.model');

const WEEKDAY_LABELS = Object.freeze({
  1: 'Thứ Hai',
  2: 'Thứ Ba',
  3: 'Thứ Tư',
  4: 'Thứ Năm',
  5: 'Thứ Sáu',
  6: 'Thứ Bảy',
  7: 'Chủ Nhật'
});

async function listSportTypes() {
  const [rows] = await pool.execute(
    `SELECT id, name FROM sport_types ORDER BY name ASC`
  );
  return rows;
}

async function listAmenities() {
  const [rows] = await pool.execute(
    `SELECT id, name FROM amenities ORDER BY name ASC`
  );
  return rows;
}

async function listCourtsForUser(user, filters = {}) {
  const accessibleFacilities = await facilityModel.listAccessibleFacilities(user);
  if (accessibleFacilities.length === 0) return [];

  const allowedIds = accessibleFacilities.map((f) => Number(f.id));
  const params = [];
  const conditions = [];

  if (!facilityModel.hasGlobalOwnerAccess(user)) {
    const ph = allowedIds.map(() => '?').join(', ');
    conditions.push(`c.facility_id IN (${ph})`);
    params.push(...allowedIds);
  }

  if (filters.facilityId) {
    const requestedFacilityId = Number(filters.facilityId);
    if (allowedIds.includes(requestedFacilityId)) {
      conditions.push(`c.facility_id = ?`);
      params.push(requestedFacilityId);
    } else {
      return [];
    }
  }

  if (filters.sportTypeId) {
    conditions.push(`c.sport_type_id = ?`);
    params.push(Number(filters.sportTypeId));
  }

  if (filters.status) {
    conditions.push(`c.status = ?`);
    params.push(String(filters.status));
  }

  if (filters.q && String(filters.q).trim()) {
    const kw = `%${String(filters.q).trim()}%`;
    conditions.push(`(c.name LIKE ? OR c.code LIKE ? OR f.name LIKE ?)`);
    params.push(kw, kw, kw);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await pool.execute(
    `SELECT c.id, c.facility_id, c.sport_type_id, c.code, c.name, c.description, c.status,
            f.name AS facility_name, f.code AS facility_code, f.ward_name,
            s.name AS sport_name,
            (SELECT MIN(cp.hourly_rate)
             FROM court_prices cp
             WHERE cp.court_id = c.id AND cp.approval = 'APPROVED'
               AND (cp.valid_to IS NULL OR cp.valid_to > DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR))) AS min_rate,
            (SELECT MAX(cp.hourly_rate)
             FROM court_prices cp
             WHERE cp.court_id = c.id AND cp.approval = 'APPROVED'
               AND (cp.valid_to IS NULL OR cp.valid_to > DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR))) AS max_rate,
            (SELECT COUNT(*) FROM court_hours ch
             WHERE ch.court_id = c.id
               AND (ch.valid_to IS NULL OR ch.valid_to > DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR))) AS active_hour_rules
     FROM courts c
     JOIN facilities f ON f.id = c.facility_id
     JOIN sport_types s ON s.id = c.sport_type_id
     ${whereClause}
     ORDER BY f.name ASC, c.code ASC`,
    params
  );

  return rows;
}

async function findCourtById(courtId) {
  const [rows] = await pool.execute(
    `SELECT c.id, c.facility_id, c.sport_type_id, c.code, c.name, c.description, c.status,
            f.name AS facility_name, f.code AS facility_code, f.address AS facility_address,
            f.district_label, f.ward_name, f.contact_phone, f.latitude, f.longitude,
            s.name AS sport_name,
            (SELECT MIN(cp.hourly_rate)
             FROM court_prices cp
             WHERE cp.court_id = c.id AND cp.approval = 'APPROVED'
               AND (cp.valid_to IS NULL OR cp.valid_to > DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR))) AS min_rate,
            (SELECT MAX(cp.hourly_rate)
             FROM court_prices cp
             WHERE cp.court_id = c.id AND cp.approval = 'APPROVED'
               AND (cp.valid_to IS NULL OR cp.valid_to > DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR))) AS max_rate
     FROM courts c
     JOIN facilities f ON f.id = c.facility_id
     JOIN sport_types s ON s.id = c.sport_type_id
     WHERE c.id = ?
     LIMIT 1`,
    [courtId]
  );
  if (!rows[0]) return null;

  const [amenityRows] = await pool.execute(
    `SELECT a.id, a.name
     FROM court_amenities ca
     JOIN amenities a ON a.id = ca.amenity_id
     WHERE ca.court_id = ?
     ORDER BY a.name ASC`,
    [courtId]
  );

  const [hourRows] = await pool.execute(
    `SELECT id, court_id, weekday, opens_at, closes_at,
            DATE_FORMAT(valid_from, '%Y-%m-%d') AS valid_from_str,
            DATE_FORMAT(valid_to, '%Y-%m-%d') AS valid_to_str
     FROM court_hours
     WHERE court_id = ?
     ORDER BY weekday ASC, valid_from DESC, opens_at ASC`,
    [courtId]
  );

  const [priceRows] = await pool.execute(
    `SELECT cp.id, cp.court_id, cp.weekday, cp.starts_time, cp.ends_time, cp.hourly_rate,
            DATE_FORMAT(cp.valid_from, '%Y-%m-%d') AS valid_from_str,
            DATE_FORMAT(cp.valid_to, '%Y-%m-%d') AS valid_to_str,
            cp.approval, cp.decided_at, cp.decision_note,
            u.full_name AS decided_by_name
     FROM court_prices cp
     LEFT JOIN users u ON u.id = cp.decided_by
     WHERE cp.court_id = ?
     ORDER BY cp.weekday ASC, cp.starts_time ASC, cp.valid_from DESC`,
    [courtId]
  );

  return {
    ...rows[0],
    amenities: amenityRows,
    amenityIds: amenityRows.map((a) => Number(a.id)),
    hours: hourRows,
    prices: priceRows
  };
}

async function listImages(courtId) {
  const [rows] = await pool.execute(
    'SELECT image_url FROM court_images WHERE court_id=? ORDER BY sort_order,id', [courtId]
  );
  return rows.filter(row => /^(https?:\/\/|\/(?!\/))/i.test(row.image_url));
}

async function listAreas() {
  const [rows] = await pool.execute('SELECT code,name FROM facility_areas ORDER BY name');
  return rows;
}

async function searchPublicCourts(filters = {}) {
  const { q, mon, khuVuc, facilityId, minPrice, maxPrice, day, sort } = filters;
  const conditions = ["c.status='ACTIVE'", "f.status='ACTIVE'", "f.code<>'DEMO_DN'"];
  const params = [day || null];

  if (q) {
    conditions.push('(c.name LIKE ? OR f.name LIKE ? OR f.address LIKE ? OR a.name LIKE ?)');
    params.push(...Array(4).fill('%' + q + '%'));
  }
  for (const [value, condition] of [[mon, 'c.sport_type_id=?'], [facilityId, 'f.id=?']]) {
    if (value) {
      conditions.push(condition);
      params.push(value);
    }
  }
  if (khuVuc) {
    conditions.push('(a.code=? OR f.district_label=(SELECT fa.name FROM facility_areas fa WHERE fa.code=? LIMIT 1))');
    params.push(khuVuc, khuVuc);
  }
  if (minPrice !== undefined) { conditions.push('r.min_rate>=?'); params.push(minPrice); }
  if (maxPrice !== undefined) { conditions.push('r.min_rate<=?'); params.push(maxPrice); }

  const common = `WITH d AS (SELECT COALESCE(CAST(? AS DATE), DATE(UTC_TIMESTAMP()+INTERVAL 7 HOUR)) AS day),
    rates AS (
      SELECT cp.court_id,MIN(cp.hourly_rate) AS min_rate,MAX(cp.hourly_rate) AS max_rate
      FROM court_prices cp CROSS JOIN d
      WHERE cp.approval='APPROVED' AND cp.weekday=WEEKDAY(d.day)+1
        AND cp.valid_from<=d.day AND (cp.valid_to IS NULL OR d.day<cp.valid_to)
      GROUP BY cp.court_id
    )`;
  const from = `FROM courts c JOIN facilities f ON f.id=c.facility_id
    JOIN facility_areas a ON a.code=f.area_code JOIN sport_types s ON s.id=c.sport_type_id
    LEFT JOIN rates r ON r.court_id=c.id CROSS JOIN d
    WHERE ${conditions.join(' AND ')}`;
  const priceOrder = sort === 'price_asc' ? 'r.min_rate IS NULL,r.min_rate ASC,' :
    sort === 'price_desc' ? 'r.min_rate IS NULL,r.min_rate DESC,' : '';
  const paging = filters.page ? 'LIMIT ? OFFSET ?' : '';
  const limit = 12;
  const query = `${common}
    SELECT c.id,c.facility_id,c.code,c.name,c.description,s.name AS sport_name,f.name AS facility_name,
      f.code AS facility_code,f.address AS facility_address,a.name AS ward_name,f.contact_phone,
      r.min_rate,r.max_rate,
      (SELECT CONCAT(DATE_FORMAT(MIN(h.opens_at),'%H:%i'),' – ',DATE_FORMAT(MAX(h.closes_at),'%H:%i'))
       FROM court_hours h WHERE h.court_id=c.id AND h.weekday=WEEKDAY(d.day)+1
         AND h.valid_from<=d.day AND (h.valid_to IS NULL OR d.day<h.valid_to)) AS open_hours_label
    ${from} ORDER BY ${priceOrder} f.id,c.id ${paging}`;
  const queryParams = filters.page ? [...params,limit,(filters.page-1)*limit] : params;
  const [rows] = await pool.execute(query,queryParams);

  if (rows.length) {
    const courtIds = rows.map(row => row.id);
    const [amenities] = await pool.execute(
      `SELECT ca.court_id,a.name FROM court_amenities ca JOIN amenities a ON a.id=ca.amenity_id
        WHERE ca.court_id IN (${courtIds.map(() => '?').join(',')}) ORDER BY a.id`, courtIds
    );
    const byCourt = new Map();
    for (const amenity of amenities) {
      if (!byCourt.has(amenity.court_id)) byCourt.set(amenity.court_id, []);
      byCourt.get(amenity.court_id).push(amenity.name);
    }
    for (const row of rows) row.amenityNames = byCourt.get(row.id) || [];
  }
  if (!filters.page) return rows;

  const [[count]] = await pool.execute(`${common} SELECT COUNT(*) AS total ${from}`,params);
  return { rows, total: Number(count.total), pages: Math.max(1, Math.ceil(Number(count.total)/limit)) };
}

async function createCourt({
  actorId,
  facilityId,
  sportTypeId,
  code,
  name,
  description,
  amenityIds = [],
  defaultOpensAt = '04:00:00',
  defaultClosesAt = '22:00:00'
}) {
  const cleanCode = String(code).trim().toUpperCase();
  const cleanName = String(name).trim();
  const cleanDesc = description ? String(description).trim() : null;

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [dupRows] = await connection.execute(
      `SELECT id FROM courts WHERE facility_id = ? AND code = ? LIMIT 1`,
      [facilityId, cleanCode]
    );
    if (dupRows.length > 0) {
      const err = new Error(`Mã sân "${cleanCode}" đã tồn tại tại cơ sở này.`);
      err.field = 'code';
      throw err;
    }

    const [result] = await connection.execute(
      `INSERT INTO courts (facility_id, sport_type_id, code, name, description, status)
       VALUES (?, ?, ?, ?, ?, 'ACTIVE')`,
      [facilityId, sportTypeId, cleanCode, cleanName, cleanDesc]
    );
    const courtId = result.insertId;

    if (Array.isArray(amenityIds) && amenityIds.length > 0) {
      for (const rawAmId of amenityIds) {
        const amId = Number(rawAmId);
        if (amId > 0) {
          await connection.execute(
            `INSERT IGNORE INTO court_amenities (court_id, amenity_id) VALUES (?, ?)`,
            [courtId, amId]
          );
        }
      }
    }

    if (defaultOpensAt && defaultClosesAt) {
      for (let wd = 1; wd <= 7; wd++) {
        await connection.execute(
          `INSERT INTO court_hours (court_id, weekday, opens_at, closes_at, valid_from)
           VALUES (?, ?, ?, ?, DATE(UTC_TIMESTAMP() + INTERVAL 7 HOUR))`,
          [courtId, wd, defaultOpensAt, defaultClosesAt]
        );
      }
    }

    await connection.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'COURT_CREATED', 'courts', ?, JSON_OBJECT('code', ?, 'name', ?))`,
      [actorId, facilityId, String(courtId), cleanCode, cleanName]
    );

    await connection.commit();
    return courtId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function updateCourt({
  actorId,
  courtId,
  sportTypeId,
  code,
  name,
  description,
  amenityIds = []
}) {
  const cleanCode = String(code).trim().toUpperCase();
  const cleanName = String(name).trim();
  const cleanDesc = description ? String(description).trim() : null;

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [existingRows] = await connection.execute(
      `SELECT id, facility_id, code FROM courts WHERE id = ? LIMIT 1 FOR UPDATE`,
      [courtId]
    );
    if (!existingRows[0]) {
      throw new Error('Không tìm thấy sân cần cập nhật.');
    }
    const facilityId = existingRows[0].facility_id;

    const [dupRows] = await connection.execute(
      `SELECT id FROM courts WHERE facility_id = ? AND code = ? AND id <> ? LIMIT 1`,
      [facilityId, cleanCode, courtId]
    );
    if (dupRows.length > 0) {
      const err = new Error(`Mã sân "${cleanCode}" đã được sử dụng cho sân khác tại cơ sở này.`);
      err.field = 'code';
      throw err;
    }

    // Trigger courts_update_guard requires facility_id to remain unchanged
    await connection.execute(
      `UPDATE courts
       SET sport_type_id = ?, code = ?, name = ?, description = ?
       WHERE id = ?`,
      [sportTypeId, cleanCode, cleanName, cleanDesc, courtId]
    );

    await connection.execute(
      `DELETE FROM court_amenities WHERE court_id = ?`,
      [courtId]
    );

    if (Array.isArray(amenityIds) && amenityIds.length > 0) {
      for (const rawAmId of amenityIds) {
        const amId = Number(rawAmId);
        if (amId > 0) {
          await connection.execute(
            `INSERT IGNORE INTO court_amenities (court_id, amenity_id) VALUES (?, ?)`,
            [courtId, amId]
          );
        }
      }
    }

    await connection.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'COURT_UPDATED', 'courts', ?, JSON_OBJECT('code', ?, 'name', ?))`,
      [actorId, facilityId, String(courtId), cleanCode, cleanName]
    );

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function configureCourtOperatingHours({
  actorId,
  courtId,
  facilityId,
  weekdays = [],
  opensAt,
  closesAt,
  validFrom,
  validTo = null
}) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    for (const rawWd of weekdays) {
      const weekday = Number(rawWd);
      if (weekday < 1 || weekday > 7) continue;

      // Update any existing rule on the same court & weekday to prevent overlap trigger error
      const [existingRules] = await connection.execute(
        `SELECT id, DATE_FORMAT(valid_from, '%Y-%m-%d') AS vf
         FROM court_hours
         WHERE court_id = ? AND weekday = ?
           AND (valid_to IS NULL OR ? < valid_to)
           AND (? IS NULL OR valid_from < ?)
         ORDER BY valid_from DESC FOR UPDATE`,
        [courtId, weekday, validFrom, validTo, validTo]
      );

      if (existingRules.length === 1) {
        await connection.execute(
          `UPDATE court_hours
           SET opens_at = ?, closes_at = ?, valid_from = ?, valid_to = ?
           WHERE id = ?`,
          [opensAt, closesAt, validFrom, validTo || null, existingRules[0].id]
        );
      } else if (existingRules.length === 0) {
        await connection.execute(
          `INSERT INTO court_hours (court_id, weekday, opens_at, closes_at, valid_from, valid_to)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [courtId, weekday, opensAt, closesAt, validFrom, validTo || null]
        );
      } else {
        // Close older rules before validFrom if valid_from < validFrom, and update the latest
        const primaryRule = existingRules[0];
        for (let i = 1; i < existingRules.length; i++) {
          if (existingRules[i].vf < validFrom) {
            await connection.execute(
              `UPDATE court_hours SET valid_to = ? WHERE id = ?`,
              [validFrom, existingRules[i].id]
            );
          }
        }
        await connection.execute(
          `UPDATE court_hours
           SET opens_at = ?, closes_at = ?, valid_from = ?, valid_to = ?
           WHERE id = ?`,
          [opensAt, closesAt, validFrom, validTo || null, primaryRule.id]
        );
      }
    }

    await connection.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'COURT_HOURS_UPDATED', 'courts', ?, JSON_OBJECT('opens_at', ?, 'closes_at', ?, 'valid_from', ?))`,
      [actorId, facilityId, String(courtId), opensAt, closesAt, validFrom]
    );

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function getCourtCalendarData({ courtId, fromDate, toDate }) {
  // Opening hours
  const [hours] = await pool.execute(
    `SELECT id, weekday, opens_at, closes_at,
            DATE_FORMAT(valid_from, '%Y-%m-%d') AS valid_from_str,
            DATE_FORMAT(valid_to, '%Y-%m-%d') AS valid_to_str
     FROM court_hours
     WHERE court_id = ?
       AND valid_from <= ?
       AND (valid_to IS NULL OR valid_to > ?)
     ORDER BY weekday ASC, opens_at ASC`,
    [courtId, toDate, fromDate]
  );

  // Convert local Vietnam date range [fromDate 00:00 +07, toDate 23:59:59 +07] to UTC for bookings & blocks
  const [bookings] = await pool.execute(
    `SELECT b.id, b.code, b.status, b.amount_due,
            b.start_at, b.end_at,
            DATE_FORMAT(b.start_at + INTERVAL 7 HOUR, '%Y-%m-%d') AS local_date,
            DATE_FORMAT(b.start_at + INTERVAL 7 HOUR, '%H:%i') AS start_local_time,
            DATE_FORMAT(b.end_at + INTERVAL 7 HOUR, '%H:%i') AS end_local_time,
            cu.full_name AS customer_name, cu.phone AS customer_phone
     FROM bookings b
     JOIN customers cu ON cu.id = b.customer_id
     WHERE b.court_id = ?
       AND b.start_at < TIMESTAMP(?, '23:59:59') - INTERVAL 7 HOUR
       AND b.end_at > TIMESTAMP(?, '00:00:00') - INTERVAL 7 HOUR
       AND (b.status IN ('CONFIRMED', 'CHECKED_IN', 'COMPLETED')
         OR (b.status = 'PENDING_PAYMENT' AND b.expires_at > UTC_TIMESTAMP(6)))
     ORDER BY b.start_at ASC`,
    [courtId, toDate, fromDate]
  );

  const [blocks] = await pool.execute(
    `SELECT cb.id, cb.incident_id, cb.reason, cb.starts_at, LEAST(cb.ends_at, COALESCE(cb.released_at, cb.ends_at)) AS effective_end_at,
            DATE_FORMAT(cb.starts_at + INTERVAL 7 HOUR, '%Y-%m-%d') AS local_date,
            DATE_FORMAT(cb.starts_at + INTERVAL 7 HOUR, '%H:%i') AS start_local_time,
            DATE_FORMAT(LEAST(cb.ends_at, COALESCE(cb.released_at, cb.ends_at)) + INTERVAL 7 HOUR, '%H:%i') AS end_local_time
     FROM court_blocks cb
     WHERE cb.court_id = ?
       AND cb.starts_at < TIMESTAMP(?, '23:59:59') - INTERVAL 7 HOUR
       AND LEAST(cb.ends_at, COALESCE(cb.released_at, cb.ends_at)) > TIMESTAMP(?, '00:00:00') - INTERVAL 7 HOUR
     ORDER BY cb.starts_at ASC`,
    [courtId, toDate, fromDate]
  );

  const [prices] = await pool.execute(
    `SELECT id, weekday, starts_time, ends_time, hourly_rate, decision_note,
            DATE_FORMAT(valid_from, '%Y-%m-%d') AS valid_from_str,
            DATE_FORMAT(valid_to, '%Y-%m-%d') AS valid_to_str
     FROM court_prices
     WHERE court_id = ?
       AND approval = 'APPROVED'
       AND valid_from <= ?
       AND (valid_to IS NULL OR valid_to > ?)
     ORDER BY weekday ASC, starts_time ASC`,
    [courtId, toDate, fromDate]
  );

  return { hours, bookings, blocks, prices };
}

async function listActivePrices({ user, courtId = null, facilityId = null, activeDate = null }) {
  const accessibleFacilities = await facilityModel.listAccessibleFacilities(user);
  if (accessibleFacilities.length === 0) return [];
  const allowedFacilityIds = accessibleFacilities.map((f) => Number(f.id));

  const targetDate = activeDate || new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const conditions = [
    `cp.approval = 'APPROVED'`,
    `cp.valid_from <= ?`,
    `(cp.valid_to IS NULL OR ? < cp.valid_to)`
  ];
  const params = [targetDate, targetDate];

  if (!facilityModel.hasGlobalOwnerAccess(user)) {
    const ph = allowedFacilityIds.map(() => '?').join(', ');
    conditions.push(`c.facility_id IN (${ph})`);
    params.push(...allowedFacilityIds);
  }

  if (facilityId && allowedFacilityIds.includes(Number(facilityId))) {
    conditions.push(`c.facility_id = ?`);
    params.push(Number(facilityId));
  }

  if (courtId) {
    conditions.push(`cp.court_id = ?`);
    params.push(Number(courtId));
  }

  const [rows] = await pool.execute(
    `SELECT cp.id, cp.court_id, cp.weekday, cp.starts_time, cp.ends_time, cp.hourly_rate,
            DATE_FORMAT(cp.valid_from, '%Y-%m-%d') AS valid_from_str,
            DATE_FORMAT(cp.valid_to, '%Y-%m-%d') AS valid_to_str,
            cp.approval, cp.decided_at, cp.decision_note,
            c.code AS court_code, c.name AS court_name, c.facility_id,
            f.name AS facility_name, f.code AS facility_code,
            s.name AS sport_name,
            u.full_name AS decided_by_name
     FROM court_prices cp
     JOIN courts c ON c.id = cp.court_id
     JOIN facilities f ON f.id = c.facility_id
     JOIN sport_types s ON s.id = c.sport_type_id
     LEFT JOIN users u ON u.id = cp.decided_by
     WHERE ${conditions.join(' AND ')}
     ORDER BY f.name ASC, c.code ASC, cp.weekday ASC, cp.starts_time ASC`,
    params
  );

  return rows;
}

async function createOwnerApprovedPrices({
  ownerId,
  courtId,
  weekdays = [],
  startsTime,
  endsTime,
  hourlyRate,
  validFrom,
  validTo = null,
  decisionNote = null
}) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [courtRows] = await connection.execute(
      `SELECT id, facility_id, code, name FROM courts WHERE id = ? LIMIT 1 FOR UPDATE`,
      [courtId]
    );
    if (!courtRows[0]) {
      throw new Error('Không tìm thấy sân thể thao được chọn.');
    }

    let createdCount = 0;
    for (const rawWd of weekdays) {
      const weekday = Number(rawWd);
      if (weekday < 1 || weekday > 7) continue;

      // Check overlapping approved prices so we can close previous version if valid_from < new validFrom
      const [overlaps] = await connection.execute(
        `SELECT id, DATE_FORMAT(valid_from, '%Y-%m-%d') AS vf, starts_time, ends_time
         FROM court_prices
         WHERE court_id = ? AND weekday = ?
           AND approval = 'APPROVED'
           AND (valid_to IS NULL OR ? < valid_to)
           AND (? IS NULL OR valid_from < ?)
           AND starts_time < ? AND ? < ends_time
         FOR UPDATE`,
        [courtId, weekday, validFrom, validTo, validTo, endsTime, startsTime]
      );

      let supersedesId = null;
      for (const ov of overlaps) {
        if (ov.vf < validFrom) {
          // Trigger court_prices_version_guard allows updating valid_to on an APPROVED price to close it
          await connection.execute(
            `UPDATE court_prices SET valid_to = ? WHERE id = ?`,
            [validFrom, ov.id]
          );
          supersedesId = ov.id;
        } else {
          const wdLabel = WEEKDAY_LABELS[weekday] || `Thứ ${weekday}`;
          const err = new Error(
            `Khung giờ ${startsTime.slice(0, 5)}–${endsTime.slice(0, 5)} (${wdLabel}) bị trùng với một mức giá đang có hiệu lực từ ngày ${ov.vf}. Hãy chọn ngày áp dụng lớn hơn ${ov.vf} để thay thế phiên bản giá cũ, hoặc chọn khung giờ không giao nhau.`
          );
          throw err;
        }
      }

      await connection.execute(
        `INSERT INTO court_prices
          (court_id, supersedes_id, proposed_by, decided_by, weekday, starts_time, ends_time, hourly_rate, valid_from, valid_to, approval, decided_at, decision_note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'APPROVED', UTC_TIMESTAMP(6), ?)`,
        [
          courtId,
          supersedesId,
          ownerId,
          ownerId,
          weekday,
          startsTime,
          endsTime,
          hourlyRate,
          validFrom,
          validTo || null,
          decisionNote || 'Bảng giá tạo trực tiếp bởi Chủ hệ thống'
        ]
      );
      createdCount++;
    }

    await connection.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'COURT_PRICE_CREATED', 'courts', ?, JSON_OBJECT('hourly_rate', ?, 'starts_time', ?, 'ends_time', ?, 'valid_from', ?))`,
      [ownerId, courtRows[0].facility_id, String(courtId), hourlyRate, startsTime, endsTime, validFrom]
    );

    await connection.commit();
    return createdCount;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = {
  WEEKDAY_LABELS,
  listSportTypes,
  listAmenities,
  listCourtsForUser,
  findCourtById,
  searchPublicCourts,
  listAreas,
  listImages,
  createCourt,
  updateCourt,
  configureCourtOperatingHours,
  getCourtCalendarData,
  listActivePrices,
  createOwnerApprovedPrices
};
