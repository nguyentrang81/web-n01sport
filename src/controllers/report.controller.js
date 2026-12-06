const reports = require('../models/report.model');
const { dateKey, today, id, httpError } = require('../utils/booking-time');

async function revenue(req, res) {
  const from = dateKey(req.query.from || today());
  const to = dateKey(req.query.to || from);
  if (from > to) throw httpError(422, 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.');
  const facilityId = req.query.facilityId ? id(req.query.facilityId) : null;
  const groupBy = req.query.groupBy === 'month' ? 'month' : 'day';
  const report = await reports.revenue(req.user, { facilityId, from, to, groupBy });
  if (req.query.format === 'json') return res.json(report);
  return res.render('management/reports/revenue', { pageTitle: 'Báo cáo doanh thu', ...report });
}

module.exports = { revenue };
