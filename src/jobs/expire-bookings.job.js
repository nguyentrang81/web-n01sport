const bookings = require('../models/booking.model');
const logger = require('../utils/logger');

function startExpiryJob() {
  let running = false;
  const expire = async () => {
    if (running) return;
    running = true;
    try {
      await bookings.expire();
    } catch (error) {
      logger.error('Không thể cập nhật lịch đặt hết hạn:', error.message);
    } finally {
      running = false;
    }
  };

  const timer = setInterval(expire, 30000).unref();
  void expire();
  return () => clearInterval(timer);
}

module.exports = { startExpiryJob };
