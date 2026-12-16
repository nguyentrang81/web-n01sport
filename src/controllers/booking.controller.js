const bookingModel = require('../models/booking.model');
const paymentModel = require('../models/payment.model');
const refundModel = require('../models/refund.model');
const notificationModel = require('../models/notification.model');
const pool = require('../config/database');
const booking = require('../services/booking.service');
const availability = require('../services/availability.service');
const mock = require('../integrations/payments/sandbox.adapter');
const vietqr = require('../integrations/payments/vietqr');
const facility = require('../models/facility.model');
const { id, dateKey, today, httpError } = require('../utils/booking-time');

async function renderDraft(res, courtId, day, values = {}, quote = null) {
  const schedule = await availability.daily(courtId, day);
  const facilitySchedules = await availability.facilityDaily(
    schedule.court.facility_id,
    schedule.court.sport_type_id,
    schedule.day
  );
  return res.render('customer/bookings/create', {
    pageTitle: 'Đặt lịch · ' + schedule.court.name + ' | N01SPORT', schedule, facilitySchedules, values, quote, today: today()
  });
}

async function showCreate(req, res) {
  return renderDraft(res, id(req.params.id), req.query.ngay, {
    start: req.query.bat_dau, end: req.query.ket_thuc, promotionCode: ''
  });
}

async function showQuote(req, res) {
  const { courtId, interval, promotionCode } = booking.input(req.body);
  const quote = await booking.makeQuote({ courtId, interval, promotionCode });
  return renderDraft(res, courtId, interval.day, { ...interval, promotionCode }, quote);
}

async function notifyReceptionAboutNote(user, bookingId, note) {
  if (!note) return;
  try {
    const current = await bookingModel.findOwn(user.id, bookingId);
    if (!current || !current.facility_id) return;
    const [staffRows] = await pool.execute(
      `SELECT DISTINCT e.user_id
       FROM facility_staff_assignments a
       JOIN employees e ON e.id = a.employee_id
       WHERE a.facility_id = ? AND a.position_code = 'RECEPTIONIST'
         AND a.starts_at <= UTC_TIMESTAMP(6) AND (a.ends_at IS NULL OR a.ends_at > UTC_TIMESTAMP(6))
         AND e.status = 'ACTIVE'`,
      [current.facility_id]
    );
    await Promise.all(staffRows.map((row) => notificationModel.createSafe({
      userId: row.user_id,
      bookingId: current.id,
      facilityId: current.facility_id,
      kind: 'BOOKING_CUSTOMER_NOTE',
      title: `Ghi chú mới từ khách — ${current.code}`,
      body: `${user.full_name || 'Khách hàng'} (${current.court_name}): "${note}"`
    })));
  } catch (_) {
    // Non-blocking notification to reception
  }
}

async function store(req, res) {
  if (!req.user.phone || !String(req.user.phone).trim()) {
    req.setFlash('warning', 'Vui lòng bổ sung số điện thoại liên hệ trước khi đặt sân.');
    return res.redirect(303, '/tai-khoan/ho-so?needPhone=1');
  }
  const initialNote = typeof req.body.ghi_chu === 'string' ? req.body.ghi_chu.trim().slice(0, 500) : '';
  const held = await booking.reserve(req.user, booking.input(req.body));
  if (initialNote) {
    await bookingModel.saveOwnNote(req.user.id, held.id, initialNote).catch(() => {});
    await notifyReceptionAboutNote(req.user, held.id, initialNote);
  }
  req.setFlash('success', held.status === 'CONFIRMED'
    ? 'Đã xác nhận lịch đặt (0đ).'
    : 'Đã giữ sân 15 phút. Hãy thanh toán trong thời gian giữ chỗ.');
  return res.redirect(303, '/tai-khoan/lich-dat/' + held.id);
}

async function list(req, res) {
  return res.render('customer/bookings/index', {
    pageTitle: 'Lịch đặt của tôi', bookings: await bookingModel.listOwn(req.user.id)
  });
}

async function show(req, res) {
  const current = await booking.owned(req.user.id, id(req.params.id));
  const [payments, history, refunds] = await Promise.all([
    paymentModel.list(current.id), bookingModel.history(current.id), refundModel.listForBooking(current.id)
  ]);
  return res.render('customer/bookings/show', {
    pageTitle: 'Lịch đặt ' + current.code,
    current,
    payments,
    history,
    refunds,
    mockEnabled: mock.enabled,
    vietQrEnabled: vietqr.isConfigured()
  });
}

async function cancel(req, res) {
  const bookingId = id(req.params.id);
  await booking.cancel(req.user.id, bookingId);
  req.setFlash('success', 'Đã hủy lịch đặt.');
  return res.redirect(303, '/tai-khoan/lich-dat/' + bookingId);
}

async function managementList(req, res) {
  const owner = facility.hasGlobalOwnerAccess(req.user);
  const scopes = owner ? null : facility.getManagedFacilityIds(req.user);
  const day = req.query.ngay ? dateKey(req.query.ngay) : '';
  return res.render('management/bookings/index', {
    pageTitle: 'Booking tại cơ sở', bookings: await bookingModel.listManagement(scopes, day), day
  });
}

async function saveManagementNote(req, res) {
  const bookingId = id(req.params.id);
  const { note, ngay } = req.body;
  if (typeof note !== 'string' || note.trim().length > 1000) {
    throw httpError(422, 'Ghi chú phải có tối đa 1.000 ký tự.');
  }
  const day = ngay ? dateKey(ngay) : '';
  const saved = await bookingModel.saveManagementNote(req.user.id, bookingId, note.trim() || null);
  if (!saved) throw httpError(404, 'Không tìm thấy booking trong phạm vi quản lý.');
  req.setFlash('success', 'Đã lưu ghi chú booking.');
  return res.redirect(303, '/quan-ly/lich-dat' + (day ? '?ngay=' + day : ''));
}

async function saveOwnNote(req, res) {
  const bookingId = id(req.params.id);
  const note = typeof req.body.note === 'string' ? req.body.note.trim() : '';
  if (note.length > 500) {
    throw httpError(422, 'Ghi chú của khách tối đa 500 ký tự.');
  }
  const saved = await bookingModel.saveOwnNote(req.user.id, bookingId, note || null);
  if (!saved) throw httpError(404, 'Không tìm thấy lịch đặt.');
  await notifyReceptionAboutNote(req.user, bookingId, note);
  req.setFlash('success', 'Đã lưu ghi chú cho lịch đặt và chuyển tới lễ tân.');
  return res.redirect(303, '/tai-khoan/lich-dat/' + bookingId);
}

module.exports = { showCreate, showQuote, store, list, show, cancel, saveOwnNote, managementList, saveManagementNote };
