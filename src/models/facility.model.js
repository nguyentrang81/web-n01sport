const pool = require('../config/database');
const { ROLES } = require('../constants/roles');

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

async function listAccessibleFacilities(user) {
  if (hasGlobalOwnerAccess(user)) {
    const [rows] = await pool.execute(
      `SELECT id, code, name, address, district_label, ward_name, contact_phone, status
       FROM facilities
       ORDER BY name ASC`
    );
    return rows;
  }

  const managedIds = getManagedFacilityIds(user);
  if (managedIds.length === 0) return [];

  const placeholders = managedIds.map(() => '?').join(', ');
  const [rows] = await pool.execute(
    `SELECT id, code, name, address, district_label, ward_name, contact_phone, status
     FROM facilities
     WHERE id IN (${placeholders})
     ORDER BY name ASC`,
    managedIds
  );
  return rows;
}

async function findById(facilityId) {
  const [rows] = await pool.execute(
    `SELECT id, created_by, code, name, address, district_label, ward_name,
            latitude, longitude, contact_phone, status, created_at
     FROM facilities
     WHERE id = ?
     LIMIT 1`,
    [facilityId]
  );
  return rows[0] || null;
}

module.exports = {
  hasGlobalOwnerAccess,
  getManagedFacilityIds,
  canAccessFacility,
  listAccessibleFacilities,
  findById
};
