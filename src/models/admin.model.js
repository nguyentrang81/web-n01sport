const pool = require('../config/database');
const userModel = require('./user.model');
const { ROLES, USER_STATUSES } = require('../constants/roles');
const { httpError } = require('../utils/booking-time');

const SENSITIVE_KEY_PATTERN = /(password|token|secret|hash)/i;

function sanitizeAuditDetails(details) {
  if (details === null || details === undefined) return null;
  let obj = details;
  if (typeof details === 'string') {
    try {
      obj = JSON.parse(details);
    } catch {
      return details;
    }
  }
  if (typeof obj !== 'object' || obj === null) return obj;
  if (Array.isArray(obj)) return obj.map(sanitizeAuditDetails);

  const clean = {};
  for (const [k, v] of Object.entries(obj)) {
    if (SENSITIVE_KEY_PATTERN.test(k)) {
      clean[k] = '[REDACTED]';
    } else {
      clean[k] = sanitizeAuditDetails(v);
    }
  }
  return clean;
}

async function countActiveSystemAdmins(executor = pool) {
  const [[row]] = await executor.execute(
    `SELECT COUNT(DISTINCT u.id) AS total
     FROM users u
     WHERE u.status = 'ACTIVE'
       AND has_effective_role(u.id, 'SYSTEM_ADMIN', NULL, UTC_TIMESTAMP(6)) = 1`
  );
  return Number(row?.total || 0);
}

async function listRoles() {
  const [rows] = await pool.execute(`SELECT id, code, name FROM roles ORDER BY id ASC`);
  return rows;
}

async function listAccounts({ q = '', status = '', roleCode = '', page = 1, limit = 20 } = {}) {
  const conditions = [];
  const params = [];

  if (q && String(q).trim()) {
    const kw = `%${String(q).trim()}%`;
    conditions.push(`(u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ? OR e.employee_code LIKE ?)`);
    params.push(kw, kw, kw, kw);
  }

  if (status && Object.values(USER_STATUSES).includes(status)) {
    conditions.push(`u.status = ?`);
    params.push(status);
  }

  if (roleCode && Object.values(ROLES).includes(roleCode)) {
    conditions.push(
      `EXISTS (
        SELECT 1 FROM user_role_grants g
        JOIN roles r ON r.id = g.role_id
        WHERE g.user_id = u.id
          AND r.code = ?
          AND g.revoked_at IS NULL
          AND has_effective_role(g.user_id, r.code, g.facility_id, UTC_TIMESTAMP(6)) = 1
      )`
    );
    params.push(roleCode);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 5), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  const [[countRow]] = await pool.execute(
    `SELECT COUNT(*) AS total
     FROM users u
     LEFT JOIN employees e ON e.user_id = u.id
     ${whereClause}`,
    params
  );

  const total = Number(countRow?.total || 0);
  const pages = Math.max(1, Math.ceil(total / safeLimit));
  const currentPage = Math.min(safePage, pages);
  const offset = (currentPage - 1) * safeLimit;

  const [users] = await pool.execute(
    `SELECT u.id, u.email, u.phone, u.full_name, u.status, u.created_at,
            e.id AS employee_id, e.employee_code, e.status AS employee_status,
            c.id AS customer_id,
            (SELECT COUNT(*) FROM auth_sessions s
             WHERE s.user_id = u.id AND s.revoked_at IS NULL AND s.expires_at > UTC_TIMESTAMP(6)) AS active_sessions
     FROM users u
     LEFT JOIN employees e ON e.user_id = u.id
     LEFT JOIN customers c ON c.user_id = u.id
     ${whereClause}
     ORDER BY u.id DESC
     LIMIT ${safeLimit} OFFSET ${offset}`,
    params
  );

  let roleMap = new Map();
  if (users.length > 0) {
    const ids = users.map((u) => Number(u.id));
    const ph = ids.map(() => '?').join(', ');
    const [grantRows] = await pool.execute(
      `SELECT DISTINCT g.user_id, r.id AS role_id, r.code, r.name, g.facility_id,
              f.code AS facility_code, f.name AS facility_name
       FROM user_role_grants g
       JOIN roles r ON r.id = g.role_id
       LEFT JOIN facilities f ON f.id = g.facility_id
       WHERE g.user_id IN (${ph})
         AND g.revoked_at IS NULL
         AND has_effective_role(g.user_id, r.code, g.facility_id, UTC_TIMESTAMP(6)) = 1
       ORDER BY r.id ASC, g.facility_id ASC`,
      ids
    );
    for (const gr of grantRows) {
      const list = roleMap.get(Number(gr.user_id)) || [];
      list.push(gr);
      roleMap.set(Number(gr.user_id), list);
    }
  }

  const [summaryRows, activeAdminCount, roles] = await Promise.all([
    pool.execute(
      `SELECT
         COUNT(*) AS total_users,
         SUM(status = 'ACTIVE') AS active_users,
         SUM(status IN ('LOCKED', 'DISABLED')) AS locked_users
       FROM users`
    ),
    countActiveSystemAdmins(),
    listRoles()
  ]);

  const enriched = users.map((u) => ({
    ...u,
    effectiveRoles: roleMap.get(Number(u.id)) || []
  }));

  return {
    accounts: enriched,
    total,
    pages,
    page: currentPage,
    summary: summaryRows[0][0] || { total_users: 0, active_users: 0, locked_users: 0 },
    activeAdminCount,
    roles
  };
}

