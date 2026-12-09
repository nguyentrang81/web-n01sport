const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { money } = require('../../src/utils/booking-time');

test('report model separates court revenue, service revenue and period timeline', async () => {
  const dbPath = require.resolve('../../src/config/database');
  const facPath = require.resolve('../../src/models/facility.model');
  const prevDb = require.cache[dbPath];
  const prevFac = require.cache[facPath];
  require.cache[dbPath] = {
    exports: {
      async execute(sql) {
        if (sql.includes('GROUP BY facility_id, category')) {
          return [[
            { facility_id: 1, category: 'COURT', collected: '130000', refunded: '20000', net: '110000' },
            { facility_id: 1, category: 'SALE', collected: '45000', refunded: '0', net: '45000' }
          ]];
        }
        if (sql.includes('GROUP BY period, category')) {
          return [[
            { period: '2026-12-06', category: 'COURT', collected: '130000', refunded: '20000', net: '110000' },
            { period: '2026-12-06', category: 'SALE', collected: '45000', refunded: '0', net: '45000' }
          ]];
        }
        return [[{ facility_id: 1, amount: '15000' }]];
      }
    }
  };
  require.cache[facPath] = {
    exports: {
      async listAccessibleFacilities() { return [{ id: 1, name: 'Cơ sở Hải Châu' }]; }
    }
  };
  delete require.cache[require.resolve('../../src/models/report.model')];
  const reportModel = require('../../src/models/report.model');
  try {
    const res = await reportModel.revenue({}, { facilityId: 1, from: '2026-12-01', to: '2026-12-06', groupBy: 'day' });
    assert.equal(res.totals.courtNet, 110000);
    assert.equal(res.totals.serviceNet, 45000);
    assert.equal(res.totals.saleNet, 45000);
    assert.equal(res.totals.net, 155000);
    assert.equal(res.totals.pending, 15000);
    assert.equal(res.periodSeries.length, 1);
    assert.equal(res.periodSeries[0].period, '2026-12-06');
    assert.equal(res.periodSeries[0].courtNet, 110000);
    assert.equal(res.periodSeries[0].serviceNet, 45000);

    const saleOnly = await reportModel.revenue({}, { facilityId: 1, from: '2026-12-01', to: '2026-12-06', groupBy: 'day', serviceType: 'SALE' });
    assert.equal(saleOnly.totals.courtNet, 0);
    assert.equal(saleOnly.totals.serviceNet, 45000);
    assert.equal(saleOnly.totals.net, 45000);
    assert.equal(saleOnly.totals.pending, 0);
  } finally {
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    if (prevFac) require.cache[facPath] = prevFac; else delete require.cache[facPath];
    delete require.cache[require.resolve('../../src/models/report.model')];
  }
});

test('revenue view renders separated court/service columns and daily/monthly timeline', async () => {
  const html = await ejs.renderFile(path.resolve(__dirname, '../../src/views/management/reports/revenue.ejs'), {
    pageTitle: 'Doanh thu',
    currentPath: '/quan-ly/doanh-thu',
    currentUser: { full_name: 'Owner' },
    currentRoles: ['OWNER'],
    csrfToken: 'csrf',
    flash: null,
    money,
    facilities: [{ id: 1, name: 'Hải Châu' }],
    facilityId: '',
    from: '2026-12-01',
    to: '2026-12-06',
    groupBy: 'month',
    rows: [{ facilityId: 1, name: 'Hải Châu', courtNet: 110000, serviceNet: 45000, collected: 175000, refunded: 20000, net: 155000, pending: 0 }],
    totals: { courtCollected: 130000, courtRefunded: 20000, courtNet: 110000, saleNet: 45000, serviceNet: 45000, collected: 175000, refunded: 20000, net: 155000, pending: 0 },
    periodSeries: [{ period: '2026-12', courtNet: 110000, serviceNet: 45000, collected: 175000, refunded: 20000, net: 155000 }],
    basis: 'Giờ VN'
  });
  assert.ok(html.includes('Doanh thu sân ròng'));
  assert.ok(html.includes('Doanh thu dịch vụ'));
  assert.ok(html.includes('Biểu đồ doanh thu'));
  assert.ok(html.includes('name="serviceType"'));
  assert.ok(html.includes('2026-12'));
});
