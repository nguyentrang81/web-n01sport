const assert = require('node:assert/strict');
const { test } = require('node:test');

test('sepayService rejects invalid API key, ignores outgoing transfers, settles N01BK & N01SL, and flags sale amount mismatch', async () => {
  const settledBookings = [];
  const notifiedPayments = [];
  const settledSales = [];

  const payPath = require.resolve('../../src/models/payment.model');
  const salePath = require.resolve('../../src/models/sale.model');
  const notifPath = require.resolve('../../src/models/notification.model');
  const prevPay = require.cache[payPath];
  const prevSale = require.cache[salePath];
  const prevNotif = require.cache[notifPath];

  require.cache[payPath] = {
    exports: {
      async find(id) {
        return id === 7 ? { id: 7, status: 'PENDING', amount: 130000, provider_ref: 'tv2-mock:payment:7' } : null;
      },
      async settle(ev) {
        settledBookings.push(ev);
        return { outcome: 'SUCCEEDED' };
      }
    }
  };
  require.cache[salePath] = {
    exports: {
      async settleOrderByWebhook(args) {
        settledSales.push(args);
        if (args.amount !== 55000) return { outcome: 'MISMATCH' };
        return { outcome: 'SUCCEEDED' };
      }
    }
  };
  require.cache[notifPath] = {
    exports: {
      async notifyPaymentOutcome(id, outcome) {
        notifiedPayments.push({ id, outcome });
      }
    }
  };

  const sepayPath = require.resolve('../../src/services/sepay.service');
  delete require.cache[sepayPath];
  const sepayService = require('../../src/services/sepay.service');

  try {
    const cfg = { webhookKey: 'secret-sepay-key-123' };

    // 1. Chặn khóa API sai hoặc thiếu
    await assert.rejects(
      () => sepayService.processWebhook({ transferType: 'in' }, 'Apikey wrong-key', cfg),
      { status: 401 }
    );
    await assert.rejects(
      () => sepayService.processWebhook({ transferType: 'in' }, 'Apikey anything', { webhookKey: '' }),
      { status: 503 }
    );

    // 2. Bỏ qua giao dịch tiền ra (transferType !== 'in')
    const outRes = await sepayService.processWebhook(
      { id: 900, transferType: 'out', transferAmount: 50000, content: 'N01BK7' },
      'Apikey secret-sepay-key-123',
      cfg
    );
    assert.equal(outRes.outcome, 'IGNORED_DIRECTION');
    assert.equal(settledBookings.length, 0);

    // 3. Tự động xác nhận thanh toán đặt sân N01BK7
    const bkRes = await sepayService.processWebhook(
      { id: 901, transferType: 'in', transferAmount: 130000, content: 'MBVCB.889.N01BK7 chuyen tien' },
      'Apikey secret-sepay-key-123',
      cfg
    );
    assert.equal(bkRes.success, true);
    assert.equal(bkRes.outcome, 'SUCCEEDED');
    assert.deepEqual(settledBookings[0], {
      id: 7,
      reference: 'tv2-mock:payment:7',
      key: 'sepay:tx:901',
      amount: 130000,
      success: true
    });
    assert.deepEqual(notifiedPayments[0], { id: 7, outcome: 'SUCCEEDED' });

    // 4. Tự động xác nhận đơn F&B N01SL15 khi đúng số tiền
    const slRes = await sepayService.processWebhook(
      { id: 902, transferType: 'in', transferAmount: 55000, content: 'MOMO N01SL15 GD' },
      'Apikey secret-sepay-key-123',
      cfg
    );
    assert.equal(slRes.outcome, 'SUCCEEDED');
    assert.deepEqual(settledSales[0], {
      orderId: 15,
      paymentKey: 'sepay:sale:902',
      amount: 55000
    });

    // 5. Lệch số tiền trên đơn F&B trả về MISMATCH (không crash 500)
    const mismatchRes = await sepayService.processWebhook(
      { id: 903, transferType: 'in', transferAmount: 20000, content: 'MOMO N01SL15 GD' },
      'Apikey secret-sepay-key-123',
      cfg
    );
    assert.equal(mismatchRes.outcome, 'MISMATCH');
  } finally {
    if (prevPay) require.cache[payPath] = prevPay; else delete require.cache[payPath];
    if (prevSale) require.cache[salePath] = prevSale; else delete require.cache[salePath];
    if (prevNotif) require.cache[notifPath] = prevNotif; else delete require.cache[notifPath];
    delete require.cache[sepayPath];
  }
});
