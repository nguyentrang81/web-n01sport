const pool = require('../config/database');

async function findByUserId(userId) {
  const [rows] = await pool.execute(
    `SELECT c.id, c.user_id, c.home_facility_id, c.full_name, c.phone, c.created_at,
            f.name AS home_facility_name
     FROM customers c
     LEFT JOIN facilities f ON f.id = c.home_facility_id
     WHERE c.user_id = ?
     LIMIT 1`,
    [userId]
  );
  return rows[0] || null;
}

async function ensureCustomerProfileForUser(user) {
  const existing = await findByUserId(user.id);
  if (existing) return existing;

  let result;
  try {
    [result] = await pool.execute(
      `INSERT INTO customers (user_id, full_name, phone) VALUES (?, ?, ?)`,
      [user.id, user.full_name, user.phone || null]
    );
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    const concurrent = await findByUserId(user.id);
    if (!concurrent) throw error;
    return concurrent;
  }

  return {
    id: result.insertId,
    user_id: user.id,
    home_facility_id: null,
    full_name: user.full_name,
    phone: user.phone || null
  };
}

module.exports = {
  findByUserId,
  ensureCustomerProfileForUser
};
