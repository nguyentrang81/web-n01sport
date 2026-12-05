const refunds = require('../models/refund.model');
const service = require('../services/refund.service');
const { conflict } = require('../services/booking.service');
const mock = require('../integrations/payments/sandbox.adapter');
const { id, httpError } = require('../utils/booking-time');

const queueUrl = '/chu-he-thong/hoan-tien';

function reason(body) {
  const value = typeof body.reason === 'string' ? body.reason.trim() : '';
  if (value.length > 1000) throw httpError(422, 'Lý do tối đa 1.000 ký tự.');
  return value;
}

async function list(req, res) {
  return res.render('owner/refunds/index', {
    pageTitle: 'Xử lý sự cố và hoàn tiền', mockEnabled: mock.enabled, ...await refunds.queue()
  });
}
async function decide(req, res) {
  if (!['approve','reject'].includes(req.body.decision)) throw httpError(422, 'Quyết định không hợp lệ.');
  try {
    await refunds.decide(id(req.params.id), req.user.id, req.body.decision === 'approve', reason(req.body));
  } catch (error) { throw conflict(error); }
  req.setFlash('success', 'Đã lưu quyết định hủy lịch.');
  return res.redirect(303, queueUrl);
}
async function reconcile(req, res) {
  try {
    await refunds.reconcile(id(req.params.id), req.user.id, reason(req.body));
  } catch (error) { throw conflict(error); }
  req.setFlash('success', 'Đã duyệt trả khoản thu bất thường.');
  return res.redirect(303, queueUrl);
}
async function retry(req, res) {
  await service.retry(id(req.params.id));
  req.setFlash('success', 'Đã tạo lần hoàn mới.');
  return res.redirect(303, queueUrl);
}
async function simulate(req, res) {
  if (!['success','failure'].includes(req.body.result)) throw httpError(422, 'Kết quả mô phỏng không hợp lệ.');
  const result = await service.simulate(id(req.params.id), req.body.result === 'success');
  req.setFlash('success', result.status === 'SUCCEEDED' ? 'Cổng đã xác nhận hoàn tiền.' : 'Cổng đã báo hoàn tiền thất bại.');
  return res.redirect(303, queueUrl);
}
async function webhook(req, res) {
  return res.json(await service.webhook(req.rawBody, req.get('X-TV2-Signature')));
}

module.exports = { list, decide, reconcile, retry, simulate, webhook };
