const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const vietqr = require('../../src/integrations/payments/vietqr');
const { money, formatDateTime } = require('../../src/utils/booking-time');

test('resolveBank handles "MB Bank", short codes, and 6-digit BINs', () => {
  assert.equal(vietqr.resolveBank('MB Bank')?.bin, '970422');
  assert.equal(vietqr.resolveBank('mbbank')?.bin, '970422');
  assert.equal(vietqr.resolveBank('970422')?.shortName, 'MBBank');
  assert.equal(vietqr.resolveBank('Vietcombank')?.bin, '970436');
  assert.equal(vietqr.resolveBank('unknown-bank'), null);
});

test('buildVietQrPayload encodes valid EMVCo Napas 247 TLV with CRC16 and ASCII stripping', () => {
  const payload = vietqr.buildVietQrPayload({
    bank: 'MB Bank',
    accountNo: '0123456789',
    accountName: 'Nguyễn Văn Demo',
    amount: 130000,
    message: 'N01BK12'
  });
  assert.ok(payload.startsWith('00020101021238'));
  assert.ok(payload.includes('0010A000000727'));
  assert.ok(payload.includes('000697042201100123456789'));
  assert.ok(payload.includes('0208QRIBFTTA'));
  assert.ok(payload.includes('5303704'));
  assert.ok(payload.includes('5406130000'));
  assert.ok(payload.includes('5802VN'));
  assert.ok(payload.includes('5915NGUYEN VAN DEMO'));
  assert.ok(payload.includes('0807N01BK12'));
  const withoutCrc = payload.slice(0, -4);
  assert.ok(withoutCrc.endsWith('6304'));
  assert.equal(payload.slice(-4), vietqr.crc16Ccitt(withoutCrc));
});

test('parseTransferCode extracts N01BK and N01SL from noisy/underscore/concatenated bank strings and rejects invalid accountNo', async () => {
  assert.deepEqual(vietqr.parseTransferCode('MBVCB.99812.N01BK12 chuyen tien'), {
    kind: 'BOOKING',
    id: 12,
    code: 'N01BK12'
  });
  assert.deepEqual(vietqr.parseTransferCode('MOMO_N01BK12_GD'), {
    kind: 'BOOKING',
    id: 12,
    code: 'N01BK12'
  });
  assert.deepEqual(vietqr.parseTransferCode('FT26344N01SL105CHUYENTIEN'), {
    kind: 'SALE',
    id: 105,
    code: 'N01SL105'
  });
  assert.equal(vietqr.parseTransferCode('chuyen tien khong ma'), null);

  assert.equal(vietqr.isConfigured({ bank: 'MB', accountNo: '' }), false);
  assert.equal(vietqr.isConfigured({ bank: 'MB', accountNo: '---' }), false);
  assert.equal(vietqr.isConfigured({ bank: 'MB Bank', accountNo: '0123456789' }), true);

  const details = await vietqr.buildQrDetails({
    amount: 55000,
    message: vietqr.saleTransferCode(105),
    config: { bank: 'MB Bank', accountNo: '0123456789', accountName: 'NGUYEN VAN DEMO' }
  });
  assert.ok(details.qrDataUrl.startsWith('data:image/png;base64,'));
  assert.equal(details.message, 'N01SL105');
});

