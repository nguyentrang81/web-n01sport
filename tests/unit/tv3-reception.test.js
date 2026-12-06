const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { money, formatDateTime } = require('../../src/utils/booking-time');

const view = path.resolve(__dirname, '../../src/views/reception/bookings/index.ejs');
const baseLocals = {
  pageTitle: 'Lễ tân',
  currentPath: '/le-tan/lich-dat',
  currentUser: { full_name: 'Staff' },
  currentRoles: ['STAFF'],
  csrfToken: 'csrf-123',
  flash: null,
  facilities: [{ id: 1, name: 'Cơ sở Hải Châu' }],
  code: '',
  day: '2026-12-06',
  money,
  formatDateTime,
  bookingLabels: { CONFIRMED: 'Đã xác nhận', CHECKED_IN: 'Đã nhận sân', NO_SHOW: 'Vắng mặt', COMPLETED: 'Đã hoàn tất' }
};

test('reception controller dispatches vang action to NO_SHOW', async () => {
  const calls = [];
  const receptionModelPath = require.resolve('../../src/models/reception.model');
  const prev = require.cache[receptionModelPath];
  require.cache[receptionModelPath] = {
    exports: {
      async change(userId, bookingId, action, reason) {
        calls.push({ userId, bookingId, action, reason });
      }
    }
  };
  delete require.cache[require.resolve('../../src/controllers/reception.controller')];
  const controller = require('../../src/controllers/reception.controller');
  try {
    let redirectedTo = null;
    let flashArgs = null;
    await controller.action(
      {
        user: { id: 4 },
        params: { id: '15', action: 'vang' },
        body: { reason: 'Quá 15 phút khách chưa tới' },
        setFlash(t, m) { flashArgs = [t, m]; }
      },
      { redirect(code, url) { redirectedTo = [code, url]; } }
    );
    assert.deepEqual(calls, [{ userId: 4, bookingId: 15, action: 'NO_SHOW', reason: 'Quá 15 phút khách chưa tới' }]);
    assert.deepEqual(redirectedTo, [303, '/le-tan/lich-dat/15']);
    assert.equal(flashArgs[0], 'success');
  } finally {
    if (prev) require.cache[receptionModelPath] = prev;
    else delete require.cache[receptionModelPath];
    delete require.cache[require.resolve('../../src/controllers/reception.controller')];
  }
});

test('reception view renders check-in before 15m grace window and no-show after 15m past start', async () => {
  const now = Date.now();
  const upcomingHtml = await ejs.renderFile(view, {
    ...baseLocals,
    rows: [{
      id: 10, code: 'BK-OK', status: 'CONFIRMED', customer_name: 'Khách A',
      court_name: 'Sân 1', facility_name: 'HC', amount_due: 90000,
      start_at: new Date(now + 5 * 60 * 1000), end_at: new Date(now + 65 * 60 * 1000)
    }]
  });
  assert.ok(upcomingHtml.includes('action="/le-tan/lich-dat/10/check-in"'));
  assert.ok(!upcomingHtml.includes('/le-tan/lich-dat/10/vang'));

  const lateHtml = await ejs.renderFile(view, {
    ...baseLocals,
    rows: [{
      id: 11, code: 'BK-LATE', status: 'CONFIRMED', customer_name: 'Khách B',
      court_name: 'Sân 1', facility_name: 'HC', amount_due: 90000,
      start_at: new Date(now - 20 * 60 * 1000), end_at: new Date(now + 40 * 60 * 1000)
    }]
  });
  assert.ok(lateHtml.includes('action="/le-tan/lich-dat/11/vang"'));
  assert.ok(lateHtml.includes('Ghi nhận khách vắng'));
});

test('reception controller extracts booking code from JSON QR payload', async () => {
  let receivedCode = null;
  const receptionModelPath = require.resolve('../../src/models/reception.model');
  const prev = require.cache[receptionModelPath];
  require.cache[receptionModelPath] = {
    exports: {
      async list(userId, opts) {
        receivedCode = opts.code;
        return { rows: [], facilities: [{ id: 1, name: 'HC' }] };
      }
    }
  };
  delete require.cache[require.resolve('../../src/controllers/reception.controller')];
  const controller = require('../../src/controllers/reception.controller');
  try {
    let payload = null;
    await controller.list(
      { user: { id: 4 }, query: { q: '{"provider":"N01SPORT sandbox","booking":"BK-QR999"}', format: 'json' } },
      { json(data) { payload = data; } }
    );
    assert.equal(receivedCode, 'BK-QR999');
    assert.deepEqual(payload, { bookings: [] });
  } finally {
    if (prev) require.cache[receptionModelPath] = prev;
    else delete require.cache[receptionModelPath];
    delete require.cache[require.resolve('../../src/controllers/reception.controller')];
  }
});
