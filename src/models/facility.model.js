const pool = require('../config/database');
const { ROLES } = require('../constants/roles');
const { httpError } = require('../utils/booking-time');

const CENTRAL_DISTRICTS = Object.freeze(['Hải Châu', 'Thanh Khê', 'Sơn Trà']);

function hasGlobalOwnerAccess(user) {
  if (!user || !Array.isArray(user.roles)) return false;
  return user.roles.some((r) => r.code === ROLES.OWNER);
}

function getManagedFacilityIds(user) {
  if (!user || !Array.isArray(user.roles)) return [];
  const ids = user.roles
    .filter((r) => r.code === ROLES.FACILITY_MANAGER && r.facility_id != null)
    .map((r) => Number(r.facility_id));
  return Array.from(new Set(ids));
}

function canAccessFacility(user, facilityId) {
  if (hasGlobalOwnerAccess(user)) return true;
  const managedIds = getManagedFacilityIds(user);
  return managedIds.includes(Number(facilityId));
}

async function listAreas() {
  const [rows] = await pool.execute(
    `SELECT code, name FROM facility_areas ORDER BY name ASC`
  );
  return rows;
}

async function listAccessibleFacilities(user) {
  if (hasGlobalOwnerAccess(user)) {
    const [rows] = await pool.execute(
      `SELECT f.id, f.code, f.name, f.address, f.district_label, f.ward_name,
              f.area_code, fa.name AS area_name, f.contact_phone, f.status
       FROM facilities f
       LEFT JOIN facility_areas fa ON fa.code = f.area_code
       ORDER BY f.name ASC`
    );
    return rows;
  }

  const managedIds = getManagedFacilityIds(user);
  if (managedIds.length === 0) return [];

  const placeholders = managedIds.map(() => '?').join(', ');
  const [rows] = await pool.execute(
    `SELECT f.id, f.code, f.name, f.address, f.district_label, f.ward_name,
            f.area_code, fa.name AS area_name, f.contact_phone, f.status
     FROM facilities f
     LEFT JOIN facility_areas fa ON fa.code = f.area_code
     WHERE f.id IN (${placeholders})
     ORDER BY f.name ASC`,
    managedIds
  );
  return rows;
}

async function findById(facilityId) {
  const [rows] = await pool.execute(
    `SELECT f.id, f.created_by, f.code, f.name, f.address, f.district_label, f.ward_name,
            f.area_code, fa.name AS area_name, f.latitude, f.longitude,
            f.contact_phone, f.status, f.created_at
     FROM facilities f
     LEFT JOIN facility_areas fa ON fa.code = f.area_code
     WHERE f.id = ?
     LIMIT 1`,
    [facilityId]
  );
  return rows[0] || null;
}

