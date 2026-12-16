const pool = require('../config/database');
const { resolveClubName } = require('../utils/club-name');

const fields = `b.id,b.code,b.status,b.start_at,b.end_at,b.expires_at,b.created_at,b.court_fee,
    b.discount_amount,b.amount_due,b.operations_note,c.id AS court_id,c.code AS court_code,c.name AS court_name,
    f.id AS facility_id,f.code AS facility_code,f.name AS facility_name,st.name AS sport_name,
    cu.full_name AS booker_name,u.email AS booker_email,COALESCE(u.phone, cu.phone) AS booker_phone,
    (b.status='PENDING_PAYMENT' AND b.expires_at>UTC_TIMESTAMP(6)
      AND NOT EXISTS (SELECT 1 FROM booking_cancellation_requests q WHERE q.booking_id=b.id AND q.status='PENDING')
      AND NOT EXISTS (SELECT 1 FROM court_blocks cb WHERE cb.court_id=b.court_id AND cb.starts_at<b.end_at
        AND b.start_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at))
        AND cb.starts_at<LEAST(cb.ends_at,COALESCE(cb.released_at,cb.ends_at)))) AS can_pay,
    (b.status IN ('CONFIRMED','PENDING_PAYMENT') AND UTC_TIMESTAMP(6)<=b.start_at-INTERVAL 12 HOUR
      AND (b.status='CONFIRMED' OR b.expires_at>UTC_TIMESTAMP(6))) AS can_cancel`;
const joins = 'FROM bookings b JOIN courts c ON c.id=b.court_id LEFT JOIN sport_types st ON st.id=c.sport_type_id JOIN facilities f ON f.id=c.facility_id JOIN customers cu ON cu.id=b.customer_id LEFT JOIN users u ON u.id=cu.user_id';

function withClubName(row) {
  if (!row) return row;
  return { ...row, club_name: resolveClubName(row.facility_code, row.sport_name, row.facility_name) };
}

function toUtcSql(value) {
  const d = value instanceof Date ? value : new Date(value);
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

async function hold({ code, customerId, courtId, interval, promotionId }) {
  const [result] = await pool.execute('CALL hold_booking(?,?,?,?,?,?,?,?)',
    [code, customerId, courtId, null, toUtcSql(interval.startsAt), toUtcSql(interval.endsAt), promotionId, null]);
  return result[0][0];
}

async function listOwn(userId) {
  const [rows] = await pool.execute(`SELECT ${fields} ${joins}
    WHERE cu.user_id=? ORDER BY b.start_at DESC,b.id DESC`, [userId]);
  return rows.map(withClubName);
}

async function findOwn(userId, bookingId) {
  const [[row]] = await pool.execute(`SELECT ${fields} ${joins} WHERE cu.user_id=? AND b.id=?`, [userId,bookingId]);
  return row ? withClubName(row) : null;
}

async function history(bookingId) {
  const [rows] = await pool.execute(`SELECT to_status,changed_at,reason FROM booking_status_history
    WHERE booking_id=? ORDER BY changed_at,id`, [bookingId]);
  return rows;
}

async function listManagement(ids, day) {
  if (ids && !ids.length) return [];
  const conditions = [];
  const values = [];
  if (ids) {
    conditions.push(`f.id IN (${ids.map(() => '?').join(',')})`);
    values.push(...ids);
  }
  if (day) {
    conditions.push('b.start_at < DATE_ADD(?, INTERVAL 17 HOUR) AND b.end_at > DATE_SUB(?, INTERVAL 7 HOUR)');
    values.push(day,day);
  }
  const where = conditions.length ? 'WHERE ' + conditions.join(' AND ') : '';
  const [rows] = await pool.execute(`SELECT ${fields}, cu.full_name AS customer_name,
    (SELECT r.status FROM booking_cancellation_requests r WHERE r.booking_id=b.id ORDER BY r.id DESC LIMIT 1) AS cancellation_status
    ${joins} ${where} ORDER BY b.start_at DESC,b.id DESC LIMIT 100`, values);
  return rows;
}

async function saveManagementNote(userId, bookingId, note) {
  const [result] = await pool.execute(
    `UPDATE bookings b JOIN courts c ON c.id=b.court_id
     SET b.operations_note=?
     WHERE b.id=? AND (
       has_effective_role(?,'OWNER',NULL,UTC_TIMESTAMP(6))
       OR has_effective_role(?,'FACILITY_MANAGER',c.facility_id,UTC_TIMESTAMP(6))
     )`, [note, bookingId, userId, userId]
  );
  return result.affectedRows > 0;
}

async function change(bookingId,userId,state,reason) {
  const [result] = await pool.execute('CALL move_booking(?,?,?,?)',[bookingId,userId,state,reason]);
  return result[0][0];
}

async function expire() {
  const [result] = await pool.query('CALL expire_bookings()');
  return Number(result[0][0].expired_count);
}

async function saveOwnNote(userId, bookingId, note) {
  const [result] = await pool.execute(
    `UPDATE bookings b JOIN customers cu ON cu.id=b.customer_id
     SET b.operations_note=?
     WHERE b.id=? AND cu.user_id=?`,
    [note, bookingId, userId]
  );
  return result.affectedRows > 0;
}

module.exports = { hold, listOwn, findOwn, history, change, expire, listManagement, saveManagementNote, saveOwnNote };
