const crypto = require('crypto');
const pool = require('../config/database');
const { ROLES, USER_STATUSES } = require('../constants/roles');

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derivedKey}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || typeof storedHash !== 'string' || !storedHash.startsWith('scrypt$')) {
    return false;
  }
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, hashHex] = parts;
  const derivedBuffer = crypto.scryptSync(password, salt, 64);
  const storedBuffer = Buffer.from(hashHex, 'hex');
  if (derivedBuffer.length !== storedBuffer.length) return false;
  return crypto.timingSafeEqual(derivedBuffer, storedBuffer);
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function normalizeEmail(rawEmail) {
  if (!rawEmail || typeof rawEmail !== 'string') return null;
  const trimmed = rawEmail.trim().toLowerCase();
  return trimmed || null;
}

function normalizePhone(rawPhone) {
  if (!rawPhone || typeof rawPhone !== 'string') return null;
  const cleaned = rawPhone.replace(/\s+/g, '').trim();
  return cleaned || null;
}

async function findById(userId) {
  const [rows] = await pool.execute(
    `SELECT id, email, phone, full_name, password_hash, status, created_at
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

async function findByIdentifier(identifier) {
  if (!identifier || typeof identifier !== 'string') return null;
  const trimmed = identifier.trim();
  if (!trimmed) return null;

  if (trimmed.includes('@')) {
    const email = normalizeEmail(trimmed);
    const [rows] = await pool.execute(
      `SELECT id, email, phone, full_name, password_hash, status, created_at
       FROM users
       WHERE email = ?
       LIMIT 1`,
      [email]
    );
    return rows[0] || null;
  }

  const phone = normalizePhone(trimmed);
  const [rows] = await pool.execute(
    `SELECT id, email, phone, full_name, password_hash, status, created_at
     FROM users
     WHERE phone = ? OR email = ?
     LIMIT 1`,
    [phone, trimmed.toLowerCase()]
  );
  return rows[0] || null;
}

async function checkDuplicateContact({ email, phone, excludeUserId = null }) {
  if (email) {
    const params = excludeUserId ? [email, excludeUserId] : [email];
    const [emailRows] = await pool.execute(
      `SELECT id FROM users WHERE email = ? ${excludeUserId ? 'AND id <> ?' : ''} LIMIT 1`,
      params
    );
    if (emailRows.length > 0) {
      return { field: 'email', message: 'Email này đã được sử dụng bởi tài khoản khác.' };
    }
  }

  if (phone) {
    const params = excludeUserId ? [phone, excludeUserId] : [phone];
    const [phoneRows] = await pool.execute(
      `SELECT id FROM users WHERE phone = ? ${excludeUserId ? 'AND id <> ?' : ''} LIMIT 1`,
      params
    );
    if (phoneRows.length > 0) {
      return { field: 'phone', message: 'Số điện thoại này đã được sử dụng bởi tài khoản khác.' };
    }
  }

  return null;
}

async function registerCustomerAccount({ fullName, email, phone, password }) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedPhone = normalizePhone(phone);
  const passwordHash = hashPassword(password);

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    const [userResult] = await connection.execute(
      `INSERT INTO users (email, phone, full_name, password_hash, status)
       VALUES (?, ?, ?, ?, ?)`,
      [normalizedEmail, normalizedPhone, fullName.trim(), passwordHash, USER_STATUSES.ACTIVE]
    );
    const userId = userResult.insertId;

    await connection.execute(
      `INSERT INTO customers (user_id, full_name, phone)
       VALUES (?, ?, ?)`,
      [userId, fullName.trim(), normalizedPhone]
    );

    await connection.commit();

    // Grant default CUSTOMER role via stored procedure (uses its own transaction)
    await pool.execute(
      `CALL grant_application_role(NULL, ?, ?, NULL, NULL, NULL, NULL, ?)`,
      [userId, ROLES.CUSTOMER, 'Khách hàng tự đăng ký tài khoản trên web']
    );

    await pool.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
       VALUES (?, 'USER_REGISTERED', 'users', ?, JSON_OBJECT('role', 'CUSTOMER'))`,
      [userId, String(userId)]
    );

    return await findById(userId);
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function findOrCreateGoogleUser({ email, fullName }) {
  const normalizedEmail = normalizeEmail(email);
  if (!normalizedEmail) {
    throw new Error('Không lấy được địa chỉ Email hợp lệ từ tài khoản Google.');
  }

  const [existingRows] = await pool.execute(
    `SELECT id, email, phone, full_name, password_hash, status, created_at
     FROM users
     WHERE email = ?
     LIMIT 1`,
    [normalizedEmail]
  );

  if (existingRows.length > 0) {
    return { user: existingRows[0], isNewUser: false };
  }

  const randomPassword = crypto.randomBytes(24).toString('hex');
  const cleanName = (fullName && fullName.trim()) || normalizedEmail.split('@')[0];
  const createdUser = await registerCustomerAccount({
    fullName: cleanName.slice(0, 150),
    email: normalizedEmail,
    phone: null,
    password: randomPassword
  });

  return { user: createdUser, isNewUser: true };
}

async function createAuthSession(userId, ttlHours = 168) {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);

  const [result] = await pool.execute(
    `INSERT INTO auth_sessions (user_id, token_hash, created_at, expires_at)
     VALUES (?, ?, UTC_TIMESTAMP(6), DATE_ADD(UTC_TIMESTAMP(6), INTERVAL ? HOUR))`,
    [userId, tokenHash, ttlHours]
  );

  return {
    sessionId: result.insertId,
    rawToken,
    tokenHash
  };
}

