const crypto = require('crypto');

function ensureCsrfToken(req, res, next) {
  if (!req.session) {
    return next();
  }
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;
  next();
}

function verifyCsrfToken(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  // Webhook routes use provider signature verification instead of browser session CSRF
  if (req.path.startsWith('/webhooks/')) {
    return next();
  }

  const sessionToken = req.session && req.session.csrfToken;
  const submittedToken =
    (req.body && req.body._csrf) ||
    req.headers['x-csrf-token'] ||
    req.headers['csrf-token'];

  if (!sessionToken || !submittedToken || sessionToken !== submittedToken) {
    const err = new Error('Phiên biểu mẫu không hợp lệ hoặc đã hết hạn (CSRF). Vui lòng tải lại trang và thử lại.');
    err.status = 403;
    return next(err);
  }

  next();
}

module.exports = {
  ensureCsrfToken,
  verifyCsrfToken
};
