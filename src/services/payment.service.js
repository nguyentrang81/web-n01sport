const { randomUUID } = require('node:crypto');
const payment = require('../models/payment.model');
const notificationModel = require('../models/notification.model');
const mock = require('../integrations/payments/sandbox.adapter');
const vietqr = require('../integrations/payments/vietqr');
const booking = require('./booking.service');
const { httpError } = require('../utils/booking-time');

async function request(userId, bookingId) {
  const vietQrReady = vietqr.isConfigured();
  if (!mock.enabled && !vietQrReady) throw httpError(503, 'Cổng thanh toán chưa được cấu hình.');
  const current = await booking.owned(userId, bookingId);
  if (!current.can_pay || Number(current.amount_due) <= 0) {
    throw httpError(409, 'Lịch đặt không còn đủ điều kiện tạo mã thanh toán.');
  }
  try {
    const row = await payment.create(bookingId, 'tv2:' + randomUUID(), current.amount_due);
    if (!row.provider_ref) {
      if (mock.enabled) {
        const gateway = mock.paymentData(row, current.code);
        await payment.attach(row.id, gateway.reference, gateway.payload);
      } else {
        const qrInfo = await vietqr.buildQrDetails({
          amount: current.amount_due,
          message: vietqr.bookingTransferCode(row.id)
        });
        await payment.attach(row.id, `vietqr:payment:${row.id}`, qrInfo.payload);
      }
    }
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
