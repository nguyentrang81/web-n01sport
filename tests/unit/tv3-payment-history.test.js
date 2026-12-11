const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const pool = require('../../src/config/database');
const paymentModel = require('../../src/models/payment.model');

test('paymentModel.listCustomerHistory scopes by userId, merges payments & refunds newest first, and totals succeeded amounts', async () => {
  const originalExecute = pool.execute;
  const calls = [];
  pool.execute = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM payments p')) {
      return [[
        {
          id: 101,
          booking_id: 10,
          status: 'SUCCEEDED',
          amount: 180000,
          provider_ref: 'SEPAY:9001',
          created_at: '2026-12-10T10:00:00Z',
          received_at: '2026-12-10T10:02:00Z',
          booking_code: 'BK-20261210-001',
          booking_status: 'CONFIRMED',
          start_at: '2026-12-11T17:00:00Z',
          court_name: 'Sân 1',
          facility_name: 'Cụm sân Thể thao N01 Hải Châu'
        },
        {
          id: 102,
          booking_id: 11,
          status: 'PENDING',
          amount: 130000,
          provider_ref: 'vietqr:pending',
          created_at: '2026-12-11T08:00:00Z',
          received_at: null,
          booking_code: 'BK-20261211-002',
          booking_status: 'PENDING_PAYMENT',
          start_at: '2026-12-12T18:00:00Z',
          court_name: 'Sân 2',
          facility_name: 'Cụm sân Thể thao N01 Hải Châu'
        }
      ]];
    }
    return [[
      {
        id: 21,
        booking_id: 10,
        amount: 90000,
        request_status: 'APPROVED',
        refund_status: 'SUCCEEDED',
        settled_at: '2026-12-11T09:30:00Z',
        requested_at: '2026-12-11T09:00:00Z',
        booking_code: 'BK-20261210-001',
        court_name: 'Sân 1',
        facility_name: 'Cụm sân Thể thao N01 Hải Châu'
      }
    ]];
  };

  try {
    const { transactions, summary } = await paymentModel.listCustomerHistory(42);
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0].params, [42]);
    assert.deepEqual(calls[1].params, [42]);
    assert.match(calls[0].sql, /JOIN customers cu ON cu\.id = b\.customer_id[\s\S]*WHERE cu\.user_id = \?/);
    assert.match(calls[1].sql, /JOIN customers cu ON cu\.id = b\.customer_id[\s\S]*WHERE cu\.user_id = \?/);
    assert.equal(transactions.length, 3);
    assert.equal(transactions[0].kind, 'REFUND');
    assert.equal(transactions[0].txCode, 'RF21');
    assert.equal(transactions[1].txCode, 'N01BK102');
    assert.equal(transactions[2].txCode, 'N01BK101');
    assert.equal(summary.totalPaid, 180000);
    assert.equal(summary.totalRefunded, 90000);
    assert.equal(summary.totalCount, 3);
  } finally {
    pool.execute = originalExecute;
  }
});

test('customer/payments/history.ejs renders summary cards, badges, and escapes untrusted HTML', async () => {
  const viewPath = path.join(__dirname, '../../src/views/customer/payments/history.ejs');
  const html = await ejs.renderFile(viewPath, {
    pageTitle: 'Lịch sử giao dịch',
    currentUser: { id: 42, full_name: 'Trần Quốc Trường' },
    currentRoles: ['CUSTOMER'],
    currentPath: '/tai-khoan/giao-dich',
    csrfToken: 'tok',
    flash: {},
    unreadNotificationCount: 0,
    money: (v) => `${Number(v || 0).toLocaleString('vi-VN')} đ`,
    formatDateTime: (v) => String(v),
    summary: { totalPaid: 180000, totalRefunded: 90000, paymentCount: 1, refundCount: 1, totalCount: 2 },
    transactions: [
      {
        kind: 'PAYMENT',
        id: 101,
        txCode: 'N01BK101',
        bookingId: 10,
        bookingCode: 'BK-001',
        courtName: '<script>alert(1)</script>Sân 1',
        facilityName: 'N01 Hải Châu',
        amount: 180000,
        status: 'SUCCEEDED',
        occurredAt: '2026-12-11 19:00'
      },
      {
        kind: 'REFUND',
        id: 21,
        txCode: 'RF21',
        bookingId: 10,
        bookingCode: 'BK-001',
        courtName: 'Sân 1',
        facilityName: 'N01 Hải Châu',
        amount: 90000,
        status: 'SUCCEEDED',
        occurredAt: '2026-12-11 19:30'
      }
    ]
  });

  assert.match(html, /Lịch sử giao dịch/);
  assert.match(html, /N01BK101/);
  assert.match(html, /RF21/);
  assert.match(html, /Biên nhận/);
  assert.ok(!html.includes('<script>alert(1)</script>'));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;Sân 1'));
});
