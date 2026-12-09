const { randomUUID } = require('node:crypto');
const payment = require('../models/payment.model');
const notificationModel = require('../models/notification.model');
const mock = require('../integrations/payments/sandbox.adapter');
const booking = require('./booking.service');
const { httpError } = require('../utils/booking-time');

async function request(userId, bookingId) {
  if (!mock.enabled) throw httpError(503, 'Cổng thanh toán mô phỏng chưa bật.');
  const current = await booking.owned(userId, bookingId);
  if (!current.can_pay || Number(current.amount_due) <= 0) {
    throw httpError(409, 'Lịch đặt không còn đủ điều kiện tạo mã thanh toán.');
  }
  try {
    const row = await payment.create(bookingId, 'tv2:' + randomUUID(), current.amount_due);
    const gateway = mock.paymentData(row, current.code);
    if (!row.provider_ref) await payment.attach(row.id, gateway.reference, gateway.payload);
    return row.id;
  } catch (error) {
    throw booking.conflict(error);
  }
}

async function webhook(body, signature) {
  const event = mock.verify(body, signature, 'payment');
  const transaction = await payment.find(event.id);
  if (!transaction || transaction.provider_ref !== event.reference) throw httpError(404, 'Không tìm thấy giao dịch mô phỏng.');
  try {
    const result = await payment.settle(event);
    await notificationModel.notifyPaymentOutcome(event.id, result?.outcome);
    return result;
  } catch (error) {
    throw booking.conflict(error);
  }
}

async function simulate(paymentId, success) {
  if (!mock.enabled) throw httpError(404, 'Cổng mô phỏng chưa được bật.');
  const row = await payment.find(paymentId);
  if (!row || row.provider_ref !== mock.reference('payment', row.id)) throw httpError(404, 'Không tìm thấy giao dịch mô phỏng.');
  const event = mock.simulate('payment', row, success);
  return webhook(event.body, event.signature);
}

module.exports = { request, webhook, simulate };
