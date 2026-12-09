const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { money, formatDateTime } = require('../../src/utils/booking-time');

test('saleModel creates PENDING order without deducting stock, blocks out-of-scope or low stock, and settles via SP', async () => {
  const executedSql = [];
  const conn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, params) {
      executedSql.push({ sql, params });
      if (sql.includes('FROM facility_inventory fi')) {
        return [[
          { id: 10, facility_id: 1, on_hand: 3, unit_price: 15000, product_name: 'Nước Aquafina' }
        ]];
      }
      if (sql.startsWith('INSERT INTO sales_orders')) return [{ insertId: 77 }];
      if (sql.startsWith('INSERT INTO sales_order_lines')) return [{ insertId: 1 }];
      if (sql.startsWith('INSERT INTO audit_logs')) return [{ insertId: 2 }];
      return [[]];
    }
  };

  let spCall = null;
  let orderStatus = 'PENDING';
  const poolMock = {
    async getConnection() {
      return conn;
    },
    async execute(sql, params) {
      if (sql.includes('FROM sales_orders o')) {
        return [[{
          id: 77,
          facility_id: 1,
          customer_id: null,
          status: orderStatus,
          total_amount: 30000,
          created_at: new Date('2026-12-06T08:00:00Z'),
          facility_name: 'N01 Hải Châu',
          created_by_name: 'Lễ tân',
          customer_name: null
        }]];
      }
      if (sql.includes('FROM sales_order_lines l')) return [[]];
      if (sql.includes('FROM sales_payments sp')) return [[]];
      if (sql.includes('CALL settle_sale_payment')) {
        spCall = params;
        orderStatus = 'PAID';
        return [[[]]];
      }
      return [[]];
    }
  };

  const receptionMock = {
    async facilities(userId) {
      return userId === 5 ? [{ id: 1, name: 'N01 Hải Châu' }] : [];
    }
  };

  const dbPath = require.resolve('../../src/config/database');
  const receptionPath = require.resolve('../../src/models/reception.model');
  const saleModelPath = require.resolve('../../src/models/sale.model');
  const prevDb = require.cache[dbPath];
  const prevReception = require.cache[receptionPath];

  require.cache[dbPath] = { exports: poolMock };
  require.cache[receptionPath] = { exports: receptionMock };
  delete require.cache[saleModelPath];
  const saleModel = require('../../src/models/sale.model');

  try {
    // 1. Chặn cơ sở ngoài phạm vi được phân công
    await assert.rejects(
      () => saleModel.createOrder({ actorId: 5, facilityId: 2, items: [{ inventoryId: 10, quantity: 1 }] }),
      { status: 403 }
    );

    // 2. Chặn số lượng không hợp lệ
    await assert.rejects(
      () => saleModel.createOrder({ actorId: 5, facilityId: 1, items: [{ inventoryId: 10, quantity: 0 }] }),
      { status: 422 }
    );

    // 3. Chặn khi vượt tồn kho
    await assert.rejects(
      () => saleModel.createOrder({ actorId: 5, facilityId: 1, items: [{ inventoryId: 10, quantity: 5 }] }),
      { status: 409 }
    );

    // 4. Tạo đơn hợp lệ -> trạng thái PENDING, KHÔNG tự trừ facility_inventory.on_hand
    executedSql.length = 0;
    const orderId = await saleModel.createOrder({
      actorId: 5,
      facilityId: 1,
      items: [{ inventoryId: 10, quantity: 2 }]
    });
    assert.equal(orderId, 77);
    assert.equal(executedSql.some((e) => e.sql.includes('UPDATE facility_inventory')), false);
    const orderInsert = executedSql.find((e) => e.sql.startsWith('INSERT INTO sales_orders'));
    assert.equal(orderInsert.params[3], 30000);

    // 5. Thu tiền mặt phải gọi stored procedure settle_sale_payment đúng thứ tự tham số
    await saleModel.settleCashPayment(5, 77, 'CASH');
    assert.deepEqual(spCall, [77, 5, 'tv3:sale:77', 'CASH', 30000]);

    // 6. Không thu lại đơn đã PAID
    await assert.rejects(() => saleModel.settleCashPayment(5, 77, 'CASH'), { status: 409 });
  } finally {
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    if (prevReception) require.cache[receptionPath] = prevReception; else delete require.cache[receptionPath];
    delete require.cache[saleModelPath];
  }
});

