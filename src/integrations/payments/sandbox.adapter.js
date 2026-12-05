const { createHmac, randomBytes, timingSafeEqual } = require('node:crypto');
const { httpError } = require('../../utils/booking-time');
const env = require('../../config/env');

const secret = process.env.TV2_SANDBOX_SECRET || randomBytes(32);
const enabled = env.nodeEnv !== 'production' && process.env.TV2_SANDBOX_ENABLED !== 'false';

function reference(kind, paymentId) {
  return `tv2-mock:${kind}:${paymentId}`;
}

function sign(body) {
  return createHmac('sha256', secret).update(body).digest('hex');
}

function verify(body, signature, type) {
  if (!enabled) throw httpError(404, 'Cổng mô phỏng chưa được bật.');
  if (!Buffer.isBuffer(body) || !/^[0-9a-f]{64}$/i.test(typeof signature === 'string' ? signature : '') ||
      !timingSafeEqual(Buffer.from(signature, 'hex'), Buffer.from(sign(body), 'hex'))) {
    throw httpError(401, 'Chữ ký thông báo không hợp lệ.');
  }
  let event;
  try {
    event = JSON.parse(body);
  } catch {
    throw httpError(400, 'Thông báo không đúng định dạng.');
  }
  if (event?.type !== type || !Number.isSafeInteger(event.id) || event.id < 1 ||
      !Number.isSafeInteger(event.amount) || event.amount < 1 || typeof event.success !== 'boolean' ||
      event.reference !== reference(type, event.id) ||
      typeof event.key !== 'string' || !/^tv2-mock:[a-z]+:\d+:[A-Za-z0-9_-]{1,48}$/.test(event.key) ||
      !event.key.startsWith(event.reference + ':')) {
    throw httpError(422, 'Dữ liệu giao dịch mô phỏng không hợp lệ.');
  }
  return event;
}

function simulate(type, transaction, success) {
  const ref = reference(type, transaction.id);
  const body = Buffer.from(JSON.stringify({
    type, id: Number(transaction.id), amount: Number(transaction.amount), reference: ref,
    key: `${ref}:${success ? 'success' : 'failure'}`, success
  }));
  return { body, signature: sign(body) };
}

function paymentData(payment, bookingCode) {
  const ref = reference('payment', payment.id);
  return {
    reference: ref,
    payload: JSON.stringify({ provider:'N01SPORT sandbox', reference:ref, booking:bookingCode, amount:Number(payment.amount), currency:'VND' })
  };
}

module.exports = { enabled, reference, paymentData, verify, simulate };
