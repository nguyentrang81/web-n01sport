const pool = require('../config/database');
const logger = require('../utils/logger');

async function listByUser(userId, { unreadOnly = false } = {}) {
  const filter = unreadOnly ? ' AND n.read_at IS NULL' : '';
  const [rows] = await pool.execute(
    `SELECT n.id, n.user_id, n.booking_id, n.payment_id, n.facility_id,
            n.kind, n.channel, n.title, n.body, n.status, n.created_at, n.sent_at, n.read_at,
            b.code AS booking_code
     FROM notifications n
     LEFT JOIN bookings b ON b.id = n.booking_id
     WHERE n.user_id = ?${filter}
     ORDER BY (n.read_at IS NULL) DESC, n.id DESC
     LIMIT 100`,
    [userId]
  );
  return rows;
}

async function countUnread(userId) {
  const [[row]] = await pool.execute(
    `SELECT COUNT(*) AS unread_count FROM notifications WHERE user_id = ? AND read_at IS NULL`,
    [userId]
  );
  return Number(row?.unread_count || 0);
}

async function markRead(userId, notificationId) {
  const [result] = await pool.execute(
    `UPDATE notifications
     SET read_at = COALESCE(read_at, UTC_TIMESTAMP(6))
     WHERE id = ? AND user_id = ?`,
    [notificationId, userId]
  );
  return result.affectedRows > 0;
}

async function markAllRead(userId) {
  const [result] = await pool.execute(
    `UPDATE notifications
     SET read_at = UTC_TIMESTAMP(6)
     WHERE user_id = ? AND read_at IS NULL`,
    [userId]
  );
  return result.affectedRows;
}

async function createInApp({
  userId,
  bookingId = null,
  paymentId = null,
  facilityId = null,
  kind,
  title,
  body
}) {
  if (!userId || !kind || !title || !body) return null;

  const [[existing]] = await pool.execute(
    `SELECT id FROM notifications
     WHERE user_id = ? AND kind = ? AND booking_id <=> ? AND payment_id <=> ?
     LIMIT 1`,
    [userId, kind, bookingId, paymentId]
  );
  if (existing) return existing.id;

  const [result] = await pool.execute(
    `INSERT INTO notifications
       (user_id, booking_id, payment_id, facility_id, kind, channel, title, body, status, sent_at)
     VALUES (?, ?, ?, ?, ?, 'IN_APP', ?, ?, 'SENT', UTC_TIMESTAMP(6))`,
    [userId, bookingId, paymentId, facilityId, kind, String(title).slice(0, 160), String(body)]
  );
  return result.insertId;
}

async function createSafe(payload) {
  try {
    return await createInApp(payload);
  } catch (error) {
    logger.warn('Không thể tạo thông báo in-app:', error.message);
    return null;
  }
}

async function notifyBookingStatus(bookingId, kind, title, body, paymentId = null) {
  try {
    const [[row]] = await pool.execute(
      `SELECT c.user_id, b.code, ct.facility_id
       FROM bookings b
       JOIN customers c ON c.id = b.customer_id
       JOIN courts ct ON ct.id = b.court_id
       WHERE b.id = ?
       LIMIT 1`,
      [bookingId]
    );
    if (!row || !row.user_id) return null;
    return await createSafe({
      userId: row.user_id,
      bookingId,
      paymentId,
      facilityId: row.facility_id,
      kind,
      title: typeof title === 'function' ? title(row.code) : title,
      body: typeof body === 'function' ? body(row.code) : body
    });
  } catch (error) {
    logger.warn('Không thể tra cứu người nhận thông báo booking:', error.message);
    return null;
  }
}

async function notifyPaymentOutcome(paymentId, outcome) {
  const map = {
    SUCCEEDED: {
      kind: 'PAYMENT_SUCCEEDED',
      title: (code) => `Thanh toán thành công (${code})`,
      body: (code) => `Giao dịch cho lịch đặt ${code} đã được xác nhận. Lịch đặt của bạn đã chuyển sang trạng thái Đã xác nhận.`
    },
    FAILED: {
      kind: 'PAYMENT_FAILED',
      title: (code) => `Thanh toán chưa thành công (${code})`,
      body: (code) => `Giao dịch cho lịch đặt ${code} báo thất bại. Bạn có thể tạo lại mã QR trong thời gian giữ sân.`
    },
    RECONCILE: {
      kind: 'PAYMENT_LATE',
      title: (code) => `Khoản thu cần đối soát (${code})`,
      body: (code) => `Thanh toán cho lịch đặt ${code} đến sau khi giữ sân hết hạn hoặc sân bị chặn, đã chuyển bộ phận đối soát xử lý.`
    }
  };
  const cfg = map[outcome];
  if (!cfg) return null;

  try {
    const [[row]] = await pool.execute(
      `SELECT p.booking_id, b.code, c.user_id, ct.facility_id
       FROM payments p
       JOIN bookings b ON b.id = p.booking_id
       JOIN customers c ON c.id = b.customer_id
       JOIN courts ct ON ct.id = b.court_id
       WHERE p.id = ?
       LIMIT 1`,
      [paymentId]
    );
    if (!row || !row.user_id) return null;
    return await createSafe({
      userId: row.user_id,
      bookingId: row.booking_id,
      paymentId,
      facilityId: row.facility_id,
      kind: cfg.kind,
      title: cfg.title(row.code),
      body: cfg.body(row.code)
    });
  } catch (error) {
    logger.warn('Không thể tạo thông báo thanh toán:', error.message);
    return null;
  }
}

async function notifyRefundOutcome(refundId, success) {
  if (!success) return null;
  try {
    const [[row]] = await pool.execute(
      `SELECT r.amount, p.id AS payment_id, p.booking_id, b.code, c.user_id, ct.facility_id
       FROM refunds r
       JOIN refund_requests rr ON rr.id = r.request_id
       JOIN payments p ON p.id = rr.payment_id
       JOIN bookings b ON b.id = p.booking_id
       JOIN customers c ON c.id = b.customer_id
       JOIN courts ct ON ct.id = b.court_id
       WHERE r.id = ?
       LIMIT 1`,
      [refundId]
    );
    if (!row || !row.user_id) return null;
    return await createSafe({
      userId: row.user_id,
      bookingId: row.booking_id,
      paymentId: row.payment_id,
      facilityId: row.facility_id,
      kind: 'REFUND_SUCCEEDED',
      title: `Hoàn tiền thành công (${row.code})`,
      body: `Khoản hoàn ${Number(row.amount || 0).toLocaleString('vi-VN')} đ cho lịch đặt ${row.code} đã được xử lý thành công.`
    });
  } catch (error) {
    logger.warn('Không thể tạo thông báo hoàn tiền:', error.message);
    return null;
  }
}

module.exports = {
  listByUser,
  countUnread,
  markRead,
  markAllRead,
  createInApp,
  createSafe,
  notifyBookingStatus,
  notifyPaymentOutcome,
  notifyRefundOutcome
};
