const { randomUUID } = require('node:crypto');
const pool = require('../config/database');
const booking = require('../models/booking.model');
const customer = require('../models/customer.model');
const notificationModel = require('../models/notification.model');
const pricing = require('./pricing.service');
const { httpError, id, range } = require('../utils/booking-time');

function input(body) {
  const { court_id, ngay, bat_dau, ket_thuc, khuyen_mai } = body || {};
  return {
    courtId: id(court_id),
    interval: range(ngay, bat_dau, ket_thuc),
    promotionCode: typeof khuyen_mai === 'string' ? khuyen_mai.trim() : ''
  };
}

function conflict(error) {
  if (error.sqlState === '45000') {
    const messages = {
      'Invalid customer, court, facility or booking period':
        'Không thể giữ sân: giờ bắt đầu phải sau thời điểm hiện tại, tài khoản, sân và cơ sở phải đang hoạt động.',
      'Bookings use half-hour slots from 04:00 to 22:00':
        'Chọn giờ bắt đầu và kết thúc theo mốc 30 phút, trong cùng ngày và trong khoảng 04:00–22:00.',
      'Booking conflicts with another booking or unavailable period':
        'Khung giờ vừa được giữ hoặc đặt, sân đang bị khóa hoặc cơ sở tạm dừng. Hãy tải lại lịch và chọn khung khác.',
      'Booking must fit opening hours and approved prices':
        'Khung giờ nằm ngoài giờ mở cửa hoặc chưa có bảng giá được duyệt. Hãy kiểm tra giờ mở cửa và bảng giá của sân.',
      'Invalid opening or price segment':
        'Cấu hình giờ mở cửa hoặc bảng giá của sân không hợp lệ. Cần kiểm tra lại cấu hình sân.',
      'Promotion unavailable or no uses left':
        'Mã khuyến mãi không còn hiệu lực, không áp dụng cho cơ sở này hoặc đã hết lượt. Hãy bỏ mã hoặc chọn mã khác.',
      'Voucher is invalid for this customer or promotion':
        'Voucher không còn hiệu lực hoặc không thuộc tài khoản và chương trình khuyến mãi này.',
      'Voucher requires a promotion version':
        'Voucher phải đi kèm chương trình khuyến mãi hợp lệ.',
      'Eligible coach series is required':
        'Lịch đặt định kỳ cần hồ sơ và quyền huấn luyện viên hợp lệ.',
      'Staff assignments overlap':
        'Nhân viên đã có ca phân công trùng thời gian tại cơ sở này.',
      'Insufficient facility stock':
        'Số lượng tồn kho tại cơ sở không đủ để hoàn tất đơn bán hàng.',
      'The operator does not have sales access at this facility':
        'Bạn không có quyền bán hàng hoặc thu tiền tại cơ sở này.',
      'Payment must match an open order and its line totals':
        'Đơn bán hàng không còn mở hoặc số tiền thu không khớp tổng đơn.',
      'Sale payment key is already in use':
        'Giao dịch thu tiền cho đơn hàng này đã được ghi nhận trước đó.',
      'Actor or booking change is not permitted':
        'Bạn không có quyền thực hiện thao tác chuyển trạng thái cho lịch đặt này.',
      'Invalid booking state transition':
        'Trạng thái hoặc khung giờ hiện tại của lịch đặt chưa đủ điều kiện thực hiện thao tác này.'
    };
    const message = error.sqlMessage || error.message;
    if (Object.prototype.hasOwnProperty.call(messages, message)) {
      return httpError(409, messages[message]);
    }
    return httpError(409, 'Thao tác không còn hợp lệ. Hãy kiểm tra lại lịch, ưu đãi hoặc trạng thái hiện tại.');
  }
  return error;
}

async function owned(userId, bookingId) {
  const row = await booking.findOwn(userId, bookingId);
  if (!row) throw httpError(404, 'Không tìm thấy lịch đặt của bạn.');
  return row;
}