async function getCreateAccountFormContext() {
  const [[unlinkedEmployees], [unlinkedUsers], roles] = await Promise.all([
    pool.execute(
      `SELECT e.id, e.employee_code, e.full_name, e.phone, e.status,
              (SELECT COUNT(*) FROM facility_manager_assignments fma
               WHERE fma.employee_id = e.id AND fma.starts_at <= UTC_TIMESTAMP(6)
                 AND (fma.ends_at IS NULL OR fma.ends_at > UTC_TIMESTAMP(6))) AS active_manager_appointments,
              (SELECT COUNT(*) FROM facility_staff_assignments fsa
               WHERE fsa.employee_id = e.id AND fsa.starts_at <= UTC_TIMESTAMP(6)
                 AND (fsa.ends_at IS NULL OR fsa.ends_at > UTC_TIMESTAMP(6))) AS active_staff_assignments
       FROM employees e
       WHERE e.user_id IS NULL AND e.status = 'ACTIVE'
       ORDER BY e.id DESC`
    ),
    pool.execute(
      `SELECT u.id, u.full_name, u.email, u.phone
       FROM users u
       LEFT JOIN employees e ON e.user_id = u.id
       WHERE u.status = 'ACTIVE' AND e.id IS NULL
       ORDER BY u.id DESC
       LIMIT 150`
    ),
    listRoles()
  ]);

  return {
    unlinkedEmployees,
    unlinkedUsers,
    roles
  };
}

