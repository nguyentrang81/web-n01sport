const pool = require('../config/database');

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
module.exports = { create, attach, settle, list, find };
