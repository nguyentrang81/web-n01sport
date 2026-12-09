const path = require('path');
const express = require('express');
const createSessionMiddleware = require('./config/session');
const { ensureCsrfToken, verifyCsrfToken } = require('./middlewares/csrf');
const { attachCurrentUser } = require('./middlewares/require-auth');
const routes = require('./routes');
const notFoundHandler = require('./middlewares/not-found');
const errorHandler = require('./middlewares/error-handler');
const { money, formatDateTime } = require('./utils/booking-time');

const app = express();

app.set('trust proxy', 1);
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(express.static(path.join(__dirname, '..', 'public'), {
  maxAge: process.env.NODE_ENV === 'production' ? '7d' : 0,
  etag: true
}));
app.use(express.urlencoded({ extended: true }));
app.use(express.json({
  verify(req, res, buffer) {
    if (req.path.startsWith('/webhooks/')) req.rawBody = Buffer.from(buffer);
  }
}));
app.locals.money = money;
app.locals.formatDateTime = formatDateTime;
app.locals.bookingLabels = {
  PENDING_PAYMENT: 'Chờ thanh toán', CONFIRMED: 'Đã xác nhận', CHECKED_IN: 'Đã nhận sân',
  NO_SHOW: 'Vắng mặt', COMPLETED: 'Đã hoàn tất', CANCELLED: 'Đã hủy', EXPIRED: 'Đã hết hạn'
};

app.use(createSessionMiddleware());
app.use(ensureCsrfToken);
app.use(attachCurrentUser);
app.use(verifyCsrfToken);

app.use(routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