async function createOrLinkInternalAccount({
  actorId,
  mode,
  existingUserId = null,
  fullName = '',
  email = null,
  phone = null,
  password = '',
  employeeId = null,
  newEmployeeCode = null,
  initialRoleCode = null,
  reason = null
}) {
  const conn = await pool.getConnection();
  let targetUserId = null;
  let linkedEmployeeCode = null;

  try {
    await conn.beginTransaction();

    if (mode === 'link') {
      const [[userRow]] = await conn.execute(
        `SELECT id, full_name, status FROM users WHERE id = ? LIMIT 1 FOR UPDATE`,
        [existingUserId]
      );
      if (!userRow) {
        const err = httpError(404, 'Không tìm thấy tài khoản người dùng cần liên kết.');
        err.field = 'existing_user_id';
        throw err;
      }
      if (userRow.status !== USER_STATUSES.ACTIVE) {
        const err = httpError(409, 'Chỉ có thể liên kết với tài khoản đang ở trạng thái hoạt động.');
        err.field = 'existing_user_id';
        throw err;
      }

      const [[alreadyLinked]] = await conn.execute(
        `SELECT id, employee_code FROM employees WHERE user_id = ? LIMIT 1`,
        [existingUserId]
      );
      if (alreadyLinked) {
        const err = httpError(409, `Tài khoản này đã được liên kết với hồ sơ nhân viên ${alreadyLinked.employee_code}.`);
        err.field = 'existing_user_id';
        throw err;
      }

      const [[empRow]] = await conn.execute(
        `SELECT id, user_id, employee_code, status FROM employees WHERE id = ? LIMIT 1 FOR UPDATE`,
        [employeeId]
      );
      if (!empRow) {
        const err = httpError(404, 'Không tìm thấy hồ sơ nhân viên được chọn.');
        err.field = 'employee_id';
        throw err;
      }
      if (empRow.user_id !== null) {
        const err = httpError(409, `Hồ sơ nhân viên ${empRow.employee_code} đã có tài khoản liên kết.`);
        err.field = 'employee_id';
        throw err;
      }

      await conn.execute(
        `UPDATE employees SET user_id = ? WHERE id = ?`,
        [existingUserId, employeeId]
      );

      await conn.execute(
        `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
         VALUES (?, 'INTERNAL_ACCOUNT_LINKED', 'users', ?, ?)`,
        [
          actorId,
          String(existingUserId),
          JSON.stringify({
            employee_id: empRow.id,
            employee_code: empRow.employee_code,
            reason: reason || 'Liên kết tài khoản sẵn có với hồ sơ nhân viên'
          })
        ]
      );

      targetUserId = existingUserId;
      linkedEmployeeCode = empRow.employee_code;
      await conn.commit();
      return { userId: targetUserId, linkedEmployeeCode, mode: 'link' };
    }

    // Mode: create new internal account
    const normalizedEmail = userModel.normalizeEmail(email);
    const normalizedPhone = userModel.normalizePhone(phone);

    if (normalizedEmail) {
      const [[dupEmail]] = await conn.execute(
        `SELECT id FROM users WHERE email = ? LIMIT 1`,
        [normalizedEmail]
      );
      if (dupEmail) {
        const err = httpError(409, 'Email này đã được sử dụng bởi tài khoản khác.');
        err.field = 'email';
        throw err;
      }
    }

    if (normalizedPhone) {
      const [[dupPhone]] = await conn.execute(
        `SELECT id FROM users WHERE phone = ? LIMIT 1`,
        [normalizedPhone]
      );
      if (dupPhone) {
        const err = httpError(409, 'Số điện thoại này đã được sử dụng bởi tài khoản khác.');
        err.field = 'phone';
        throw err;
      }
    }

    if (employeeId) {
      const [[empRow]] = await conn.execute(
        `SELECT id, user_id, employee_code, status FROM employees WHERE id = ? LIMIT 1 FOR UPDATE`,
        [employeeId]
      );
      if (!empRow) {
        const err = httpError(404, 'Không tìm thấy hồ sơ nhân viên được chọn.');
        err.field = 'employee_id';
        throw err;
      }
      if (empRow.user_id !== null) {
        const err = httpError(409, `Hồ sơ nhân viên ${empRow.employee_code} đã được liên kết với tài khoản khác.`);
        err.field = 'employee_id';
        throw err;
      }
      linkedEmployeeCode = empRow.employee_code;
    } else if (newEmployeeCode) {
      const [[dupEmp]] = await conn.execute(
        `SELECT id FROM employees WHERE employee_code = ? LIMIT 1`,
        [newEmployeeCode]
      );
      if (dupEmp) {
        const err = httpError(409, `Mã nhân viên "${newEmployeeCode}" đã tồn tại.`);
        err.field = 'new_employee_code';
        throw err;
      }
      linkedEmployeeCode = newEmployeeCode;
    }

    const passwordHash = userModel.hashPassword(password);
    const [insertUser] = await conn.execute(
      `INSERT INTO users (email, phone, full_name, password_hash, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [normalizedEmail, normalizedPhone, fullName.trim(), passwordHash]
    );
    targetUserId = insertUser.insertId;

    let linkedEmployeeId = employeeId;
    if (employeeId) {
      await conn.execute(
        `UPDATE employees SET user_id = ? WHERE id = ?`,
        [targetUserId, employeeId]
      );
    } else if (newEmployeeCode) {
      const [empRes] = await conn.execute(
        `INSERT INTO employees (user_id, employee_code, full_name, phone, status)
         VALUES (?, ?, ?, ?, 'ACTIVE')`,
        [targetUserId, newEmployeeCode, fullName.trim(), normalizedPhone]
      );
      linkedEmployeeId = empRes.insertId;
    }

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
       VALUES (?, 'INTERNAL_ACCOUNT_CREATED', 'users', ?, ?)`,
      [
        actorId,
        String(targetUserId),
        JSON.stringify({
          email: normalizedEmail,
          employee_id: linkedEmployeeId || null,
          employee_code: linkedEmployeeCode || null,
          reason: reason || 'Quản trị viên tạo tài khoản nội bộ'
        })
      ]
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  // Optional initial global role grant via stored procedure (autocommit, outside app transaction)
  if (initialRoleCode && ['OWNER', 'SYSTEM_ADMIN', 'CUSTOMER'].includes(initialRoleCode)) {
    if (initialRoleCode === ROLES.CUSTOMER) {
      await pool.execute(
        `INSERT IGNORE INTO customers (user_id, full_name, phone) VALUES (?, ?, ?)`,
        [targetUserId, fullName.trim(), userModel.normalizePhone(phone)]
      );
    }
    const [resultSets] = await pool.execute(
      `CALL grant_application_role(?, ?, ?, NULL, NULL, NULL, NULL, ?)`,
      [actorId, targetUserId, initialRoleCode, reason || 'Cấp vai trò khi khởi tạo tài khoản nội bộ']
    );
    const grantId = resultSets?.[0]?.[0]?.grant_id || null;
    await pool.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
       VALUES (?, 'ROLE_GRANTED', 'user_role_grants', ?, ?)`,
      [
        actorId,
        String(grantId || targetUserId),
        JSON.stringify({ target_user_id: targetUserId, role_code: initialRoleCode })
      ]
    );
  }

  return { userId: targetUserId, linkedEmployeeCode, mode: 'create' };
}

async function updateAccountStatus({ actorId, targetUserId, nextStatus, reason = '' }) {
  const allowedStatuses = [USER_STATUSES.ACTIVE, USER_STATUSES.LOCKED, USER_STATUSES.DISABLED];
  if (!allowedStatuses.includes(nextStatus)) {
    throw httpError(422, 'Trạng thái tài khoản yêu cầu không hợp lệ.');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [[targetUser]] = await conn.execute(
      `SELECT id, full_name, email, status,
              has_effective_role(id, 'SYSTEM_ADMIN', NULL, UTC_TIMESTAMP(6)) AS is_effective_admin
       FROM users
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [targetUserId]
    );
    if (!targetUser) {
      throw httpError(404, 'Không tìm thấy tài khoản cần cập nhật trạng thái.');
    }

    if (targetUser.status === nextStatus) {
      await conn.commit();
      return { user: targetUser, changed: false };
    }

    if (nextStatus !== USER_STATUSES.ACTIVE) {
      if (Number(actorId) === Number(targetUserId)) {
        throw httpError(409, 'Không thể tự khóa hoặc vô hiệu hóa chính tài khoản Quản trị viên đang đăng nhập.');
      }
      if (Number(targetUser.is_effective_admin) === 1) {
        const activeAdmins = await countActiveSystemAdmins(conn);
        if (activeAdmins <= 1) {
          throw httpError(409, 'Không thể khóa Quản trị viên hệ thống đang hoạt động cuối cùng của hệ thống.');
        }
      }
    }

    // Trigger users_revoke_sessions automatically revokes active auth_sessions when status -> LOCKED/DISABLED
    await conn.execute(
      `UPDATE users SET status = ? WHERE id = ?`,
      [nextStatus, targetUserId]
    );

    const auditAction =
      nextStatus === USER_STATUSES.ACTIVE
        ? 'ACCOUNT_UNLOCKED'
        : nextStatus === USER_STATUSES.LOCKED
          ? 'ACCOUNT_LOCKED'
          : 'ACCOUNT_DISABLED';

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'users', ?, ?)`,
      [
        actorId,
        auditAction,
        String(targetUserId),
        JSON.stringify({
          from_status: targetUser.status,
          to_status: nextStatus,
          sessions_revoked: nextStatus !== USER_STATUSES.ACTIVE,
          reason: reason ? String(reason).trim().slice(0, 300) : null
        })
      ]
    );

    await conn.commit();
    return { user: { ...targetUser, status: nextStatus }, changed: true };
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function getUserRoleManagementContext(targetUserId) {
  const [[user]] = await pool.execute(
    `SELECT u.id, u.email, u.phone, u.full_name, u.status, u.created_at,
            e.id AS employee_id, e.employee_code, e.status AS employee_status,
            c.id AS customer_id
     FROM users u
     LEFT JOIN employees e ON e.user_id = u.id
     LEFT JOIN customers c ON c.user_id = u.id
     WHERE u.id = ?
     LIMIT 1`,
    [targetUserId]
  );
  if (!user) return null;

  const [
    [grants],
    [eligibleManagerAssignments],
    [eligibleStaffAssignments],
    [eligibleCoachProfiles],
    roles,
    activeAdminCount
  ] = await Promise.all([
    pool.execute(
      `SELECT g.id, g.user_id, g.role_id, r.code AS role_code, r.name AS role_name,
              g.facility_id, f.code AS facility_code, f.name AS facility_name,
              g.coach_profile_id, g.manager_assignment_id, g.staff_assignment_id,
              g.granted_at, g.revoked_at, g.reason,
              gb.full_name AS granted_by_name,
              rb.full_name AS revoked_by_name,
              fma.decision_ref AS manager_decision_ref,
              fma.starts_at AS manager_starts_at,
              fma.ends_at AS manager_ends_at,
              fsa.position_code AS staff_position_code,
              fsa.starts_at AS staff_starts_at,
              fsa.ends_at AS staff_ends_at,
              cp.status AS coach_status,
              cp.valid_until AS coach_valid_until,
              CASE
                WHEN g.revoked_at IS NULL
                  AND has_effective_role(g.user_id, r.code, g.facility_id, UTC_TIMESTAMP(6)) = 1
                THEN 1 ELSE 0
              END AS is_effective
       FROM user_role_grants g
       JOIN roles r ON r.id = g.role_id
       LEFT JOIN facilities f ON f.id = g.facility_id
       LEFT JOIN users gb ON gb.id = g.granted_by
       LEFT JOIN users rb ON rb.id = g.revoked_by
       LEFT JOIN facility_manager_assignments fma ON fma.id = g.manager_assignment_id
       LEFT JOIN facility_staff_assignments fsa ON fsa.id = g.staff_assignment_id
       LEFT JOIN coach_profiles cp ON cp.id = g.coach_profile_id
       WHERE g.user_id = ?
       ORDER BY (g.revoked_at IS NULL) DESC, g.granted_at DESC, g.id DESC`,
      [targetUserId]
    ),
    pool.execute(
      `SELECT fma.id, fma.facility_id, fma.decision_ref, fma.starts_at, fma.ends_at,
              f.code AS facility_code, f.name AS facility_name
       FROM facility_manager_assignments fma
       JOIN employees e ON e.id = fma.employee_id
       JOIN facilities f ON f.id = fma.facility_id
       WHERE e.user_id = ? AND e.status = 'ACTIVE'
         AND fma.starts_at <= UTC_TIMESTAMP(6)
         AND (fma.ends_at IS NULL OR fma.ends_at > UTC_TIMESTAMP(6))
       ORDER BY fma.starts_at DESC`,
      [targetUserId]
    ),
    pool.execute(
      `SELECT fsa.id, fsa.facility_id, fsa.position_code, fsa.starts_at, fsa.ends_at,
              f.code AS facility_code, f.name AS facility_name
       FROM facility_staff_assignments fsa
       JOIN employees e ON e.id = fsa.employee_id
       JOIN facilities f ON f.id = fsa.facility_id
       WHERE e.user_id = ? AND e.status = 'ACTIVE'
         AND fsa.starts_at <= UTC_TIMESTAMP(6)
         AND (fsa.ends_at IS NULL OR fsa.ends_at > UTC_TIMESTAMP(6))
       ORDER BY fsa.starts_at DESC`,
      [targetUserId]
    ),
    pool.execute(
      `SELECT cp.id, cp.facility_id, cp.evidence_ref, cp.status, cp.reviewed_at, cp.valid_until,
              f.code AS facility_code, f.name AS facility_name
       FROM coach_profiles cp
       JOIN customers cu ON cu.id = cp.customer_id
       JOIN facilities f ON f.id = cp.facility_id
       WHERE cu.user_id = ? AND cp.status = 'APPROVED'
         AND cp.reviewed_at <= UTC_TIMESTAMP(6)
         AND (cp.valid_until IS NULL OR cp.valid_until > UTC_TIMESTAMP(6))
       ORDER BY cp.reviewed_at DESC`,
      [targetUserId]
    ),
    listRoles(),
    countActiveSystemAdmins()
  ]);

  return {
    targetUser: user,
    grants,
    eligibleManagerAssignments,
    eligibleStaffAssignments,
    eligibleCoachProfiles,
    roles,
    activeAdminCount
  };
}

function mapGrantSqlError(err) {
  const msg = String(err.sqlMessage || err.message || '');
  if (err.code === 'ER_DUP_ENTRY' || msg.includes('user_role_grants_one_open')) {
    return httpError(409, 'Tài khoản này đã đang có bản ghi cấp vai trò mở tại cùng phạm vi cơ sở. Hãy thu hồi quyền cũ trước nếu cần cấp lại theo căn cứ mới.');
  }
  if (msg.includes('Approved coach profile')) {
    return httpError(422, 'Không thể cấp quyền HLV: cần hồ sơ Huấn luyện viên đã duyệt và còn hạn khớp cơ sở.');
  }
  if (msg.includes('active matching manager appointment')) {
    return httpError(422, 'Không thể cấp quyền Quản lý cơ sở: cần nhân viên đang hoạt động và quyết định bổ nhiệm quản lý còn hiệu lực khớp cơ sở.');
  }
  if (msg.includes('active matching staff assignment')) {
    return httpError(422, 'Không thể cấp quyền Nhân viên: cần nhân viên đang hoạt động và phân công công việc còn hiệu lực khớp cơ sở.');
  }
  if (msg.includes('Global roles cannot carry')) {
    return httpError(422, 'Vai trò toàn hệ thống không đi kèm phạm vi cơ sở hoặc căn cứ bổ nhiệm.');
  }
  if (msg.includes('active system admin must grant')) {
    return httpError(403, 'Chỉ Quản trị viên hệ thống đang hoạt động mới có thẩm quyền cấp vai trò.');
  }
  return err;
}

async function grantRoleToUser({
  actorId,
  targetUserId,
  roleCode,
  managerAssignmentId = null,
  staffAssignmentId = null,
  coachProfileId = null,
  reason = null
}) {
  const [[targetUser]] = await pool.execute(
    `SELECT id, full_name, phone, status FROM users WHERE id = ? LIMIT 1`,
    [targetUserId]
  );
  if (!targetUser) {
    throw httpError(404, 'Không tìm thấy tài khoản người dùng.');
  }

  let facilityId = null;
  let finalCoachId = null;
  let finalManagerAssignId = null;
  let finalStaffAssignId = null;

  if (roleCode === ROLES.FACILITY_MANAGER) {
    const [[ma]] = await pool.execute(
      `SELECT fma.id, fma.facility_id
       FROM facility_manager_assignments fma
       JOIN employees e ON e.id = fma.employee_id
       WHERE fma.id = ? AND e.user_id = ? AND e.status = 'ACTIVE'
         AND fma.starts_at <= UTC_TIMESTAMP(6)
         AND (fma.ends_at IS NULL OR fma.ends_at > UTC_TIMESTAMP(6))
       LIMIT 1`,
      [managerAssignmentId, targetUserId]
    );
    if (!ma) {
      throw httpError(422, 'Quyết định bổ nhiệm Quản lý cơ sở không khớp với tài khoản này hoặc đã hết hiệu lực.');
    }
    facilityId = ma.facility_id;
    finalManagerAssignId = ma.id;
  } else if (roleCode === ROLES.STAFF) {
    const [[sa]] = await pool.execute(
      `SELECT fsa.id, fsa.facility_id
       FROM facility_staff_assignments fsa
       JOIN employees e ON e.id = fsa.employee_id
       WHERE fsa.id = ? AND e.user_id = ? AND e.status = 'ACTIVE'
         AND fsa.starts_at <= UTC_TIMESTAMP(6)
         AND (fsa.ends_at IS NULL OR fsa.ends_at > UTC_TIMESTAMP(6))
       LIMIT 1`,
      [staffAssignmentId, targetUserId]
    );
    if (!sa) {
      throw httpError(422, 'Phân công nhân viên không khớp với tài khoản này hoặc đã hết hiệu lực.');
    }
    facilityId = sa.facility_id;
    finalStaffAssignId = sa.id;
  } else if (roleCode === ROLES.COACH) {
    const [[cp]] = await pool.execute(
      `SELECT cp.id, cp.facility_id
       FROM coach_profiles cp
       JOIN customers cu ON cu.id = cp.customer_id
       WHERE cp.id = ? AND cu.user_id = ? AND cp.status = 'APPROVED'
         AND cp.reviewed_at <= UTC_TIMESTAMP(6)
         AND (cp.valid_until IS NULL OR cp.valid_until > UTC_TIMESTAMP(6))
       LIMIT 1`,
      [coachProfileId, targetUserId]
    );
    if (!cp) {
      throw httpError(422, 'Hồ sơ Huấn luyện viên chưa được phê duyệt, không khớp tài khoản hoặc đã hết hạn.');
    }
    facilityId = cp.facility_id;
    finalCoachId = cp.id;
  } else if (roleCode === ROLES.CUSTOMER) {
    await pool.execute(
      `INSERT IGNORE INTO customers (user_id, full_name, phone) VALUES (?, ?, ?)`,
      [targetUserId, targetUser.full_name, targetUser.phone || null]
    );
  }

  // Check if there is an existing unrevoked grant at the same (user, role, facility)
  const [[openGrant]] = await pool.execute(
    `SELECT g.id,
            has_effective_role(g.user_id, r.code, g.facility_id, UTC_TIMESTAMP(6)) AS is_effective
     FROM user_role_grants g
     JOIN roles r ON r.id = g.role_id
     WHERE g.user_id = ? AND r.code = ?
       AND (g.facility_id <=> ?)
       AND g.revoked_at IS NULL
     LIMIT 1`,
    [targetUserId, roleCode, facilityId]
  );

  if (openGrant) {
    if (Number(openGrant.is_effective) === 1) {
      throw httpError(409, 'Tài khoản này đã đang sở hữu vai trò này trong cùng phạm vi.');
    }
    // Stale open grant from an expired tenure: revoke it cleanly before issuing the new grant
    await pool.execute(`CALL revoke_application_role(?, ?)`, [actorId, openGrant.id]);
  }

  let grantId = null;
  try {
    const [resultSets] = await pool.execute(
      `CALL grant_application_role(?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        actorId,
        targetUserId,
        roleCode,
        facilityId,
        finalCoachId,
        finalManagerAssignId,
        finalStaffAssignId,
        reason || `Quản trị viên cấp vai trò ${roleCode}`
      ]
    );
    grantId = resultSets?.[0]?.[0]?.grant_id || null;
  } catch (err) {
    throw mapGrantSqlError(err);
  }

  await pool.execute(
    `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
     VALUES (?, ?, 'ROLE_GRANTED', 'user_role_grants', ?, ?)`,
    [
      actorId,
      facilityId,
      String(grantId || targetUserId),
      JSON.stringify({
        target_user_id: targetUserId,
        role_code: roleCode,
        facility_id: facilityId,
        manager_assignment_id: finalManagerAssignId,
        staff_assignment_id: finalStaffAssignId,
        coach_profile_id: finalCoachId,
        reason: reason || null
      })
    ]
  );

  return grantId;
}