test('reception sales views render cleanly and escape user text', async () => {
  const base = {
    currentPath: '/le-tan/san-pham',
    currentUser: { full_name: 'Lễ tân Hải Châu' },
    currentRoles: ['STAFF'],
    csrfToken: 'csrf-sales',
    flash: null,
    money,
    formatDateTime
  };

  const productsHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/reception/sales/products.ejs'), {
    ...base,
    pageTitle: 'Bán hàng tại quầy',
    facilities: [{ id: 1, name: 'N01 Hải Châu' }],
    products: [{ inventory_id: 10, facility_id: 1, sku: 'AQUA', product_name: '<script>xss()</script>', facility_name: 'N01 Hải Châu', unit_price: 10000, on_hand: 20 }],
    orders: [{ id: 77, facility_name: 'N01 Hải Châu', customer_name: '<b>Khách</b>', total_amount: 20000, status: 'PENDING', created_at: new Date() }],
    filters: { q: '', facilityId: '' }
  });
  assert.ok(!productsHtml.includes('<script>xss()</script>'));
  assert.ok(!productsHtml.includes('<b>Khách</b>'));
  assert.ok(productsHtml.includes('Chờ thu tiền'));

  const formHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/reception/sales/form.ejs'), {
    ...base,
    pageTitle: 'Lập đơn',
    facilities: [{ id: 1, name: 'N01 Hải Châu' }],
    activeFacilityId: 1,
    products: [{ inventory_id: 10, sku: 'AQUA', product_name: 'Nước lọc', unit_price: 10000, on_hand: 20 }],
    customers: [{ id: 1, full_name: 'Trần Bảo', phone: '0901234567' }],
    errors: {}
  });
  assert.ok(formHtml.includes('action="/le-tan/don-hang"'));
  assert.ok(formHtml.includes('name="qty[inv_10]"'));

  const showHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/reception/sales/show.ejs'), {
    ...base,
    pageTitle: 'Đơn #77',
    order: { id: 77, facility_id: 1, facility_name: 'N01 Hải Châu', created_by_name: 'Lễ tân', customer_name: null, status: 'PENDING', total_amount: 20000, created_at: new Date() },
    lines: [{ id: 1, sku: 'AQUA', product_name: 'Nước lọc', unit_price: 10000, quantity: 2 }],
    payments: []
  });
  assert.ok(showHtml.includes('action="/le-tan/don-hang/77/thu-tien"'));
  assert.ok(showHtml.includes('Xác nhận thu tiền mặt'));
  assert.ok(productsHtml.includes('name="productType"'));
});

test('saleModel filters products by productType (DRINK vs ACCESSORY)', async () => {
  const dbPath = require.resolve('../../src/config/database');
  const receptionPath = require.resolve('../../src/models/reception.model');
  const saleModelPath = require.resolve('../../src/models/sale.model');
  const prevDb = require.cache[dbPath];
  const prevReception = require.cache[receptionPath];

  require.cache[dbPath] = {
    exports: {
      async execute(sql) {
        if (sql.includes('FROM facility_inventory fi')) {
          return [[
            { inventory_id: 1, facility_id: 1, sku: 'AQUA_500', product_name: 'Nước suối Aquafina', unit_price: 10000, on_hand: 20, facility_name: 'HC' },
            { inventory_id: 2, facility_id: 1, sku: 'SHUTTLE_YN', product_name: 'Ống cầu lông Yonex', unit_price: 320000, on_hand: 10, facility_name: 'HC' }
          ]];
        }
        return [[]];
      }
    }
  };
  require.cache[receptionPath] = { exports: { async facilities() { return [{ id: 1, name: 'HC' }]; } } };
  delete require.cache[saleModelPath];
  const saleModel = require('../../src/models/sale.model');

  try {
    const drinks = await saleModel.listProductsAndOrders(4, { productType: 'DRINK' });
    assert.equal(drinks.products.length, 1);
    assert.equal(drinks.products[0].sku, 'AQUA_500');
    assert.equal(drinks.products[0].product_type, 'DRINK');

    const accessories = await saleModel.listProductsAndOrders(4, { productType: 'ACCESSORY' });
    assert.equal(accessories.products.length, 1);
    assert.equal(accessories.products[0].sku, 'SHUTTLE_YN');
    assert.equal(accessories.products[0].product_type, 'ACCESSORY');
  } finally {
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    if (prevReception) require.cache[receptionPath] = prevReception; else delete require.cache[receptionPath];
    delete require.cache[saleModelPath];
  }
});