async function makeQuote(values) {
  return pricing.quote(values.courtId, values.interval, values.promotionCode);
}

async function reserve(user, values) {
  const quote = await makeQuote(values);
  const profile = await customer.ensureCustomerProfileForUser(user);
  try {
    const held = await booking.hold({
      code: 'BK-' + randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase(),
      customerId: profile.id, courtId: values.courtId, interval: values.interval, promotionId: quote.promotionId
    });
    const isFreeConfirmed = held.status === 'CONFIRMED';
    await notificationModel.createSafe({
      userId: user.id,
      bookingId: held.id,
      facilityId: quote.court?.facility_id || null,
      kind: isFreeConfirmed ? 'BOOKING_CONFIRMED' : 'BOOKING_HELD',
      title: isFreeConfirmed ? `Xác nhận đặt sân ${held.code}` : `Đang giữ sân ${held.code} (15 phút)`,
      body: isFreeConfirmed
        ? `Lịch đặt sân ${held.code} đã được xác nhận với số tiền 0đ.`
        : `Lịch đặt ${held.code} đang được giữ chỗ 15 phút. Vui lòng hoàn tất thanh toán để xác nhận.`
    });
    return held;
  } catch (error) {
    if (error && error.sqlState === '45000') {
      let dbDiag = null;
      if (error.sqlMessage === 'Bookings use half-hour slots from 04:00 to 22:00') {
        try {
          const s = values.interval.startsAt.toISOString().slice(0, 19).replace('T', ' ');
          const e = values.interval.endsAt.toISOString().slice(0, 19).replace('T', ' ');
          const [[calc]] = await pool.execute(
            `SELECT @@session.time_zone AS tz,
                    DATE(CAST(? AS DATETIME(6)) + INTERVAL 7 HOUR) AS d1,
                    DATE(CAST(? AS DATETIME(6)) + INTERVAL 7 HOUR) AS d2,
                    TIME_TO_SEC(TIME(CAST(? AS DATETIME(6)) + INTERVAL 7 HOUR)) AS s1,
                    TIME_TO_SEC(TIME(CAST(? AS DATETIME(6)) + INTERVAL 7 HOUR)) AS s2`,
            [s, e, s, e]
          );
          const [[proc]] = await pool.execute(
            `SELECT SUBSTRING(ROUTINE_DEFINITION, LOCATE('7 HOUR', ROUTINE_DEFINITION) - 30, 320) AS def
             FROM information_schema.ROUTINES
             WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_NAME = 'hold_booking'`
          );
          dbDiag = { calc, def: proc?.def };
        } catch (diagErr) {
          dbDiag = { diagError: diagErr.message };
        }
      }
      console.error('[booking.reserve 45000]', {
        courtId: values.courtId,
        day: values.interval.day,
        start: values.interval.start,
        end: values.interval.end,
        startsAt: values.interval.startsAt.toISOString(),
        endsAt: values.interval.endsAt.toISOString(),
        sqlMessage: error.sqlMessage,
        dbDiag
      });
    }
    throw conflict(error);
  }
}

async function cancel(userId, bookingId) {
  const current = await owned(userId, bookingId);
  if (!current.can_cancel) throw httpError(409, 'Chỉ có thể tự hủy một lịch đủ điều kiện trước giờ chơi ít nhất 12 giờ.');
  try {
    const updated = await booking.change(bookingId, userId, 'CANCELLED', 'Khách tự hủy lịch đặt');
    await notificationModel.createSafe({
      userId,
      bookingId,
      facilityId: current.facility_id || null,
      kind: 'BOOKING_SELF_CANCELLED',
      title: `Đã hủy lịch đặt ${current.code}`,
      body: `Lịch đặt ${current.code} đã được chuyển sang trạng thái Đã hủy theo yêu cầu của bạn.`
    });
    return updated;
  } catch (error) {
    throw conflict(error);
  }
}

module.exports = { input, makeQuote, reserve, owned, cancel, conflict };