async function revokeRoleFromUser({ actorId, targetUserId, grantId, reason = null }) {
  const [[grant]] = await pool.execute(
    `SELECT g.id, g.user_id, g.facility_id, g.revoked_at, r.code AS role_code
     FROM user_role_grants g
     JOIN roles r ON r.id = g.role_id
     WHERE g.id = ? AND g.user_id = ?
     LIMIT 1`,
    [grantId, targetUserId]
  );

  if (!grant) {
    throw httpError(404, 'Không tìm thấy bản ghi phân quyền cần thu hồi.');
  }
  if (grant.revoked_at !== null) {
    throw httpError(409, 'Vai trò này đã được thu hồi trước đó.');
  }

  if (grant.role_code === ROLES.SYSTEM_ADMIN) {
    if (Number(actorId) === Number(targetUserId)) {
      throw httpError(409, 'Không thể tự thu hồi vai trò Quản trị viên hệ thống của chính mình.');
    }
    const activeAdmins = await countActiveSystemAdmins();
    if (activeAdmins <= 1) {
      throw httpError(409, 'Không thể thu hồi vai trò Quản trị viên hệ thống của tài khoản quản trị cuối cùng.');
    }
  }

  await pool.execute(`CALL revoke_application_role(?, ?)`, [actorId, grantId]);

  await pool.execute(
    `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
     VALUES (?, ?, 'ROLE_REVOKED', 'user_role_grants', ?, ?)`,
    [
      actorId,
      grant.facility_id || null,
      String(grantId),
      JSON.stringify({
        target_user_id: targetUserId,
        role_code: grant.role_code,
        reason: reason || null
      })
    ]
  );

  return grant;
}

