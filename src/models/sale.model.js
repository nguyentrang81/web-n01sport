const pool = require('../config/database');
const receptionModel = require('./reception.model');
const { httpError } = require('../utils/booking-time');

const PRODUCT_TYPE_LABELS = {
  DRINK: 'Đồ uống & Giải khát',
  ACCESSORY: 'Phụ kiện & Dụng cụ'
};

function classifyProductType(row = {}) {
  const text = `${row.sku || ''} ${row.product_name || row.name || ''}`.toLowerCase();
  return /(aqua|revive|water|drink|nước|trà|cà phê|cafe|sữa|coca|pepsi|pocari|sting)/.test(text)
    ? 'DRINK'
    : 'ACCESSORY';
}

async function listProductsAndOrders(userId, { facilityId = null, q = '', productType = '' } = {}) {
  const facilities = await receptionModel.facilities(userId);
  if (!facilities.length) {
    throw httpError(403, 'Bạn chưa được phân công lễ tân hoặc quản lý tại cơ sở.');
  }
  const allowedIds = facilities.map((f) => Number(f.id));
  if (facilityId && !allowedIds.includes(Number(facilityId))) {
    throw httpError(403, 'Bạn không có quyền bán hàng tại cơ sở này.');
  }

  const targetIds = facilityId ? [Number(facilityId)] : allowedIds;
  const ph = targetIds.map(() => '?').join(',');
  const productParams = [...targetIds];
  let productSearchSql = '';
  if (q) {
    productSearchSql = ' AND (p.name LIKE ? OR p.sku LIKE ?)';
    const kw = `%${q}%`;
    productParams.push(kw, kw);
  }

  const [[products], [orders]] = await Promise.all([
    pool.execute(
      `SELECT fi.id AS inventory_id, fi.facility_id, fi.on_hand, fi.unit_price,
              p.id AS product_id, p.sku, p.name AS product_name,
              f.name AS facility_name
       FROM facility_inventory fi
       JOIN products p ON p.id = fi.product_id
       JOIN facilities f ON f.id = fi.facility_id
       WHERE fi.facility_id IN (${ph}) AND p.is_active = 1${productSearchSql}
       ORDER BY f.name ASC, p.name ASC`,
      productParams
    ),
    pool.execute(
      `SELECT o.id, o.facility_id, o.status, o.total_amount, o.created_at,
              f.name AS facility_name, u.full_name AS created_by_name,
              c.full_name AS customer_name
       FROM sales_orders o
       JOIN facilities f ON f.id = o.facility_id
       JOIN users u ON u.id = o.created_by
       LEFT JOIN customers c ON c.id = o.customer_id
       WHERE o.facility_id IN (${ph})
       ORDER BY o.id DESC
       LIMIT 30`,
      targetIds
    )
  ]);

  const normalizedType = Object.hasOwn(PRODUCT_TYPE_LABELS, productType) ? productType : '';
  const enrichedProducts = products
    .map((p) => {
      const type = classifyProductType(p);
      return { ...p, product_type: type, product_type_label: PRODUCT_TYPE_LABELS[type] };
    })
    .filter((p) => !normalizedType || p.product_type === normalizedType);

  return { facilities, products: enrichedProducts, orders };
}

async function listCustomers() {
  const [rows] = await pool.execute(
    `SELECT c.id, c.full_name, c.phone FROM customers c ORDER BY c.id DESC LIMIT 100`
  );
  return rows;
}

