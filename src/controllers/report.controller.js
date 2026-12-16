const reports = require('../models/report.model');
const { dateKey, today, id, httpError } = require('../utils/booking-time');

async function revenue(req, res) {
  const from = dateKey(req.query.from || today());
  const to = dateKey(req.query.to || from);
  if (from > to) throw httpError(422, 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  const facilityId = req.query.facilityId ? id(req.query.facilityId) : null;
  const cluster = typeof req.query.cluster === 'string' ? req.query.cluster.trim().slice(0, 80) : '';
  const groupBy = req.query.groupBy === 'month' ? 'month' : 'day';
  const serviceType = ['COURT', 'SERVICE', 'SALE', 'RENT'].includes(req.query.serviceType) ? req.query.serviceType : '';
  const report = await reports.revenue(req.user, { facilityId, cluster, from, to, groupBy, serviceType });
  if (req.query.format === 'json') return res.json(report);
  return res.render('management/reports/revenue', { pageTitle: 'Báo cáo doanh thu', ...report });
}

module.exports = { revenue };
