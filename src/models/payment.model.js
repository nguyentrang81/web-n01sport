const pool = require('../config/database');
const { resolveClubName } = require('../utils/club-name');

async function create(bookingId, key, amount) {
  const [result] = await pool.execute('CALL create_payment_request(?,?,?)', [bookingId,key,amount]);
  return result[0][0];
}
async function attach(paymentId, reference, payload) {
  const [result] = await pool.execute('CALL attach_payment_gateway(?,?,?)',[paymentId,reference,payload]);
  return result[0][0];
}
async function settle(event) {
  const [result] = await pool.execute('CALL record_payment_callback(?,?,?,?,?)',
    [event.id,event.reference,event.key,event.amount,event.success ? 1 : 0]);
  return result[0][0];
}
async function list(bookingId) {
  const [rows] = await pool.execute(`SELECT id,status,amount,provider_ref,qr_payload,received_at FROM payments
     WHERE booking_id=? ORDER BY id DESC`, [bookingId]);
  return rows;
}
async function find(paymentId) {
  const [[row]] = await pool.execute('SELECT id,status,amount,provider_ref FROM payments WHERE id=?',[paymentId]);
  return row;
}

async function listCustomerHistory(userId) {
  const [[paymentRows], [refundRows]] = await Promise.all([
    pool.execute(
      `SELECT p.id, p.booking_id, p.status, p.amount, p.provider_ref, p.created_at, p.received_at,
              b.code AS booking_code, b.status AS booking_status, b.start_at,
              c.name AS court_name, st.name AS sport_name, f.code AS facility_code, f.name AS facility_name
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       JOIN customers cu ON cu.id = b.customer_id
       JOIN courts c ON c.id = b.court_id
       LEFT JOIN sport_types st ON st.id = c.sport_type_id
       JOIN facilities f ON f.id = c.facility_id
       WHERE cu.user_id = ?
       ORDER BY COALESCE(p.received_at, p.created_at) DESC, p.id DESC
       LIMIT 100`,
      [userId]
    ),
    pool.execute(
      `SELECT rr.id, p.booking_id, rr.amount, rr.status AS request_status,
              r.status AS refund_status, r.settled_at, rr.requested_at,
              b.code AS booking_code, c.name AS court_name, st.name AS sport_name, f.code AS facility_code, f.name AS facility_name
       FROM refund_requests rr
       JOIN payments p ON p.id = rr.payment_id
       JOIN bookings b ON b.id = p.booking_id
       JOIN customers cu ON cu.id = b.customer_id
       JOIN courts c ON c.id = b.court_id
       LEFT JOIN sport_types st ON st.id = c.sport_type_id
       JOIN facilities f ON f.id = c.facility_id
       LEFT JOIN refunds r ON r.id = (SELECT MAX(r2.id) FROM refunds r2 WHERE r2.request_id = rr.id)
       WHERE cu.user_id = ?
       ORDER BY COALESCE(r.settled_at, rr.requested_at) DESC, rr.id DESC
       LIMIT 100`,
      [userId]
    )
  ]);

  const paymentItems = paymentRows.map((row) => ({
    kind: 'PAYMENT',
    id: row.id,
    txCode: `N01BK${row.id}`,
    bookingId: row.booking_id,
    bookingCode: row.booking_code,
    courtName: row.court_name,
    facilityName: resolveClubName(row.facility_code, row.sport_name, row.facility_name),
    amount: Number(row.amount || 0),
    status: row.status,
    providerRef: row.provider_ref || '',
    occurredAt: row.received_at || row.created_at
  }));

  const refundItems = refundRows.map((row) => {
    let status = 'PENDING';
    if (row.refund_status === 'SUCCEEDED') status = 'SUCCEEDED';
    else if (row.refund_status === 'FAILED') status = 'FAILED';
    else if (row.request_status === 'REJECTED') status = 'REJECTED';
    return {
      kind: 'REFUND',
      id: row.id,
      txCode: `RF${row.id}`,
      bookingId: row.booking_id,
      bookingCode: row.booking_code,
      courtName: row.court_name,
      facilityName: row.facility_name,
      amount: Number(row.amount || 0),
      status,
      providerRef: row.request_status || '',
      occurredAt: row.settled_at || row.requested_at
    };
  });

  const transactions = [...paymentItems, ...refundItems].sort((a, b) => {
    const ta = a.occurredAt ? new Date(a.occurredAt).getTime() : 0;
    const tb = b.occurredAt ? new Date(b.occurredAt).getTime() : 0;
    return tb - ta || b.id - a.id;
  });

  const totalPaid = paymentItems
    .filter((item) => item.status === 'SUCCEEDED')
    .reduce((sum, item) => sum + item.amount, 0);
  const totalRefunded = refundItems
    .filter((item) => item.status === 'SUCCEEDED')
    .reduce((sum, item) => sum + item.amount, 0);

  return {
    transactions,
    summary: {
      totalPaid,
      totalRefunded,
      paymentCount: paymentItems.length,
      refundCount: refundItems.length,
      totalCount: transactions.length
    }
  };
}

module.exports = { create, attach, settle, list, find, listCustomerHistory };
