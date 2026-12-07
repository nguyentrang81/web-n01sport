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

test('reception controller searches by customer query and loyalty event emits once without crediting points', async () => {
  let receivedOpts = null;
  const receptionModelPath = require.resolve('../../src/models/reception.model');
  const prevRec = require.cache[receptionModelPath];
  require.cache[receptionModelPath] = {
    exports: {
      async list(userId, opts) {
        receivedOpts = opts;
        return { rows: [], facilities: [{ id: 1, name: 'HC' }] };
      }
    }
  };
  delete require.cache[require.resolve('../../src/controllers/reception.controller')];
  const controller = require('../../src/controllers/reception.controller');
  try {
    await controller.list(
      { user: { id: 4 }, query: { khach: 'Đặng Quang', format: 'json' } },
      { json() {} }
    );
    assert.equal(receivedOpts.customer, 'Đặng Quang');
    assert.equal(receivedOpts.day, '');
  } finally {
    if (prevRec) require.cache[receptionModelPath] = prevRec; else delete require.cache[receptionModelPath];
    delete require.cache[require.resolve('../../src/controllers/reception.controller')];
  }

  let auditCount = 0;
  let alreadyExists = false;
  const dbPath = require.resolve('../../src/config/database');
  const loyaltyPath = require.resolve('../../src/events/loyalty.events');
  const prevDb = require.cache[dbPath];
  require.cache[dbPath] = {
    exports: {
      async execute(sql) {
        if (sql.includes('FROM bookings b')) {
          return [[{ id: 88, code: 'BK-88', customer_id: 6, amount_due: 130000, status: 'COMPLETED', facility_id: 1 }]];
        }
        if (sql.includes("action = 'LOYALTY_EARN_EVENT'")) {
          return [alreadyExists ? [{ id: 500 }] : []];
        }
        if (sql.includes('INSERT INTO audit_logs')) {
          auditCount++;
          alreadyExists = true;
          return [{ insertId: 500 }];
        }
        if (sql.includes('loyalty_accounts')) {
          throw new Error('MVP must not mutate loyalty_accounts');
        }
        return [[]];
      }
    }
  };
  delete require.cache[loyaltyPath];
  const { loyaltyBus, emitBookingCompletedForLoyalty } = require('../../src/events/loyalty.events');
  const events = [];
  const listener = (ev) => events.push(ev);
  loyaltyBus.on('booking.completed', listener);
  try {
    const first = await emitBookingCompletedForLoyalty({ bookingId: 88, actorId: 4 });
    assert.equal(first.emitted, true);
    assert.equal(first.deduplicated, false);
    assert.equal(first.payload.loyaltyPointsCredited, 0);
    assert.equal(first.payload.estimatedPoints, 13);

    const second = await emitBookingCompletedForLoyalty({ bookingId: 88, actorId: 4 });
    assert.equal(second.deduplicated, true);
    assert.equal(auditCount, 1);
    assert.equal(events.length, 2);
  } finally {
    loyaltyBus.off('booking.completed', listener);
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    delete require.cache[loyaltyPath];
  }
});