async function findValidSessionByToken(rawToken) {
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const [rows] = await pool.execute(
    `SELECT s.id AS session_id, s.user_id, s.created_at AS session_created_at, s.expires_at,
            u.id, u.email, u.phone, u.full_name, u.status, u.created_at
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ?
       AND s.revoked_at IS NULL
       AND s.expires_at > UTC_TIMESTAMP(6)
       AND u.status = 'ACTIVE'
     LIMIT 1`,
    [tokenHash]
  );
  return rows[0] || null;
}

async function revokeSessionByToken(rawToken) {
  if (!rawToken) return 0;
  const tokenHash = hashToken(rawToken);
  const [result] = await pool.execute(
    `UPDATE auth_sessions
     SET revoked_at = GREATEST(created_at, UTC_TIMESTAMP(6))
     WHERE token_hash = ? AND revoked_at IS NULL`,
    [tokenHash]
  );
  return result.affectedRows;
}

async function recordLoginEvent({ userId = null, outcome, ipAddress = null }) {
  const safeIp = ipAddress ? String(ipAddress).slice(0, 45) : null;
  await pool.execute(
    `INSERT INTO login_events (user_id, outcome, ip_address)
     VALUES (?, ?, ?)`,
    [userId, outcome, safeIp]
  );
}

async function getUserEffectiveRoles(userId) {
  const [rows] = await pool.execute(
    `SELECT DISTINCT r.code, r.name, g.facility_id, f.name AS facility_name, f.code AS facility_code
     FROM user_role_grants g
     JOIN roles r ON r.id = g.role_id
     LEFT JOIN facilities f ON f.id = g.facility_id
     WHERE g.user_id = ?
       AND g.revoked_at IS NULL
       AND has_effective_role(g.user_id, r.code, g.facility_id, UTC_TIMESTAMP(6)) = 1
     ORDER BY r.code, g.facility_id`,
    [userId]
  );
  return rows;
}

async function getUserStaffPositions(userId) {
  const [rows] = await pool.execute(
    `SELECT DISTINCT a.position_code
     FROM employees e
     JOIN facility_staff_assignments a ON a.employee_id = e.id
     WHERE e.user_id = ?
       AND e.status = 'ACTIVE'
       AND a.starts_at <= UTC_TIMESTAMP(6)
       AND (a.ends_at IS NULL OR a.ends_at > UTC_TIMESTAMP(6))`,
    [userId]
  );
  return rows.map((r) => r.position_code);
}

