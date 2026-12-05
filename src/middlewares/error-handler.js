const logger = require('../utils/logger');

function errorHandler(err, req, res, next) {
  const status = err.status || 500;
  logger.error(`${req.method} ${req.originalUrl} -> ${status}: ${err.message}`);

  if (res.headersSent) {
    return next(err);
  }

  const message = status >= 500 ? 'Đã xảy ra lỗi trong quá trình xử lý yêu cầu.' : err.message;
  if (/^\/(?:api|webhooks)\//.test(req.originalUrl)) {
    return res.status(status).json({ error: message });
  }
  if (status === 404) {
    return res.status(404).render('errors/404', { pageTitle: 'Không tìm thấy | N01SPORT', requestedUrl: req.originalUrl });
  }
  if (status === 403) {
    return res.status(403).render('errors/403', {
      pageTitle: '403 - Truy cập bị từ chối | N01SPORT',
      message: err.message || 'Bạn không có quyền thực hiện thao tác này.'
    });
  }

  return res.status(status).render('errors/500', {
    pageTitle: status >= 500 ? 'Lỗi hệ thống | N01SPORT' : 'Yêu cầu chưa hoàn tất | N01SPORT',
    message, statusCode: status
  });
}

module.exports = errorHandler;
