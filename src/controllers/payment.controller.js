const QRCode = require('qrcode');
const booking = require('../services/booking.service');
const payments = require('../models/payment.model');
const refunds = require('../models/refund.model');
const service = require('../services/payment.service');
const sepayService = require('../services/sepay.service');
const vietqr = require('../integrations/payments/vietqr');
const { id, httpError } = require('../utils/booking-time');

async function request(req, res) {
  const bookingId = id(req.params.id);
  await service.request(req.user.id, bookingId);
  return res.redirect(303, '/tai-khoan/lich-dat/' + bookingId + '/thanh-toan');
}

async function qr(req, res) {
  const current = await booking.owned(req.user.id, id(req.params.id));
  const attempts = await payments.list(current.id);
  const active = current.can_pay && attempts.find(row => row.status === 'PENDING' && row.qr_payload);
  const vietQr = active && vietqr.isConfigured()
    ? await vietqr.buildQrDetails({
        amount: current.amount_due,
        message: vietqr.bookingTransferCode(active.id)
      })
    : null;
  return res.render('customer/payments/qr', {
    pageTitle: vietQr ? 'Thanh toán chuyển khoản QR' : 'Thanh toán mô phỏng',
    current,
    active,
    vietQr,
    qrData: vietQr
      ? vietQr.qrDataUrl
      : (active ? await QRCode.toDataURL(active.qr_payload, { width: 260, margin: 2 }) : null)
  });
}

async function receipt(req, res) {
  const current = await booking.owned(req.user.id, id(req.params.id));
  const [attempts, refundList] = await Promise.all([payments.list(current.id), refunds.listForBooking(current.id)]);
  const captured = attempts.filter(row => row.status === 'SUCCEEDED');
  if (!captured.length) throw httpError(404, 'Lịch đặt này chưa có khoản thu để cấp biên nhận.');
  return res.render('customer/payments/receipt', {
    pageTitle: 'Biên nhận ' + current.code, current, captured, refunds: refundList
  });
}

async function webhook(req, res) {
  return res.json(await service.webhook(req.rawBody, req.get('X-TV2-Signature')));
}

async function sepayWebhook(req, res) {
  const result = await sepayService.processWebhook(req.body, req.get('Authorization'));
  return res.json(result);
}

async function statusJson(req, res) {
  const current = await booking.owned(req.user.id, id(req.params.id));
  const paid = current.status === 'CONFIRMED';
  return res.json({
    bookingId: current.id,
    bookingStatus: current.status,
    paid,
    redirectUrl: paid ? `/tai-khoan/lich-dat/${current.id}` : null
  });
}

async function simulate(req, res) {
  if (!['success','failure'].includes(req.body.result)) throw httpError(422, 'Kết quả mô phỏng không hợp lệ.');
  const result = await service.simulate(id(req.params.id), req.body.result === 'success');
  const label = {
    SUCCEEDED:'Đã xác nhận thu tiền.', FAILED:'Đã ghi giao dịch thất bại.',
    DUPLICATE:'Sự kiện này đã được ghi nhận.', RECONCILE:'Khoản thu đã chuyển sang đối soát.',
    ALREADY_CAPTURED:'Khoản thu đã được ghi nhận.', MISMATCH:'Thông tin giao dịch không khớp.'
  }[result.outcome] || result.outcome;
  req.setFlash('success', label);
  return res.redirect(303, '/chu-he-thong/hoan-tien');
}

async function history(req, res) {
  const { transactions, summary } = await payments.listCustomerHistory(req.user.id);
  return res.render('customer/payments/history', {
    pageTitle: 'Lịch sử giao dịch · N01SPORT',
    transactions,
    summary
  });
}

module.exports = { request, qr, receipt, history, webhook, sepayWebhook, statusJson, simulate };