async function listFacilitiesForOwner(filters = {}) {
  const conditions = [];
  const params = [];

  if (filters.q && String(filters.q).trim()) {
    const kw = `%${String(filters.q).trim()}%`;
    conditions.push(`(f.name LIKE ? OR f.code LIKE ? OR f.address LIKE ? OR f.ward_name LIKE ? OR f.district_label LIKE ?)`);
    params.push(kw, kw, kw, kw, kw);
  }

  if (filters.areaCode && String(filters.areaCode).trim()) {
    conditions.push(`f.area_code = ?`);
    params.push(String(filters.areaCode).trim());
  }

  if (filters.status && ['ACTIVE', 'SUSPENDED', 'INACTIVE'].includes(filters.status)) {
    conditions.push(`f.status = ?`);
    params.push(filters.status);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const [rows] = await pool.execute(
    `SELECT f.id, f.code, f.name, f.address, f.district_label, f.ward_name,
            f.area_code, fa.name AS area_name, f.latitude, f.longitude,
            f.contact_phone, f.status, f.created_at,
            (SELECT COUNT(*) FROM courts c WHERE c.facility_id = f.id) AS total_courts,
            (SELECT COUNT(*) FROM courts c WHERE c.facility_id = f.id AND c.status = 'ACTIVE') AS active_courts,
            fma.id AS current_assignment_id,
            fma.decision_ref AS current_decision_ref,
            fma.starts_at AS current_manager_since,
            e.id AS current_manager_employee_id,
            e.employee_code AS current_manager_code,
            e.full_name AS current_manager_name,
            e.user_id AS current_manager_user_id,
            u.email AS current_manager_email,
            CASE
              WHEN e.user_id IS NOT NULL
                AND has_effective_role(e.user_id, 'FACILITY_MANAGER', f.id, UTC_TIMESTAMP(6)) = 1
              THEN 1 ELSE 0
            END AS manager_role_granted
     FROM facilities f
     LEFT JOIN facility_areas fa ON fa.code = f.area_code
     LEFT JOIN facility_manager_assignments fma
       ON fma.id = (
         SELECT a.id
         FROM facility_manager_assignments a
         WHERE a.facility_id = f.id
           AND a.starts_at <= UTC_TIMESTAMP(6)
           AND (a.ends_at IS NULL OR a.ends_at > UTC_TIMESTAMP(6))
         ORDER BY a.starts_at DESC, a.id DESC
         LIMIT 1
       )
     LEFT JOIN employees e ON e.id = fma.employee_id
     LEFT JOIN users u ON u.id = e.user_id
     ${whereClause}
     ORDER BY (f.code = 'DEMO_DN') ASC, f.created_at DESC, f.id DESC`,
    params
  );

  return rows;
}

async function createFacility({
  actorId,
  code,
  name,
  address,
  districtLabel = null,
  wardName = '',
  areaCode,
  latitude = null,
  longitude = null,
  contactPhone = null
}) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[dupCode]] = await conn.execute(
      `SELECT id FROM facilities WHERE code = ? LIMIT 1`,
      [code]
    );
    if (dupCode) {
      const err = httpError(409, `Mã cơ sở "${code}" đã tồn tại trong hệ thống.`);
      err.field = 'code';
      throw err;
    }

    const [[areaRow]] = await conn.execute(
      `SELECT code, name FROM facility_areas WHERE code = ? LIMIT 1`,
      [areaCode]
    );
    if (!areaRow) {
      const err = httpError(422, 'Mã phường/khu vực không thuộc danh mục hợp lệ.');
      err.field = 'area_code';
      throw err;
    }

    const finalWardName = wardName && wardName.trim() ? wardName.trim() : `Phường ${areaRow.name}`;

    const [insertRes] = await conn.execute(
      `INSERT INTO facilities
        (created_by, code, name, address, district_label, ward_name, area_code, latitude, longitude, contact_phone, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`,
      [
        actorId,
        code,
        name,
        address,
        districtLabel,
        finalWardName,
        areaRow.code,
        latitude,
        longitude,
        contactPhone
      ]
    );
    const facilityId = insertRes.insertId;

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'FACILITY_CREATED', 'facilities', ?, JSON_OBJECT('code', ?, 'name', ?, 'area_code', ?))`,
      [actorId, facilityId, String(facilityId), code, name, areaRow.code]
    );

    await conn.commit();
    return facilityId;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function updateFacility({
  actorId,
  facilityId,
  code,
  name,
  address,
  districtLabel = null,
  wardName = '',
  areaCode,
  latitude = null,
  longitude = null,
  contactPhone = null
}) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[existing]] = await conn.execute(
      `SELECT id, code FROM facilities WHERE id = ? LIMIT 1 FOR UPDATE`,
      [facilityId]
    );
    if (!existing) {
      throw httpError(404, 'Không tìm thấy cơ sở thể thao cần cập nhật.');
    }

    const [[dupCode]] = await conn.execute(
      `SELECT id FROM facilities WHERE code = ? AND id <> ? LIMIT 1`,
      [code, facilityId]
    );
    if (dupCode) {
      const err = httpError(409, `Mã cơ sở "${code}" đã được sử dụng cho cơ sở khác.`);
      err.field = 'code';
      throw err;
    }

    const [[areaRow]] = await conn.execute(
      `SELECT code, name FROM facility_areas WHERE code = ? LIMIT 1`,
      [areaCode]
    );
    if (!areaRow) {
      const err = httpError(422, 'Mã phường/khu vực không thuộc danh mục hợp lệ.');
      err.field = 'area_code';
      throw err;
    }

    const finalWardName = wardName && wardName.trim() ? wardName.trim() : `Phường ${areaRow.name}`;

    await conn.execute(
      `UPDATE facilities
       SET code = ?, name = ?, address = ?, district_label = ?, ward_name = ?,
           area_code = ?, latitude = ?, longitude = ?, contact_phone = ?
       WHERE id = ?`,
      [
        code,
        name,
        address,
        districtLabel,
        finalWardName,
        areaRow.code,
        latitude,
        longitude,
        contactPhone,
        facilityId
      ]
    );

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'FACILITY_UPDATED', 'facilities', ?, JSON_OBJECT('code', ?, 'name', ?, 'area_code', ?))`,
      [actorId, facilityId, String(facilityId), code, name, areaRow.code]
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function getManagerAppointmentContext(facilityId) {
  const facility = await findById(facilityId);
  if (!facility) return null;

  const [[assignments], [employees]] = await Promise.all([
    pool.execute(
      `SELECT fma.id, fma.facility_id, fma.employee_id, fma.appointed_by,
              fma.decision_ref, fma.starts_at, fma.ends_at,
              e.employee_code, e.full_name AS employee_name, e.phone AS employee_phone,
              e.status AS employee_status, e.user_id AS employee_user_id,
              eu.email AS employee_email, eu.status AS employee_user_status,
              au.full_name AS appointed_by_name,
              CASE
                WHEN fma.starts_at <= UTC_TIMESTAMP(6)
                  AND (fma.ends_at IS NULL OR fma.ends_at > UTC_TIMESTAMP(6))
                THEN 'ACTIVE'
                WHEN fma.starts_at > UTC_TIMESTAMP(6)
                THEN 'UPCOMING'
                ELSE 'ENDED'
              END AS tenure_state,
              CASE
                WHEN e.user_id IS NOT NULL
                  AND EXISTS (
                    SELECT 1 FROM user_role_grants g
                    JOIN roles r ON r.id = g.role_id AND r.code = 'FACILITY_MANAGER'
                    WHERE g.user_id = e.user_id
                      AND g.facility_id = fma.facility_id
                      AND g.manager_assignment_id = fma.id
                      AND g.revoked_at IS NULL
                  )
                THEN 1 ELSE 0
              END AS has_role_grant
       FROM facility_manager_assignments fma
       JOIN employees e ON e.id = fma.employee_id
       LEFT JOIN users eu ON eu.id = e.user_id
       LEFT JOIN users au ON au.id = fma.appointed_by
       WHERE fma.facility_id = ?
       ORDER BY fma.starts_at DESC, fma.id DESC`,
      [facilityId]
    ),
    pool.execute(
      `SELECT e.id, e.user_id, e.employee_code, e.full_name, e.phone, e.status,
              u.email AS user_email, u.status AS user_status
       FROM employees e
       LEFT JOIN users u ON u.id = e.user_id
       WHERE e.status = 'ACTIVE'
       ORDER BY e.full_name ASC`
    )
  ]);

  const currentAssignment = assignments.find((a) => a.tenure_state === 'ACTIVE') || null;

  return {
    facility,
    currentAssignment,
    assignments,
    employees
  };
}

