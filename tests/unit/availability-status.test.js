const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { localInstant, money } = require('../../src/utils/booking-time');

const day = '2099-12-10';
let blocks = [];
let bookings = [];
const pool = {
  async execute(sql) {
    if (sql.includes('FROM courts c')) return [[{ id: 1, name: 'Sân 1', facility_id: 2 }]];
    if (sql.includes('FROM court_hours')) return [[{ opens_at: '06:30:00', closes_at: '22:00:00' }]];
    if (sql.includes('FROM court_prices')) return [[{ starts_time: '06:30:00', ends_time: '22:00:00', hourly_rate: 90000 }]];
    if (sql.includes('FROM bookings')) return [bookings];
    if (sql.includes('FROM court_blocks')) {
      assert.ok(sql.includes('incident_id IS NOT NULL'));
      assert.ok(sql.includes("'SUSPENSION' AS block_kind"));
      assert.ok(sql.includes('COALESCE(released_at,ends_at)'));
      return [blocks];
    }
    throw new Error('Unexpected availability query');
  }
};
require.cache[require.resolve('../../src/config/database')] = { exports: pool };
const availability = require('../../src/services/availability.service');
const interval = (start, end, kind) => ({ starts_at: localInstant(day, start), ends_at: localInstant(day, end), block_kind: kind });
const slotAt = (schedule, time) => schedule.slots.find(slot => slot.startHm === time);

test('all-day incident preserves normal closed hours and labels open hours as incident', async () => {
  blocks = [interval('00:00', '23:59', 'INCIDENT')]; bookings = [];
  const schedule = await availability.daily(1, day);
  assert.equal(slotAt(schedule, '04:00').state, 'CLOSED');
  assert.equal(slotAt(schedule, '06:00').stateLabel, 'Ngoài giờ mở cửa');
  assert.equal(slotAt(schedule, '06:30').state, 'BLOCKED');
  assert.equal(slotAt(schedule, '06:30').blockKind, 'INCIDENT');
  assert.equal(slotAt(schedule, '06:30').stateLabel, 'Bảo trì');
  assert.ok(schedule.slots.every(slot => slot.state !== 'AVAILABLE'));
  await assert.rejects(availability.quote(1, { day, start: '06:30', end: '07:00' }), { status: 409 });
});

test('maintenance, incident and facility suspension have distinct labels while retaining BLOCKED state', async () => {
  blocks = [interval('07:00', '08:00', 'MAINTENANCE'), interval('08:00', '09:00', 'INCIDENT'), interval('09:00', '10:00', 'SUSPENSION')];
  bookings = [];
  const schedule = await availability.daily(1, day);
  assert.equal(slotAt(schedule, '07:00').stateLabel, 'Bảo trì / Chặn theo lịch');
  assert.equal(slotAt(schedule, '08:00').stateLabel, 'Bảo trì');
  assert.equal(slotAt(schedule, '09:00').stateLabel, 'Cơ sở tạm ngừng');
  for (const time of ['07:00','08:00','09:00']) assert.equal(slotAt(schedule, time).state, 'BLOCKED');
});

test('overlapping reasons prioritize incident consistently, with block taking precedence over booking', async () => {
  blocks = [interval('08:00', '09:00', 'MAINTENANCE'), interval('08:00', '09:00', 'SUSPENSION'), interval('08:00', '09:00', 'INCIDENT')];
  bookings = [interval('08:00', '09:00')];
  assert.equal(slotAt(await availability.daily(1, day), '08:00').stateLabel, 'Bảo trì');
  blocks.reverse();
  assert.equal(slotAt(await availability.daily(1, day), '08:00').stateLabel, 'Bảo trì');
});

test('released incident ends at release boundary and preserves availability/price after reopening', async () => {
  blocks = [interval('06:30', '07:00', 'INCIDENT')]; bookings = [];
  const schedule = await availability.daily(1, day);
  assert.equal(slotAt(schedule, '06:30').state, 'BLOCKED');
  assert.equal(slotAt(schedule, '07:00').state, 'AVAILABLE');
  assert.equal(slotAt(schedule, '07:00').blockKind, null);
  assert.equal(slotAt(schedule, '07:00').amount, 45000);
  assert.equal((await availability.quote(1, { day, start: '07:00', end: '07:30' })).amount, 45000);
});

test('public view uses preferred maintenance label for incidents alongside outside-hours label', async () => {
  blocks = [interval('06:30', '22:00', 'INCIDENT')]; bookings = [];
  const dailySchedule = await availability.daily(1, day);
  const html = await ejs.renderFile(path.resolve(__dirname, '../../src/views/public/courts/show.ejs'), {
    pageTitle: 'Sân 1', currentUser: null, currentRoles: [], currentPath: '/san/1', flash: null,
    csrfToken: 'test-token', court: { ...dailySchedule.court, code: 'SAN1' },
    canManageThisCourt: false, isOwner: false, selectedDate: day, dailySchedule,
    images: [], siblingCourts: [], weekdayLabels: {}, money
  });
  assert.ok(html.includes('Ngoài giờ mở cửa'));
  assert.ok(html.includes('<span>Bảo trì</span>'));
  assert.ok(!html.includes('Đang mở cửa đón khách'));
});
