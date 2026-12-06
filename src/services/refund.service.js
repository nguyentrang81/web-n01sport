const refund = require('../models/refund.model');
const notificationModel = require('../models/notification.model');
const mock = require('../integrations/payments/sandbox.adapter');
const booking = require('./booking.service');
const { httpError } = require('../utils/booking-time');

async function retry(requestId) {
  if (!mock.enabled) throw httpError(404, 'Cổng mô phỏng chưa được bật.');
  const request = await refund.attempt(requestId);
  if (!request || request.current_attempt || !Number(request.failures)) {
    throw httpError(409, 'Chỉ có thể thử lại khi lần hoàn trước đã thất bại.');
  }
  try {
    return await refund.retry(request);
  } catch (error) {
    throw booking.conflict(error);
  }
}

async function webhook(body, signature) {
  const event = mock.verify(body, signature, 'refund');
  const row = await refund.find(event.id);
  if (!row?.attempt_key.startsWith('tv2:refund:')) throw httpError(404, 'Không tìm thấy yêu cầu hoàn mô phỏng.');
  try {
    const result = await refund.settle(event);
    await notificationModel.notifyRefundOutcome(event.id, event.success);
    return result;
  } catch (error) {
    throw booking.conflict(error);
  }
}

async function simulate(attemptId, success) {
  if (!mock.enabled) throw httpError(404, 'Cổng mô phỏng chưa được bật.');
  const row = await refund.find(attemptId);
  if (!row?.attempt_key.startsWith('tv2:refund:')) throw httpError(404, 'Không tìm thấy yêu cầu hoàn mô phỏng.');
  const event = mock.simulate('refund', row, success);
  return webhook(event.body, event.signature);
}

module.exports = { retry, webhook, simulate };
