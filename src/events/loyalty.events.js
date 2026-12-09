const { EventEmitter } = require('node:events');
const pool = require('../config/database');
const logger = require('../utils/logger');

const loyaltyBus = new EventEmitter();

async function emitBookingCompletedForLoyalty({ bookingId, actorId = null }) {
  if (!bookingId) return null;

  const [[row]] = await pool.execute(
    `SELECT b.id, b.code, b.customer_id, b.amount_due, b.status, c.facility_id
     FROM bookings b
     JOIN courts c ON c.id = b.court_id
     WHERE b.id = ?
     LIMIT 1`,
    [bookingId]
  );

  if (!row || row.status !== 'COMPLETED') return null;

  const payload = {
    event: 'booking.completed.loyalty_ready',
    bookingId: Number(row.id),
    bookingCode: row.code,
    customerId: Number(row.customer_id),
    facilityId: Number(row.facility_id),
    amountPaid: Number(row.amount_due || 0),
    estimatedPoints: Math.floor(Number(row.amount_due || 0) / 10000),
    loyaltyPointsCredited: 0,
    targetModule: 'M-6.2.4'
  };

  const [[existing]] = await pool.execute(
    `SELECT id FROM audit_logs
     WHERE action = 'LOYALTY_EARN_EVENT' AND entity_type = 'bookings' AND entity_key = ?
     LIMIT 1`,
    [String(row.id)]
  );

  if (!existing) {
    await pool.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'LOYALTY_EARN_EVENT', 'bookings', ?, ?)`,
      [actorId, row.facility_id, String(row.id), JSON.stringify(payload)]
    );
  }

  loyaltyBus.emit('booking.completed', payload);
  return { emitted: true, deduplicated: Boolean(existing), payload };
}

async function emitBookingCompletedSafe(args) {
  try {
    return await emitBookingCompletedForLoyalty(args);
  } catch (error) {
    logger.warn('Không thể phát sự kiện chờ tích điểm:', error.message);
    return null;
  }
}

module.exports = {
  loyaltyBus,
  emitBookingCompletedForLoyalty,
  emitBookingCompletedSafe
};
