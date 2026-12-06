const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { formatDateTime } = require('../../src/utils/booking-time');

test('notification model deduplicates identical events and scopes markRead by userId', async () => {
  const queries = [];
  let exists = false;
  const dbPath = require.resolve('../../src/config/database');
  const prevDb = require.cache[dbPath];
  require.cache[dbPath] = {
    exports: {
      async execute(sql, params) {
        queries.push({ sql, params });
        if (sql.includes('SELECT id FROM notifications')) return [exists ? [{ id: 99 }] : []];
        if (sql.includes('INSERT INTO notifications')) return [{ insertId: 99 }];
        if (sql.includes('UPDATE notifications')) return [{ affectedRows: params[1] === 5 ? 1 : 0 }];
        return [[]];
      }
    }
  };
  delete require.cache[require.resolve('../../src/models/notification.model')];
  const notificationModel = require('../../src/models/notification.model');
  try {
    const first = await notificationModel.createInApp({
      userId: 5, bookingId: 12, paymentId: 3, kind: 'PAYMENT_SUCCEEDED',
      title: 'Thanh toán OK', body: 'Đã xác nhận'
    });
    assert.equal(first, 99);
    exists = true;
    const second = await notificationModel.createInApp({
      userId: 5, bookingId: 12, paymentId: 3, kind: 'PAYMENT_SUCCEEDED',
      title: 'Thanh toán OK', body: 'Đã xác nhận'
    });
    assert.equal(second, 99);
    assert.equal(queries.filter(q => q.sql.includes('INSERT INTO notifications')).length, 1);

    assert.equal(await notificationModel.markRead(5, 99), true);
    assert.equal(await notificationModel.markRead(6, 99), false);
  } finally {
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    delete require.cache[require.resolve('../../src/models/notification.model')];
  }
});

test('notifications view escapes HTML and renders mark-read form with CSRF', async () => {
  const html = await ejs.renderFile(path.resolve(__dirname, '../../src/views/customer/notifications.ejs'), {
    pageTitle: 'Thông báo',
    currentPath: '/tai-khoan/thong-bao',
    currentUser: { full_name: 'Khách' },
    currentRoles: ['CUSTOMER'],
    csrfToken: 'csrf-notif',
    flash: null,
    formatDateTime,
    unreadOnly: false,
    unreadCount: 1,
    notifications: [{
      id: 7, booking_id: 22, booking_code: 'BK-22', kind: 'BOOKING_HELD',
      title: '<script>xss</script>', body: 'Giữ chỗ 15 phút',
      created_at: new Date(), sent_at: new Date(), read_at: null
    }]
  });
  assert.ok(!html.includes('<script>xss</script>'));
  assert.ok(html.includes('&lt;script&gt;xss&lt;/script&gt;'));
  assert.ok(html.includes('action="/tai-khoan/thong-bao/7/doc"'));
  assert.ok(html.includes('csrf-notif'));
});

test('notifyRefundOutcome creates REFUND_SUCCEEDED notification and header shows unread badge', async () => {
  const inserted = [];
  const dbPath = require.resolve('../../src/config/database');
  const prevDb = require.cache[dbPath];
  require.cache[dbPath] = {
    exports: {
      async execute(sql, params) {
        if (sql.includes('FROM refunds r')) {
          return [[{ amount: 88000, payment_id: 4, booking_id: 22, code: 'BK-22', user_id: 5, facility_id: 1 }]];
        }
        if (sql.includes('SELECT id FROM notifications')) return [[]];
        if (sql.includes('INSERT INTO notifications')) {
          inserted.push(params);
          return [{ insertId: 101 }];
        }
        return [[]];
      }
    }
  };
  delete require.cache[require.resolve('../../src/models/notification.model')];
  const notificationModel = require('../../src/models/notification.model');
  try {
    const notifId = await notificationModel.notifyRefundOutcome(9, true);
    assert.equal(notifId, 101);
    assert.equal(inserted[0][4], 'REFUND_SUCCEEDED');
    assert.equal(await notificationModel.notifyRefundOutcome(9, false), null);
  } finally {
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    delete require.cache[require.resolve('../../src/models/notification.model')];
  }

  const headerHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/partials/header.ejs'), {
    currentPath: '/',
    currentUser: { full_name: 'Khách' },
    currentRoles: ['CUSTOMER'],
    csrfToken: 'csrf-notif',
    unreadNotificationCount: 3
  });
  assert.ok(headerHtml.includes('Thông báo (3)'));
});