async function appointFacilityManager({
  actorId,
  facilityId,
  employeeId,
  decisionRef,
  startsAt,
  endsAt = null
}) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Lock facility row to serialize manager appointments
    const [[facility]] = await conn.execute(
      `SELECT id, code, name, status FROM facilities WHERE id = ? LIMIT 1 FOR UPDATE`,
      [facilityId]
    );
    if (!facility) {
      throw httpError(404, 'Không tìm thấy cơ sở thể thao.');
    }

    const [[employee]] = await conn.execute(
      `SELECT id, user_id, employee_code, full_name, status FROM employees WHERE id = ? LIMIT 1 FOR UPDATE`,
      [employeeId]
    );
    if (!employee) {
      const err = httpError(404, 'Không tìm thấy hồ sơ nhân viên được chọn.');
      err.field = 'employee_id';
      throw err;
    }
    if (employee.status !== 'ACTIVE') {
      const err = httpError(409, 'Chỉ có thể bổ nhiệm nhân viên đang ở trạng thái hoạt động.');
      err.field = 'employee_id';
      throw err;
    }

    // Check existing appointments overlapping [startsAt, endsAt)
    const [overlaps] = await conn.execute(
      `SELECT id, employee_id, decision_ref, starts_at, ends_at
       FROM facility_manager_assignments
       WHERE facility_id = ?
         AND (ends_at IS NULL OR ? < ends_at)
         AND (? IS NULL OR starts_at < ?)
       ORDER BY starts_at DESC
       FOR UPDATE`,
      [facilityId, startsAt, endsAt, endsAt]
    );

    const endedPreviousIds = [];
    for (const prev of overlaps) {
      const prevStart = new Date(prev.starts_at);
      if (prevStart < startsAt) {
        await conn.execute(
          `UPDATE facility_manager_assignments SET ends_at = ? WHERE id = ?`,
          [startsAt, prev.id]
        );
        endedPreviousIds.push(prev.id);
      } else {
        throw httpError(
          409,
          `Thời điểm bắt đầu bổ nhiệm bị chồng lấn với quyết định "${prev.decision_ref}". Vui lòng chọn thời điểm bắt đầu muộn hơn nhiệm kỳ hiện có.`
        );
      }
    }

    const [insertRes] = await conn.execute(
      `INSERT INTO facility_manager_assignments
        (facility_id, employee_id, appointed_by, decision_ref, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [facilityId, employeeId, actorId, decisionRef, startsAt, endsAt]
    );
    const assignmentId = insertRes.insertId;

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'FACILITY_MANAGER_APPOINTED', 'facility_manager_assignments', ?, ?)`,
      [
        actorId,
        facilityId,
        String(assignmentId),
        JSON.stringify({
          employee_id: employee.id,
          employee_code: employee.employee_code,
          decision_ref: decisionRef,
          ended_previous_ids: endedPreviousIds
        })
      ]
    );

    await conn.commit();
    return {
      assignmentId,
      employee,
      endedPreviousCount: endedPreviousIds.length
    };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  CENTRAL_DISTRICTS,
  hasGlobalOwnerAccess,
  getManagedFacilityIds,
  canAccessFacility,
  listAreas,
  listAccessibleFacilities,
  findById,
  listFacilitiesForOwner,
  createFacility,
  updateFacility,
  getManagerAppointmentContext,
  appointFacilityManager
};
