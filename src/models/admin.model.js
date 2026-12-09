const pool = require('../config/database');
const { httpError } = require('../utils/booking-time');

async function listAccounts({ q = '', status = '' } = {}) {
  const where = [];
  const params = [];

  if (q) {
    where.push('(u.full_name LIKE ? OR u.email LIKE ? OR u.phone LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (['ACTIVE', 'LOCKED', 'DISABLED', 'PENDING_VERIFICATION'].includes(status)) {
    where.push('u.status = ?');
    params.push(status);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.execute(
    `SELECT u.id, u.full_name, u.email, u.phone, u.status, u.created_at,
            GROUP_CONCAT(DISTINCT r.code ORDER BY r.code SEPARATOR ',') AS role_codes
     FROM users u
     LEFT JOIN user_role_grants g ON g.user_id = u.id AND g.revoked_at IS NULL
     LEFT JOIN roles r ON r.id = g.role_id
     ${whereSql}
     GROUP BY u.id
     ORDER BY u.id DESC
     LIMIT 200`,
    params
  );

  return rows.map((row) => ({
    ...row,
    roles: row.role_codes ? String(row.role_codes).split(',') : []
  }));
}

async function setAccountStatus(actorId, targetUserId, nextStatus) {
  if (Number(actorId) === Number(targetUserId)) {
    throw httpError(409, 'Không thể tự khóa hoặc thay đổi trạng thái tài khoản của chính mình.');
  }
  if (!['ACTIVE', 'LOCKED'].includes(nextStatus)) {
    throw httpError(422, 'Trạng thái tài khoản không hợp lệ.');
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[target]] = await conn.execute(
      'SELECT id, full_name, email, status FROM users WHERE id = ? FOR UPDATE',
      [targetUserId]
    );
    if (!target) throw httpError(404, 'Không tìm thấy tài khoản.');

    await conn.execute('UPDATE users SET status = ? WHERE id = ?', [nextStatus, targetUserId]);

    if (nextStatus === 'LOCKED') {
      await conn.execute(
        'UPDATE auth_sessions SET revoked_at = UTC_TIMESTAMP(6) WHERE user_id = ? AND revoked_at IS NULL',
        [targetUserId]
      );
    }

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'USER', ?, ?)`,
      [
        actorId,
        nextStatus === 'LOCKED' ? 'ACCOUNT_LOCKED' : 'ACCOUNT_UNLOCKED',
        String(targetUserId),
        JSON.stringify({ previousStatus: target.status, nextStatus, email: target.email })
      ]
    );

    await conn.commit();
    return { ...target, status: nextStatus };
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function listAuditLogs({ q = '', entityType = '' } = {}) {
  const where = [];
  const params = [];

  if (q) {
    where.push('(a.action LIKE ? OR a.entity_key LIKE ? OR u.full_name LIKE ? OR u.email LIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }
  if (entityType) {
    where.push('a.entity_type = ?');
    params.push(entityType);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.execute(
    `SELECT a.id, a.action, a.entity_type, a.entity_key, a.details, a.created_at,
            u.full_name AS actor_name, u.email AS actor_email,
            f.name AS facility_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_id
     LEFT JOIN facilities f ON f.id = a.facility_id
     ${whereSql}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT 150`,
    params
  );

  return rows;
}

module.exports = { listAccounts, setAccountStatus, listAuditLogs };
