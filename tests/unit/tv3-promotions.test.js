const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { money, formatDateTime } = require('../../src/utils/booking-time');

test('promotion model lets facility manager propose PENDING only and rejects global scope', async () => {
  const inserted = [];
  let perm = { is_owner: 0, is_manager: 1 };
  const conn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, params) {
      if (sql.includes('has_effective_role')) return [[perm]];
      if (sql.includes('FROM promotions WHERE')) return [[]];
      if (sql.startsWith('INSERT INTO promotions')) return [{ insertId: 50 }];
      if (sql.startsWith('INSERT INTO promotion_versions')) {
        inserted.push(params);
        return [{ insertId: 60 }];
      }
      return [{ affectedRows: 1 }];
    }
  };
  const dbPath = require.resolve('../../src/config/database');
  const prevDb = require.cache[dbPath];
  require.cache[dbPath] = { exports: { async getConnection() { return conn; } } };
  delete require.cache[require.resolve('../../src/models/promotion.model')];
  const promotionModel = require('../../src/models/promotion.model');
  try {
    await assert.rejects(() => promotionModel.propose({
      actorId: 2, facilityId: null, code: 'GLOBAL10', name: 'Toàn hệ thống',
      discountType: 'PERCENT', discountValue: 10, minSubtotal: 0, usageLimit: null,
      startsAt: new Date('2026-12-06T00:00:00Z'), endsAt: new Date('2026-12-30T00:00:00Z')
    }), { status: 403 });

    const created = await promotionModel.propose({
      actorId: 2, facilityId: 1, code: 'HAICHAU10', name: 'Ưu đãi Hải Châu',
      discountType: 'PERCENT', discountValue: 10, minSubtotal: 50000, usageLimit: 100,
      startsAt: new Date('2026-12-06T00:00:00Z'), endsAt: new Date('2026-12-30T00:00:00Z')
    });
    assert.equal(created.approval, 'PENDING');
    assert.equal(inserted[0][10], 'PENDING');
    assert.equal(inserted[0][2], null);
  } finally {
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    delete require.cache[require.resolve('../../src/models/promotion.model')];
  }
});

test('management promotion views render cleanly and escape user text', async () => {
  const base = {
    pageTitle: 'KM', currentPath: '/quan-ly/khuyen-mai', currentUser: { full_name: 'Mgr' },
    currentRoles: ['FACILITY_MANAGER'], csrfToken: 'csrf', flash: null, money, formatDateTime,
    isOwner: false, facilities: [{ id: 1, name: 'Cơ sở 1' }]
  };
  const listHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/management/promotions/index.ejs'), {
    ...base,
    versions: [{
      id: 1, code: 'HC15', name: '<script>bad</script>', facility_name: 'Cơ sở 1',
      discount_type: 'PERCENT', discount_value: 15, min_subtotal: 0, usage_limit: 50,
      starts_at: new Date(), ends_at: new Date(), approval: 'PENDING', is_enabled: 0
    }]
  });
  assert.ok(!listHtml.includes('<script>bad</script>'));
  assert.ok(listHtml.includes('Chờ duyệt'));

  const formHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/management/promotions/form.ejs'), {
    ...base,
    errors: {},
    formData: { facility_id: 1, code: '', name: '', discount_type: 'PERCENT', discount_value: '10', min_subtotal: '0', usage_limit: '', starts_at: '', ends_at: '', decision_note: '' }
  });
  assert.ok(formHtml.includes('action="/quan-ly/khuyen-mai"'));
});
