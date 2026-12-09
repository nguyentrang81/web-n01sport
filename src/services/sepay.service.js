const { timingSafeEqual } = require('node:crypto');
const env = require('../config/env');
const paymentModel = require('../models/payment.model');
const saleModel = require('../models/sale.model');
const notificationModel = require('../models/notification.model');
const { parseTransferCode } = require('../integrations/payments/vietqr');
const { conflict } = require('./booking.service');
const { httpError } = require('../utils/booking-time');

function verifyApiKey(authHeader, expectedKey) {
  if (!expectedKey || typeof authHeader !== 'string') return false;
  const match = /^(?:Apikey|Bearer)\s+(.+)$/i.exec(authHeader.trim());
  if (!match) return false;
  const actualBuf = Buffer.from(match[1].trim(), 'utf8');
  const expectedBuf = Buffer.from(expectedKey, 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

async function processWebhook(payload = {}, authHeader = '', config = env.sepay) {
  if (!config || !config.webhookKey) {
    throw httpError(503, 'Chưa cấu hình SEPAY_WEBHOOK_KEY trên máy chủ.');
  }
  if (!verifyApiKey(authHeader, config.webhookKey)) {
    throw httpError(401, 'Khóa xác thực webhook SePay không hợp lệ.');
  }

  if (String(payload.transferType || '').toLowerCase() !== 'in') {
    return { success: true, ok: true, outcome: 'IGNORED_DIRECTION' };
  }

  const amount = Math.round(Number(payload.transferAmount || 0));
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { success: true, ok: true, outcome: 'INVALID_AMOUNT' };
  }

  const combinedText = `${payload.code || ''} ${payload.content || ''} ${payload.description || ''}`;
  const parsed = parseTransferCode(combinedText);
  if (!parsed) {
    return { success: true, ok: true, outcome: 'UNMATCHED_CODE' };
  }

  const txKey = String(payload.id || payload.referenceCode || `${parsed.code}-${amount}`).slice(0, 80);

  try {
    if (parsed.kind === 'BOOKING') {
      const tx = await paymentModel.find(parsed.id);
      if (!tx) return { success: true, ok: true, kind: 'BOOKING', outcome: 'NOT_FOUND' };
      const result = await paymentModel.settle({
        id: tx.id,
        reference: tx.provider_ref || `sepay:payment:${tx.id}`,
        key: `sepay:tx:${txKey}`,
        amount,
        success: true
      });
      await notificationModel.notifyPaymentOutcome(tx.id, result?.outcome);
      return { success: true, ok: true, kind: 'BOOKING', paymentId: tx.id, outcome: result?.outcome || 'SUCCEEDED' };
    }

    const saleRes = await saleModel.settleOrderByWebhook({
      orderId: parsed.id,
      paymentKey: `sepay:sale:${txKey}`,
      amount
    });
    return { success: true, ok: true, kind: 'SALE', orderId: parsed.id, outcome: saleRes.outcome };
  } catch (error) {
    throw conflict(error);
  }
}

module.exports = {
  verifyApiKey,
  processWebhook
};