async function listAuditLogs({
  q = '',
  actorId = '',
  action = '',
  entityType = '',
  facilityId = '',
  from = '',
  to = '',
  page = 1,
  limit = 30
} = {}) {
  const conditions = [];
  const params = [];

  if (q && String(q).trim()) {
    const kw = `%${String(q).trim()}%`;
    conditions.push(
      `(al.action LIKE ? OR al.entity_type LIKE ? OR al.entity_key LIKE ? OR u.full_name LIKE ? OR u.email LIKE ?)`
    );
    params.push(kw, kw, kw, kw, kw);
  }

  if (actorId && /^\d+$/.test(String(actorId))) {
    conditions.push(`al.actor_id = ?`);
    params.push(Number(actorId));
  }

  if (action && String(action).trim()) {
    conditions.push(`al.action = ?`);
    params.push(String(action).trim());
  }

  if (entityType && String(entityType).trim()) {
    conditions.push(`al.entity_type = ?`);
    params.push(String(entityType).trim());
  }

  if (facilityId && /^\d+$/.test(String(facilityId))) {
    conditions.push(`al.facility_id = ?`);
    params.push(Number(facilityId));
  }

  if (from && /^\d{4}-\d{2}-\d{2}$/.test(String(from).trim())) {
    conditions.push(`al.created_at >= TIMESTAMP(?, '00:00:00') - INTERVAL 7 HOUR`);
    params.push(String(from).trim());
  }

  if (to && /^\d{4}-\d{2}-\d{2}$/.test(String(to).trim())) {
    conditions.push(`al.created_at <= TIMESTAMP(?, '23:59:59.999999') - INTERVAL 7 HOUR`);
    params.push(String(to).trim());
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const safeLimit = Math.min(Math.max(Number(limit) || 30, 10), 100);
  const safePage = Math.max(Number(page) || 1, 1);

  const [[countRow]] = await pool.execute(
    `SELECT COUNT(*) AS total
     FROM audit_logs al
     LEFT JOIN users u ON u.id = al.actor_id
     ${whereClause}`,
    params
  );

  const total = Number(countRow?.total || 0);
  const pages = Math.max(1, Math.ceil(total / safeLimit));
  const currentPage = Math.min(safePage, pages);
  const offset = (currentPage - 1) * safeLimit;

  const [[rows], [actionRows], [entityRows], [actorRows], [facilityRows]] = await Promise.all([
    pool.execute(
      `SELECT al.id, al.actor_id, al.facility_id, al.action, al.entity_type,
              al.entity_key, al.details, al.created_at,
              u.full_name AS actor_name, u.email AS actor_email,
              f.code AS facility_code, f.name AS facility_name
       FROM audit_logs al
       LEFT JOIN users u ON u.id = al.actor_id
       LEFT JOIN facilities f ON f.id = al.facility_id
       ${whereClause}
       ORDER BY al.created_at DESC, al.id DESC
       LIMIT ${safeLimit} OFFSET ${offset}`,
      params
    ),
    pool.execute(`SELECT DISTINCT action FROM audit_logs ORDER BY action ASC`),
    pool.execute(`SELECT DISTINCT entity_type FROM audit_logs ORDER BY entity_type ASC`),
    pool.execute(
      `SELECT DISTINCT u.id, u.full_name, u.email
       FROM audit_logs al
       JOIN users u ON u.id = al.actor_id
       ORDER BY u.full_name ASC`
    ),
    pool.execute(`SELECT id, code, name FROM facilities ORDER BY name ASC`)
  ]);

  const logs = rows.map((row) => ({
    ...row,
    safeDetails: sanitizeAuditDetails(row.details)
  }));

  return {
    logs,
    total,
    pages,
    page: currentPage,
    filterOptions: {
      actions: actionRows.map((r) => r.action),
      entityTypes: entityRows.map((r) => r.entity_type),
      actors: actorRows,
      facilities: facilityRows
    }
  };
}

module.exports = {
  countActiveSystemAdmins,
  listRoles,
  listAccounts,
  getCreateAccountFormContext,
  createOrLinkInternalAccount,
  updateAccountStatus,
  getUserRoleManagementContext,
  grantRoleToUser,
  revokeRoleFromUser,
  listAuditLogs
};
