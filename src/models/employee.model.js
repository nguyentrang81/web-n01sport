const pool = require('../config/database');
const facilityModel = require('./facility.model');
const { httpError } = require('../utils/booking-time');

async function listForUser(user, { facilityId = null, q = '', position = '', status = '' } = {}) {
  const isOwner = facilityModel.hasGlobalOwnerAccess(user);
  const facilities = await facilityModel.listAccessibleFacilities(user);
  const allowedIds = facilities.map((f) => Number(f.id));

  if (facilityId && !isOwner && !allowedIds.includes(Number(facilityId))) {
    throw httpError(403, 'Bạn không có quyền xem nhân sự của cơ sở này.');
  }

  if (!isOwner && !allowedIds.length) {
    return { facilities: [], employees: [], assignments: [] };
  }

  const targetFacilityIds = facilityId ? [Number(facilityId)] : allowedIds;
  const normalizedPos = ['RECEPTIONIST', 'TECHNICAL', 'CLEANING'].includes(position) ? position : '';
  const normalizedStatus = ['ACTIVE', 'INACTIVE'].includes(status) ? status : '';
  const empParams = [];
  let empWhere = '';

  if (!isOwner || facilityId) {
    const ph = targetFacilityIds.map(() => '?').join(',');
    empWhere += ` AND (
      EXISTS (
        SELECT 1 FROM facility_staff_assignments fsa
        WHERE fsa.employee_id = e.id AND fsa.facility_id IN (${ph})
      )
      OR EXISTS (
        SELECT 1 FROM audit_logs al
        WHERE al.entity_type = 'employees'
          AND al.entity_key = CAST(e.id AS CHAR)
          AND al.facility_id IN (${ph})
      )
    )`;
    empParams.push(...targetFacilityIds, ...targetFacilityIds);
  }

  if (normalizedPos) {
    empWhere += ` AND EXISTS (
      SELECT 1 FROM facility_staff_assignments fsa_pos
      WHERE fsa_pos.employee_id = e.id AND fsa_pos.position_code = ?
        AND (fsa_pos.ends_at IS NULL OR fsa_pos.ends_at > UTC_TIMESTAMP(6))
    )`;
    empParams.push(normalizedPos);
  }

  if (normalizedStatus) {
    empWhere += ` AND e.status = ?`;
    empParams.push(normalizedStatus);
  }

  if (q) {
    const kw = `%${q}%`;
    empWhere += ` AND (e.full_name LIKE ? OR e.employee_code LIKE ? OR e.phone LIKE ?)`;
    empParams.push(kw, kw, kw);
  }

  const assignParams = [];
  let assignWhere = '';
  if (!isOwner || facilityId) {
    const ph = targetFacilityIds.map(() => '?').join(',');
    assignWhere += ` AND fsa.facility_id IN (${ph})`;
    assignParams.push(...targetFacilityIds);
  }
  if (normalizedPos) {
    assignWhere += ` AND fsa.position_code = ?`;
    assignParams.push(normalizedPos);
  }

  const [[employees], [assignments]] = await Promise.all([
    pool.execute(
      `SELECT e.id, e.user_id, e.employee_code, e.full_name, e.phone, e.status, e.created_at,
              u.email AS user_email
       FROM employees e
       LEFT JOIN users u ON u.id = e.user_id
       WHERE 1=1${empWhere}
       ORDER BY e.id DESC
       LIMIT 100`,
      empParams
    ),
    pool.execute(
      `SELECT fsa.id, fsa.facility_id, fsa.employee_id, fsa.position_code,
              fsa.starts_at, fsa.ends_at, fsa.end_reason,
              f.name AS facility_name, e.employee_code, e.full_name AS employee_name
       FROM facility_staff_assignments fsa
       JOIN facilities f ON f.id = fsa.facility_id
       JOIN employees e ON e.id = fsa.employee_id
       WHERE 1=1${assignWhere}
       ORDER BY fsa.ends_at IS NULL DESC, fsa.starts_at DESC, fsa.id DESC
       LIMIT 120`,
      assignParams
    )
  ]);

  const byEmployee = new Map();
  for (const row of assignments) {
    const list = byEmployee.get(Number(row.employee_id)) || [];
    list.push(row);
    byEmployee.set(Number(row.employee_id), list);
  }

  const enrichedEmployees = employees.map((emp) => ({
    ...emp,
    assignments: byEmployee.get(Number(emp.id)) || []
  }));

  return { facilities, employees: enrichedEmployees, assignments };
}

async function findById(employeeId) {
  const [[row]] = await pool.execute(
    `SELECT id, user_id, employee_code, full_name, phone, status, created_at
     FROM employees
     WHERE id = ?
     LIMIT 1`,
    [employeeId]
  );
  return row || null;
}