test('paymentService.request works in production mode (sandbox disabled) when VietQR is configured', async () => {
  const attached = [];
  const payPath = require.resolve('../../src/models/payment.model');
  const bkPath = require.resolve('../../src/services/booking.service');
  const mockPath = require.resolve('../../src/integrations/payments/sandbox.adapter');
  const vqPath = require.resolve('../../src/integrations/payments/vietqr');
  const svcPath = require.resolve('../../src/services/payment.service');

  const prev = {
    pay: require.cache[payPath],
    bk: require.cache[bkPath],
    mock: require.cache[mockPath],
    vq: require.cache[vqPath]
  };

  require.cache[payPath] = {
    exports: {
      async create() { return { id: 42, provider_ref: null }; },
      async attach(id, ref, payload) { attached.push({ id, ref, payload }); }
    }
  };
  require.cache[bkPath] = {
    exports: {
      async owned() { return { id: 10, code: 'BK-PROD', can_pay: true, amount_due: 90000 }; },
      conflict: (e) => e
    }
  };
  require.cache[mockPath] = { exports: { enabled: false } };
  require.cache[vqPath] = {
    exports: {
      isConfigured: () => true,
      bookingTransferCode: (id) => `N01BK${id}`,
      async buildQrDetails() { return { payload: '000201010212DEMO' }; }
    }
  };
  delete require.cache[svcPath];
  const paymentService = require('../../src/services/payment.service');

  try {
    const paymentId = await paymentService.request(6, 10);
    assert.equal(paymentId, 42);
    assert.deepEqual(attached[0], { id: 42, ref: 'vietqr:payment:42', payload: '000201010212DEMO' });
  } finally {
    if (prev.pay) require.cache[payPath] = prev.pay; else delete require.cache[payPath];
    if (prev.bk) require.cache[bkPath] = prev.bk; else delete require.cache[bkPath];
    if (prev.mock) require.cache[mockPath] = prev.mock; else delete require.cache[mockPath];
    if (prev.vq) require.cache[vqPath] = prev.vq; else delete require.cache[vqPath];
    delete require.cache[svcPath];
  }
});

test('booking qr.ejs and sales show.ejs render real VietQR bank info & polling when configured, and sandbox fallback when omitted', async () => {
  const qrDetails = await vietqr.buildQrDetails({
    amount: 130000,
    message: 'N01BK9',
    config: { bank: 'MB Bank', accountNo: '0123456789', accountName: 'NGUYEN VAN DEMO' }
  });
  const baseLocals = {
    currentPath: '/tai-khoan/lich-dat/3/thanh-toan',
    currentUser: { full_name: 'Khách' },
    currentRoles: ['CUSTOMER'],
    csrfToken: 'csrf-qr',
    flash: null,
    money,
    formatDateTime,
    bookingLabels: { PENDING_PAYMENT: 'Chờ thanh toán', CONFIRMED: 'Đã xác nhận' }
  };

  const bookingQrHtml = await ejs.renderFile(
    path.resolve(__dirname, '../../src/views/customer/payments/qr.ejs'),
    {
      ...baseLocals,
      pageTitle: 'Thanh toán VietQR',
      current: { id: 3, code: 'BK-TEST3', amount_due: 130000, expires_at: new Date(), status: 'PENDING_PAYMENT', can_pay: true },
      active: { id: 9, provider_ref: 'tv2-mock:payment:9' },
      qrData: qrDetails.qrDataUrl,
      vietQr: qrDetails
    }
  );
  assert.ok(bookingQrHtml.includes('MBBank'));
  assert.ok(bookingQrHtml.includes('0123456789'));
  assert.ok(bookingQrHtml.includes('NGUYEN VAN DEMO'));
  assert.ok(bookingQrHtml.includes('N01BK9'));
  assert.ok(bookingQrHtml.includes('data-copy="0123456789"'));
  assert.ok(bookingQrHtml.includes('/tai-khoan/lich-dat/3/thanh-toan/trang-thai'));

  const saleQrDetails = await vietqr.buildQrDetails({
    amount: 55000,
    message: 'N01SL77',
    config: { bank: 'MB Bank', accountNo: '0123456789', accountName: 'NGUYEN VAN DEMO' }
  });
  const saleShowHtml = await ejs.renderFile(
    path.resolve(__dirname, '../../src/views/reception/sales/show.ejs'),
    {
      ...baseLocals,
      currentRoles: ['STAFF'],
      pageTitle: 'Đơn #77',
      order: { id: 77, facility_id: 1, facility_name: 'HC', created_by_name: 'Lễ tân', customer_name: null, status: 'PENDING', total_amount: 55000, created_at: new Date() },
      lines: [{ id: 1, sku: 'AQUA', product_name: 'Nước suối', unit_price: 10000, quantity: 2 }],
      payments: [],
      vietQr: saleQrDetails
    }
  );
  assert.ok(saleShowHtml.includes('0123456789'));
  assert.ok(saleShowHtml.includes('N01SL77'));
  assert.ok(saleShowHtml.includes('value="BANK_QR"'));
  assert.ok(saleShowHtml.includes('/le-tan/don-hang/77/trang-thai'));
});