async function getFullAccountProfile(userId) {
  const user = await findById(userId);
  if (!user) return null;

  const [customerRows] = await pool.execute(
    `SELECT c.id, c.user_id, c.home_facility_id, c.full_name, c.phone, c.created_at,
            f.name AS home_facility_name, f.code AS home_facility_code,
            la.balance AS loyalty_points, lt.name AS loyalty_tier_name, lt.code AS loyalty_tier_code
     FROM customers c
     LEFT JOIN facilities f ON f.id = c.home_facility_id
     LEFT JOIN loyalty_accounts la ON la.customer_id = c.id
     LEFT JOIN loyalty_tiers lt ON lt.id = la.tier_id
     WHERE c.user_id = ?
     LIMIT 1`,
    [userId]
  );

  const [employeeRows] = await pool.execute(
    `SELECT e.id, e.user_id, e.employee_code, e.full_name, e.phone, e.status, e.created_at
     FROM employees e
     WHERE e.user_id = ?
     LIMIT 1`,
    [userId]
  );

  let coachProfiles = [];
  if (customerRows[0]) {
    const [cpRows] = await pool.execute(
      `SELECT cp.id, cp.customer_id, cp.facility_id, cp.evidence_ref, cp.status,
              cp.submitted_at, cp.reviewed_at, cp.valid_until, cp.review_note,
              f.name AS facility_name, f.code AS facility_code
       FROM coach_profiles cp
       JOIN facilities f ON f.id = cp.facility_id
       WHERE cp.customer_id = ?
       ORDER BY cp.submitted_at DESC`,
      [customerRows[0].id]
    );
    coachProfiles = cpRows;
  }

  const roles = await getUserEffectiveRoles(userId);

  const [sessionCountRows] = await pool.execute(
    `SELECT COUNT(*) AS active_sessions
     FROM auth_sessions
     WHERE user_id = ? AND revoked_at IS NULL AND expires_at > UTC_TIMESTAMP(6)`,
    [userId]
  );

  const [recentLogins] = await pool.execute(
    `SELECT attempted_at, outcome, ip_address
     FROM login_events
     WHERE user_id = ?
     ORDER BY attempted_at DESC
     LIMIT 5`,
    [userId]
  );

  return {
    user,
    customer: customerRows[0] || null,
    employee: employeeRows[0] || null,
    coachProfiles,
    roles,
    activeSessions: sessionCountRows[0]?.active_sessions || 0,
    recentLogins
  };
}

async function updatePersonalProfile(userId, { fullName, email, phone }) {
  const normalizedEmail = normalizeEmail(email);
  const normalizedPhone = normalizePhone(phone);
  const cleanName = fullName.trim();

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    await connection.execute(
      `UPDATE users
       SET full_name = ?, email = ?, phone = ?
       WHERE id = ?`,
      [cleanName, normalizedEmail, normalizedPhone, userId]
    );

    const [customerRows] = await connection.execute(
      `SELECT id FROM customers WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [userId]
    );

    if (customerRows.length > 0) {
      await connection.execute(
        `UPDATE customers
         SET full_name = ?, phone = ?
         WHERE user_id = ?`,
        [cleanName, normalizedPhone, userId]
      );
    }

    const [employeeRows] = await connection.execute(
      `SELECT id FROM employees WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [userId]
    );

    if (employeeRows.length > 0) {
      await connection.execute(
        `UPDATE employees
         SET full_name = ?, phone = ?
         WHERE user_id = ?`,
        [cleanName, normalizedPhone, userId]
      );
    }

    await connection.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
       VALUES (?, 'PROFILE_UPDATED', 'users', ?, JSON_OBJECT('full_name', ?, 'has_phone', ?))`,
      [userId, String(userId), cleanName, Boolean(normalizedPhone)]
    );

    await connection.commit();
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

async function updatePasswordAndRotateSession(userId, newPassword) {
  const newPasswordHash = hashPassword(newPassword);

  // Trigger users_revoke_sessions in MySQL automatically revokes all active sessions in auth_sessions
  await pool.execute(
    `UPDATE users SET password_hash = ? WHERE id = ?`,
    [newPasswordHash, userId]
  );

  await pool.execute(
    `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
     VALUES (?, 'PASSWORD_CHANGED', 'users', ?, JSON_OBJECT('sessions_revoked', true))`,
    [userId, String(userId)]
  );

  return await createAuthSession(userId);
}

module.exports = {
  hashPassword,
  verifyPassword,
  hashToken,
  normalizeEmail,
  normalizePhone,
  findById,
  findByIdentifier,
  checkDuplicateContact,
  registerCustomerAccount,
  findOrCreateGoogleUser,
  createAuthSession,
  findValidSessionByToken,
  revokeSessionByToken,
  recordLoginEvent,
  getUserEffectiveRoles,
  getUserStaffPositions,
  getFullAccountProfile,
  updatePersonalProfile,
  updatePasswordAndRotateSession
};