async function createEmployee({ actor, facilityId, employeeCode, fullName, phone = null, linkEmail = '', positionCode = '' }) {
  const allowed = await facilityModel.canAccessFacility(actor, facilityId);
  if (!allowed) {
    throw httpError(403, 'Bạn không có quyền thêm nhân sự cho cơ sở này.');
  }

  const code = String(employeeCode || '').trim().toUpperCase();
  const name = String(fullName || '').trim();
  const cleanPhone = phone ? String(phone).trim() : null;
  const normalizedEmail = linkEmail ? String(linkEmail).trim().toLowerCase() : '';
  const cleanPosition = ['RECEPTIONIST', 'TECHNICAL', 'CLEANING', 'FACILITY_MANAGER'].includes(String(positionCode || '').toUpperCase())
    ? String(positionCode).toUpperCase()
    : '';

  if (cleanPosition === 'FACILITY_MANAGER' && !facilityModel.hasGlobalOwnerAccess(actor)) {
    throw httpError(403, 'Chỉ Chủ hệ thống (OWNER) mới được bổ nhiệm Quản lý cơ sở.');
  }

  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    throw httpError(422, 'Mã nhân viên gồm 3–40 ký tự chữ in hoa, số, gạch ngang hoặc gạch dưới.');
  }
  if (name.length < 2 || name.length > 150) {
    throw httpError(422, 'Họ tên nhân viên phải từ 2 đến 150 ký tự.');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[dupCode]] = await conn.execute(
      `SELECT id FROM employees WHERE employee_code = ? LIMIT 1`,
      [code]
    );
    if (dupCode) {
      throw httpError(409, 'Mã nhân viên này đã tồn tại trong hệ thống.');
    }

    let linkedUserId = null;
    if (normalizedEmail) {
      const [[userRow]] = await conn.execute(
        `SELECT id FROM users WHERE LOWER(email) = ? AND status = 'ACTIVE' LIMIT 1`,
        [normalizedEmail]
      );
      if (!userRow) {
        throw httpError(422, 'Không tìm thấy tài khoản người dùng đang hoạt động khớp với email đã nhập.');
      }
      const [[dupUser]] = await conn.execute(
        `SELECT id FROM employees WHERE user_id = ? LIMIT 1`,
        [userRow.id]
      );
      if (dupUser) {
        throw httpError(409, 'Tài khoản email này đã được gắn với một hồ sơ nhân viên khác.');
      }
      linkedUserId = userRow.id;
    }

    const [insertRes] = await conn.execute(
      `INSERT INTO employees (user_id, employee_code, full_name, phone, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [linkedUserId, code, name, cleanPhone]
    );
    const employeeId = insertRes.insertId;

    if (cleanPosition === 'FACILITY_MANAGER') {
      if (!linkedUserId) {
        throw httpError(422, 'Cần nhập Email tài khoản đang hoạt động để bổ nhiệm Quản lý cơ sở.');
      }
      const [[existingMgr]] = await conn.execute(
        `SELECT id FROM facility_manager_assignments WHERE facility_id = ? AND ends_at IS NULL LIMIT 1`,
        [facilityId]
      );
      if (existingMgr) {
        throw httpError(409, 'Cơ sở này hiện đã có Quản lý cơ sở đang phụ trách.');
      }
      const decisionRef = `QD-BN-${code}-${Date.now().toString().slice(-4)}`;
      const [mgrRes] = await conn.execute(
        `INSERT INTO facility_manager_assignments (facility_id, employee_id, appointed_by, decision_ref, starts_at)
         VALUES (?, ?, ?, ?, UTC_TIMESTAMP(6))`,
        [facilityId, employeeId, actor.id, decisionRef]
      );
      const [[mgrRole]] = await conn.execute(`SELECT id FROM roles WHERE code = 'FACILITY_MANAGER' LIMIT 1`);
      if (mgrRole) {
        const [[existingGrant]] = await conn.execute(
          `SELECT id FROM user_role_grants WHERE user_id = ? AND role_id = ? AND facility_id = ? AND revoked_at IS NULL LIMIT 1`,
          [linkedUserId, mgrRole.id, facilityId]
        );
        if (!existingGrant) {
          await conn.execute(
            `INSERT INTO user_role_grants (user_id, role_id, facility_id, manager_assignment_id, granted_by, granted_at, reason)
             VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(6), ?)`,
            [linkedUserId, mgrRole.id, facilityId, mgrRes.insertId, actor.id, `Bổ nhiệm Quản lý cơ sở (${decisionRef})`]
          );
        }
      }
    } else if (['RECEPTIONIST', 'TECHNICAL', 'CLEANING'].includes(cleanPosition)) {
      const [assignRes] = await conn.execute(
        `INSERT INTO facility_staff_assignments (facility_id, employee_id, assigned_by, position_code, starts_at)
         VALUES (?, ?, ?, ?, UTC_TIMESTAMP(6))`,
        [facilityId, employeeId, actor.id, cleanPosition]
      );
      if (linkedUserId) {
        const [[staffRole]] = await conn.execute(`SELECT id FROM roles WHERE code = 'STAFF' LIMIT 1`);
        if (staffRole) {
          const [[existingGrant]] = await conn.execute(
            `SELECT id FROM user_role_grants WHERE user_id = ? AND role_id = ? AND facility_id = ? AND revoked_at IS NULL LIMIT 1`,
            [linkedUserId, staffRole.id, facilityId]
          );
          if (!existingGrant) {
            await conn.execute(
              `INSERT INTO user_role_grants (user_id, role_id, facility_id, staff_assignment_id, granted_by, granted_at, reason)
               VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(6), ?)`,
              [linkedUserId, staffRole.id, facilityId, assignRes.insertId, actor.id, `Phân công vị trí ${cleanPosition} khi tạo nhân viên`]
            );
          }
        }
      }
    }

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'EMPLOYEE_CREATED', 'employees', ?, ?)`,
      [actor.id, facilityId, String(employeeId), JSON.stringify({ employeeCode: code, linkedUserId, positionCode: cleanPosition || null })]
    );

    await conn.commit();
    return employeeId;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function assignReceptionist({ actor, employeeId, facilityId, positionCode = 'RECEPTIONIST', startsAt, endsAt = null }) {
  const allowed = await facilityModel.canAccessFacility(actor, facilityId);
  if (!allowed) {
    throw httpError(403, 'Bạn không có quyền phân công nhân sự tại cơ sở này.');
  }

  const validPositions = ['RECEPTIONIST', 'TECHNICAL', 'CLEANING'];
  const safePosition = validPositions.includes(String(positionCode || '').toUpperCase())
    ? String(positionCode).toUpperCase()
    : 'RECEPTIONIST';

  if (!(startsAt instanceof Date) || Number.isNaN(+startsAt)) {
    throw httpError(422, 'Thời điểm bắt đầu phân công không hợp lệ.');
  }
  if (endsAt !== null && (!(endsAt instanceof Date) || Number.isNaN(+endsAt) || endsAt <= startsAt)) {
    throw httpError(422, 'Thời điểm kết thúc phân công phải sau thời điểm bắt đầu.');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[emp]] = await conn.execute(
      `SELECT id, user_id, employee_code, status FROM employees WHERE id = ? LIMIT 1`,
      [employeeId]
    );
    if (!emp) {
      throw httpError(404, 'Không tìm thấy hồ sơ nhân viên.');
    }
    if (emp.status !== 'ACTIVE') {
      throw httpError(409, 'Chỉ có thể phân công nhân viên đang hoạt động (ACTIVE).');
    }
    if (emp.user_id && Number(emp.user_id) === Number(actor.id)) {
      throw httpError(403, 'Không được tự phân công chính tài khoản đang đăng nhập.');
    }

    const [assignRes] = await conn.execute(
      `INSERT INTO facility_staff_assignments (facility_id, employee_id, assigned_by, position_code, starts_at, ends_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [facilityId, employeeId, actor.id, safePosition, startsAt, endsAt]
    );
    const assignmentId = assignRes.insertId;

    if (emp.user_id) {
      const [[staffRole]] = await conn.execute(`SELECT id FROM roles WHERE code = 'STAFF' LIMIT 1`);
      if (staffRole) {
        const [[existingGrant]] = await conn.execute(
          `SELECT id FROM user_role_grants WHERE user_id = ? AND role_id = ? AND facility_id = ? AND revoked_at IS NULL LIMIT 1`,
          [emp.user_id, staffRole.id, facilityId]
        );
        if (!existingGrant) {
          await conn.execute(
            `INSERT INTO user_role_grants (user_id, role_id, facility_id, staff_assignment_id, granted_by, granted_at, reason)
             VALUES (?, ?, ?, ?, ?, UTC_TIMESTAMP(6), ?)`,
            [emp.user_id, staffRole.id, facilityId, assignmentId, actor.id, `Phân công vị trí ${safePosition} tại cơ sở`]
          );
        }
      }
    }

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'STAFF_RECEPTIONIST_ASSIGNED', 'facility_staff_assignments', ?, ?)`,
      [actor.id, facilityId, String(assignmentId), JSON.stringify({ employeeId, positionCode: safePosition })]
    );

    await conn.commit();
    return assignmentId;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  listForUser,
  findById,
  createEmployee,
  assignReceptionist
};