async function createOrder({ actorId, facilityId, customerId = null, items = [] }) {
  const facilities = await receptionModel.facilities(actorId);
  if (!facilities.some((f) => Number(f.id) === Number(facilityId))) {
    throw httpError(403, 'Bạn không có quyền tạo đơn bán hàng tại cơ sở này.');
  }
  if (!Array.isArray(items) || !items.length) {
    throw httpError(422, 'Vui lòng chọn ít nhất một sản phẩm với số lượng dương.');
  }

  const sortedItems = [...items]
    .map((item) => ({ inventoryId: Number(item.inventoryId), quantity: Number(item.quantity) }))
    .sort((a, b) => a.inventoryId - b.inventoryId);

  if (sortedItems.some((i) => !Number.isSafeInteger(i.inventoryId) || i.inventoryId < 1 || !Number.isInteger(i.quantity) || i.quantity <= 0)) {
    throw httpError(422, 'Số lượng sản phẩm phải là số nguyên dương.');
  }

  const invIds = sortedItems.map((i) => i.inventoryId);
  const ph = invIds.map(() => '?').join(',');
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (customerId) {
      const [[cust]] = await conn.execute(`SELECT id FROM customers WHERE id = ? LIMIT 1`, [customerId]);
      if (!cust) throw httpError(422, 'Hồ sơ khách hàng đã chọn không tồn tại.');
    }

    const [invRows] = await conn.execute(
      `SELECT fi.id, fi.facility_id, fi.on_hand, fi.unit_price, p.name AS product_name
       FROM facility_inventory fi
       JOIN products p ON p.id = fi.product_id
       WHERE fi.id IN (${ph}) AND fi.facility_id = ? AND p.is_active = 1
       ORDER BY fi.id
       FOR UPDATE`,
      [...invIds, facilityId]
    );

    const invMap = new Map(invRows.map((r) => [Number(r.id), r]));
    let totalAmount = 0;
    const lines = [];
    for (const item of sortedItems) {
      const stock = invMap.get(item.inventoryId);
      if (!stock) {
        throw httpError(422, 'Có sản phẩm không thuộc cơ sở đã chọn hoặc đã ngừng bán.');
      }
      if (Number(stock.on_hand) < item.quantity) {
        throw httpError(409, `Sản phẩm "${stock.product_name}" chỉ còn ${stock.on_hand} trong kho.`);
      }
      const unitPrice = Number(stock.unit_price);
      totalAmount += unitPrice * item.quantity;
      lines.push({ inventoryId: item.inventoryId, quantity: item.quantity, unitPrice });
    }

    const [orderRes] = await conn.execute(
      `INSERT INTO sales_orders (facility_id, customer_id, created_by, status, total_amount)
       VALUES (?, ?, ?, 'PENDING', ?)`,
      [facilityId, customerId || null, actorId, totalAmount]
    );
    const orderId = orderRes.insertId;

    for (const line of lines) {
      await conn.execute(
        `INSERT INTO sales_order_lines (order_id, inventory_id, quantity, unit_price)
         VALUES (?, ?, ?, ?)`,
        [orderId, line.inventoryId, line.quantity, line.unitPrice]
      );
    }

    await conn.execute(
      `INSERT INTO audit_logs (actor_id, facility_id, action, entity_type, entity_key, details)
       VALUES (?, ?, 'SALE_ORDER_CREATED', 'sales_orders', ?, ?)`,
      [actorId, facilityId, String(orderId), JSON.stringify({ totalAmount, lineCount: lines.length })]
    );

    await conn.commit();
    return orderId;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

async function findScopedOrder(userId, orderId) {
  const facilities = await receptionModel.facilities(userId);
  if (!facilities.length) {
    throw httpError(403, 'Bạn chưa được phân công lễ tân hoặc quản lý tại cơ sở.');
  }
  const ph = facilities.map(() => '?').join(',');
  const [[order]] = await pool.execute(
    `SELECT o.id, o.facility_id, o.customer_id, o.status, o.total_amount, o.created_at,
            f.name AS facility_name, u.full_name AS created_by_name, c.full_name AS customer_name
     FROM sales_orders o
     JOIN facilities f ON f.id = o.facility_id
     JOIN users u ON u.id = o.created_by
     LEFT JOIN customers c ON c.id = o.customer_id
     WHERE o.id = ? AND o.facility_id IN (${ph})
     LIMIT 1`,
    [orderId, ...facilities.map((f) => f.id)]
  );
  if (!order) throw httpError(404, 'Không tìm thấy đơn bán hàng tại cơ sở của bạn.');

  const [[lines], [payments]] = await Promise.all([
    pool.execute(
      `SELECT l.id, l.inventory_id, l.quantity, l.unit_price, p.sku, p.name AS product_name,
              fi.on_hand
       FROM sales_order_lines l
       JOIN facility_inventory fi ON fi.id = l.inventory_id
       JOIN products p ON p.id = fi.product_id
       WHERE l.order_id = ?
       ORDER BY l.id`,
      [orderId]
    ),
    pool.execute(
      `SELECT sp.id, sp.payment_key, sp.method, sp.amount, sp.status, sp.paid_at, u.full_name AS recorded_by_name
       FROM sales_payments sp
       JOIN users u ON u.id = sp.recorded_by
       WHERE sp.order_id = ?
       ORDER BY sp.id DESC`,
      [orderId]
    )
  ]);

  return { order, lines, payments };
}

async function settleCashPayment(userId, orderId, method = 'CASH') {
  const { order } = await findScopedOrder(userId, orderId);
  if (order.status !== 'PENDING') {
    throw httpError(409, 'Đơn bán hàng này không còn ở trạng thái chờ thu tiền.');
  }
  const paymentKey = `tv3:sale:${order.id}`;
  await pool.execute(
    `CALL settle_sale_payment(?, ?, ?, ?, ?)`,
    [order.id, userId, paymentKey, method, order.total_amount]
  );
}

async function settleOrderByWebhook({ orderId, paymentKey, amount }) {
  const [[order]] = await pool.execute(
    `SELECT id, created_by, status, total_amount FROM sales_orders WHERE id = ? LIMIT 1`,
    [orderId]
  );
  if (!order) return { outcome: 'NOT_FOUND' };
  if (order.status === 'PAID') return { outcome: 'ALREADY_PAID' };
  if (order.status !== 'PENDING' || Number(order.total_amount) !== Number(amount)) {
    return { outcome: 'MISMATCH' };
  }
  await pool.execute(
    `CALL settle_sale_payment(?, ?, ?, 'BANK_QR', ?)`,
    [order.id, order.created_by, paymentKey, order.total_amount]
  );
  return { outcome: 'SUCCEEDED' };
}

async function cancelPendingOrder(userId, orderId) {
  const { order } = await findScopedOrder(userId, orderId);
  if (order.status !== 'PENDING') {
    throw httpError(409, 'Chỉ có thể hủy đơn bán hàng đang chờ thanh toán.');
  }
  const [result] = await pool.execute(
    `UPDATE sales_orders SET status = 'CANCELLED' WHERE id = ? AND status = 'PENDING'`,
    [order.id]
  );
  if (!result.affectedRows) throw httpError(409, 'Không thể hủy đơn bán hàng này.');
}

module.exports = {
  PRODUCT_TYPE_LABELS,
  classifyProductType,
  listProductsAndOrders,
  listCustomers,
  createOrder,
  findScopedOrder,
  settleCashPayment,
  settleOrderByWebhook,
  cancelPendingOrder
};
