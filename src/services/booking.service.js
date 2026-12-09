const { randomUUID } = require('node:crypto');
const booking = require('../models/booking.model');
const customer = require('../models/customer.model');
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
        'Lịch đặt định kỳ cần hồ sơ và quyền huấn luyện viên hợp lệ.'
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
    return await booking.hold({
      code: 'BK-' + randomUUID().replaceAll('-', '').slice(0, 24).toUpperCase(),
      customerId: profile.id, courtId: values.courtId, interval: values.interval, promotionId: quote.promotionId
    });
  } catch (error) {
    throw conflict(error);
  }
}

async function cancel(userId, bookingId) {
  const current = await owned(userId, bookingId);
  if (!current.can_cancel) throw httpError(409, 'Chỉ có thể tự hủy một lịch đủ điều kiện trước giờ chơi ít nhất 12 giờ.');
  try {
    return await booking.change(bookingId, userId, 'CANCELLED', 'Khách tự hủy lịch đặt');
  } catch (error) {
    throw conflict(error);
  }
}

module.exports = { input, makeQuote, reserve, owned, cancel, conflict };
