const logger = require('../utils/logger');

function errorHandler(err, req, res, next) {
  const status = err.status || 500;
  logger.error(`${req.method} ${req.originalUrl} -> ${status}: ${err.message}`);

  if (res.headersSent) {
    return next(err);
  }

  if (status === 403) {
    return res.status(403).render('errors/403', {
      pageTitle: '403 - Truy cập bị từ chối | N01SPORT',
      message: err.message || 'Bạn không có quyền thực hiện thao tác này.'
    });
  }

  return res.status(status).render('errors/500', {
    pageTitle: '500 - Lỗi hệ thống | N01SPORT',
    message: err.message || 'Đã xảy ra lỗi trong quá trình xử lý yêu cầu.'
  });
}

module.exports = errorHandler;
