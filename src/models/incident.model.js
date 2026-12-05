const pool = require('../config/database');
const { httpError } = require('../utils/booking-time');

// Lock the court before checking and creating the block, as in tv2_change_incident.
async function blockDirect(courtId, actorId, note, estimate) {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [[court]] = await connection.execute(
      'SELECT facility_id,status FROM courts WHERE id=? FOR UPDATE', [courtId]);
    if (!court) throw httpError(404, 'Không tìm thấy sân.');
    const [[authority]] = await connection.execute(
      "SELECT has_effective_role(?,'FACILITY_MANAGER',?,UTC_TIMESTAMP(6)) AS allowed",
      [actorId, court.facility_id]);
    if (!Number(authority.allowed)) throw httpError(403, 'Bạn không quản lý cơ sở của sân này.');
    if (court.status !== 'ACTIVE') throw httpError(409, 'Sân đã ngừng hoạt động. Không cần tạo thêm lệnh chặn sự cố.');
    const [[state]] = await connection.execute(
      `SELECT EXISTS(SELECT 1 FROM court_blocks
        WHERE court_id=? AND incident_id IS NOT NULL AND released_at IS NULL) AS blocked,
        (? IS NOT NULL AND ?<=UTC_TIMESTAMP(6)) AS invalid_estimate`,
      [courtId, estimate, estimate]);
    if (Number(state.blocked)) throw httpError(409, 'Sân đang bị chặn do sự cố. Hãy xử lý sự cố hiện có.');
    if (Number(state.invalid_estimate)) throw httpError(422, 'Giờ mở lại dự kiến phải ở tương lai.');
    const [[pending]] = await connection.execute(
      `SELECT t.id FROM technical_tickets t WHERE t.court_id=? AND t.status<>'CLOSED'
       AND NOT EXISTS(SELECT 1 FROM court_blocks b WHERE b.incident_id=t.id)
       ORDER BY t.id LIMIT 1 FOR UPDATE`, [courtId]);
    let incidentId = pending?.id;
    if (incidentId) {
      await connection.execute("UPDATE technical_tickets SET status='IN_PROGRESS' WHERE id=?", [incidentId]);
    } else {
      const [ticket] = await connection.execute(
        `INSERT INTO technical_tickets(facility_id,court_id,reported_by,priority,description,status)
         VALUES(?,?,?,'HIGH',?,'IN_PROGRESS')`, [court.facility_id, courtId, actorId, note]);
      incidentId = ticket.insertId;
    }
    await connection.execute(
      `INSERT INTO court_blocks(court_id,created_by,incident_id,starts_at,ends_at,reason,estimated_reopen_at)
       VALUES(?,?,?,UTC_TIMESTAMP(6),'9999-12-30 00:00:00',?,?)`,
      [courtId, actorId, incidentId, note, estimate]);
    await connection.execute(
      `INSERT INTO audit_logs(actor_id,facility_id,action,entity_type,entity_key,details)
       VALUES(?,?,'COURT_BLOCKED','technical_ticket',?,?)`,
      [actorId, court.facility_id, String(incidentId), JSON.stringify({ reason: note, estimate, direct: true })]);
    await connection.commit();
    return incidentId;
  } catch (error) {
    await connection.rollback();
    throw error;
  } finally {
    connection.release();
  }
}

module.exports = { blockDirect };
