const pool = require('../config/database');

async function listForBooking(bookingId) {
  const [rows] = await pool.execute(
    `SELECT rr.id,rr.amount,rr.status AS request_status,p.status AS payment_status,r.status,r.settled_at
     FROM refund_requests rr JOIN payments p ON p.id=rr.payment_id
     LEFT JOIN refunds r ON r.id=(SELECT MAX(r2.id) FROM refunds r2 WHERE r2.request_id=rr.id)
     WHERE p.booking_id=? ORDER BY rr.id DESC`, [bookingId]);
  return rows;
}

async function queue() {
  const [[cancellations], [refunds], [payments], [paymentHistory], [paymentEvents]] = await Promise.all([
    pool.execute(`SELECT r.*,b.code AS booking_code,b.status AS booking_status,c.name AS court_name,
       f.name AS facility_name, u.full_name AS requested_name
       FROM booking_cancellation_requests r JOIN bookings b ON b.id=r.booking_id
       JOIN users u ON u.id=r.requested_by JOIN courts c ON c.id=b.court_id JOIN facilities f ON f.id=c.facility_id
       ORDER BY (r.status='PENDING') DESC,r.id DESC LIMIT 100`),
    pool.execute(`SELECT rr.id,rr.amount,c.code AS booking_code,p.status AS payment_status,
      r.id AS attempt_id,r.status,r.settled_at
      FROM refund_requests rr JOIN payments p ON p.id=rr.payment_id JOIN bookings c ON c.id=p.booking_id
      LEFT JOIN refunds r ON r.id=(SELECT MAX(r2.id) FROM refunds r2 WHERE r2.request_id=rr.id)
      WHERE rr.status='APPROVED' ORDER BY rr.id DESC LIMIT 100`),
    pool.execute(`SELECT p.id,p.amount,p.status,b.code AS booking_code,b.status AS booking_status,
       EXISTS(SELECT 1 FROM refund_requests r WHERE r.payment_id=p.id AND r.status<>'REJECTED') AS has_refund
       FROM payments p JOIN bookings b ON b.id=p.booking_id
       WHERE p.provider_ref LIKE 'tv2-mock:payment:%' AND p.status IN ('PENDING','FAILED','LATE_SUCCESS')
       ORDER BY p.id DESC LIMIT 100`),
    pool.execute(`SELECT p.id,p.amount,p.status,p.created_at,p.received_at,
       b.code AS booking_code,b.status AS booking_status,b.start_at,b.end_at,
       c.name AS court_name,f.name AS facility_name
       FROM payments p JOIN bookings b ON b.id=p.booking_id
       JOIN courts c ON c.id=b.court_id JOIN facilities f ON f.id=c.facility_id
       WHERE p.provider_ref LIKE 'tv2-mock:payment:%'
       ORDER BY p.id DESC LIMIT 100`),
    pool.execute(`SELECT e.id,e.payment_id,e.reported_amount,e.received_at,e.outcome,
       b.code AS booking_code
       FROM payment_events e JOIN payments p ON p.id=e.payment_id
       JOIN bookings b ON b.id=p.booking_id
       WHERE p.provider_ref LIKE 'tv2-mock:payment:%'
       ORDER BY e.id DESC LIMIT 100`)
  ]);
  return { cancellations, refunds, payments, paymentHistory, paymentEvents };
}

async function decide(id, actor, approved, reason) {
  await pool.execute('CALL tv2_decide_cancellation(?,?,?,?)', [id,actor,approved ? 1 : 0,reason]);
}
async function reconcile(id, actor, reason) {
  await pool.execute('CALL tv2_approve_reconciliation(?,?,?)',[id,actor,reason]);
}
async function attempt(id) {
  const [[row]] = await pool.execute(`SELECT rr.id,rr.amount,
    (SELECT COUNT(*) FROM refunds r WHERE r.request_id=rr.id AND r.status='FAILED') AS failures,
    (SELECT MAX(r.id) FROM refunds r WHERE r.request_id=rr.id AND r.status IN ('PENDING','SUCCEEDED')) AS current_attempt
    FROM refund_requests rr WHERE rr.id=? AND rr.status='APPROVED'`,[id]);
  return row;
}
async function retry(request) {
  const [result] = await pool.execute('CALL create_refund_attempt(?,?,?)',
    [request.id,`tv2:refund:${request.id}:${request.failures}`,request.amount]);
  return result[0][0];
}
async function find(attemptId) {
  const [[row]] = await pool.execute('SELECT id,status,amount,attempt_key FROM refunds WHERE id=?', [attemptId]);
  return row;
}
async function settle(event) {
  const [result] = await pool.execute('CALL settle_refund_attempt(?,?,?,?)',
    [event.id,event.reference,event.amount,event.success ? 1 : 0]);
  return result[0][0];
}
module.exports = { listForBooking, queue, decide, reconcile, attempt, retry, find, settle };
