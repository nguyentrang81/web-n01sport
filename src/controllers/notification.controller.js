const notificationModel = require('../models/notification.model');
const { id, httpError } = require('../utils/booking-time');

async function index(req, res) {
  const unreadOnly = req.query.chua_doc === '1';
  const [notifications, unreadCount] = await Promise.all([
    notificationModel.listByUser(req.user.id, { unreadOnly }),
    notificationModel.countUnread(req.user.id)
  ]);

  return res.render('customer/notifications', {
    pageTitle: 'Thông báo của tôi - N01SPORT',
    notifications,
    unreadCount,
    unreadOnly
  });
}

async function markRead(req, res) {
  const notificationId = id(req.params.id);
  const ok = await notificationModel.markRead(req.user.id, notificationId);
  if (!ok) throw httpError(404, 'Không tìm thấy thông báo thuộc tài khoản của bạn.');
  req.setFlash('success', 'Đã đánh dấu đã đọc.');
  return res.redirect(303, '/tai-khoan/thong-bao');
}

async function markAllRead(req, res) {
  await notificationModel.markAllRead(req.user.id);
  req.setFlash('success', 'Đã đánh dấu tất cả thông báo là đã đọc.');
  return res.redirect(303, '/tai-khoan/thong-bao');
}

module.exports = { index, markRead, markAllRead };
