const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { money, formatDateTime } = require('../../src/utils/booking-time');

const locals = {
  pageTitle: 'Thanh toán', currentPath: '/chu-he-thong/hoan-tien',
  currentUser: { full_name: 'Owner' }, currentRoles: ['OWNER'],
  csrfToken: 'test-csrf', flash: null, money, formatDateTime,
  bookingLabels: { CONFIRMED: 'Đã xác nhận', PENDING_PAYMENT: 'Chờ thanh toán' }
};
const ownerView = path.resolve(__dirname, '../../src/views/owner/refunds/index.ejs');

function render(extra = {}) {
  return ejs.renderFile(ownerView, {
    ...locals, cancellations: [], refunds: [], payments: [],
    paymentHistory: [], paymentEvents: [], mockEnabled: true, ...extra
  });
}

test('successful payment remains visible after leaving the processing queue', async () => {
  const html = await render({ paymentHistory: [{
    id: 7, booking_code: 'BK-PAID', amount: 88000, status: 'SUCCEEDED',
    booking_status: 'CONFIRMED', court_name: '<script>alert(1)</script>',
    facility_name: 'Cơ sở', start_at: new Date('2026-12-12T09:30:00Z'),
    end_at: new Date('2026-12-12T10:30:00Z'), created_at: new Date(), received_at: new Date()
  }] });
  assert.ok(html.includes('BK-PAID'));
  assert.ok(html.includes('Đã thu thành công'));
  assert.ok(html.includes('Đã xác nhận'));
  assert.ok(html.includes(money(88000)));
  assert.ok(html.includes('href="/quan-ly/lich-dat"'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(!html.includes('/chu-he-thong/mo-phong/thanh-toan/7'));
});

test('history keeps both failed and successful callbacks for the same payment', async () => {
  const html = await render({ paymentEvents: [
    { payment_id: 7, booking_code: 'BK-RETRY', outcome: 'SUCCEEDED', reported_amount: 88000, received_at: new Date() },
    { payment_id: 7, booking_code: 'BK-RETRY', outcome: 'FAILED', reported_amount: 88000, received_at: new Date() }
  ] });
  assert.ok(html.includes('Thu thành công'));
  assert.ok(html.includes('Thu thất bại'));
  assert.equal((html.match(/BK-RETRY/g) || []).length, 2);
});

test('pending and failed attempts retain sandbox actions; late capture requires reconciliation', async () => {
  const html = await render({ payments: [
    { id: 1, booking_code: 'PENDING', amount: 90000, status: 'PENDING' },
    { id: 2, booking_code: 'FAILED', amount: 90000, status: 'FAILED' },
    { id: 3, booking_code: 'LATE', amount: 90000, status: 'LATE_SUCCESS', has_refund: 0 }
  ] });
  assert.ok(html.includes('/chu-he-thong/mo-phong/thanh-toan/1'));
  assert.ok(html.includes('/chu-he-thong/mo-phong/thanh-toan/2'));
  assert.ok(!html.includes('/chu-he-thong/mo-phong/thanh-toan/3'));
  assert.ok(html.includes('/chu-he-thong/doi-soat/3/hoan-tien'));
});

test('empty history renders and confirmed bookings remain visible with their amount', async () => {
  assert.ok((await render()).includes('Chưa có giao dịch thanh toán.'));
  const html = await ejs.renderFile(path.resolve(__dirname, '../../src/views/management/bookings/index.ejs'), {
    ...locals, day: '', bookings: [{ code: 'BK-CONFIRMED', court_name: 'Sân 1',
      facility_name: 'Cơ sở', customer_name: 'Khách', start_at: new Date(),
      amount_due: 88000, status: 'CONFIRMED', cancellation_status: null }]
  });
  assert.ok(html.includes('BK-CONFIRMED'));
  assert.ok(html.includes('Đã xác nhận'));
  assert.ok(html.includes(money(88000)));
  assert.ok(html.includes('href="/quan-ly/su-co"'));
});
