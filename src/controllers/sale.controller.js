const saleModel = require('../models/sale.model');
const vietqr = require('../integrations/payments/vietqr');
const { conflict } = require('../services/booking.service');
const { id, httpError } = require('../utils/booking-time');

async function products(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const facilityId = req.query.facilityId ? id(req.query.facilityId) : null;
  const productType = ['DRINK', 'ACCESSORY'].includes(req.query.productType) ? req.query.productType : '';
  const data = await saleModel.listProductsAndOrders(req.user.id, { facilityId, q, productType });

  return res.render('reception/sales/products', {
    pageTitle: 'Bán hàng tại quầy - N01SPORT',
    ...data,
    filters: { q, facilityId: facilityId || '', productType }
  });
}

async function createForm(req, res) {
  const requestedFacilityId = req.query.facilityId ? id(req.query.facilityId) : null;
  const [{ facilities, products, orders }, customers] = await Promise.all([
    saleModel.listProductsAndOrders(req.user.id, { facilityId: requestedFacilityId }),
    saleModel.listCustomers()
  ]);

  const activeFacilityId = requestedFacilityId || (facilities[0] ? Number(facilities[0].id) : '');
  const scopedProducts = products.filter((p) => Number(p.facility_id) === Number(activeFacilityId));
  const paidOrders = (orders || []).filter(
    (o) => Number(o.facility_id) === Number(activeFacilityId) && o.status === 'PAID'
  );
  const salesRevenue = paidOrders.reduce((sum, o) => sum + Number(o.total_amount || 0), 0);

  return res.render('reception/sales/form', {
    pageTitle: 'Tạo đơn bán hàng - N01SPORT',
    facilities,
    activeFacilityId,
    products: scopedProducts,
    customers,
    salesRevenue,
    paidOrderCount: paidOrders.length,
    errors: {}
  });
}

async function store(req, res) {
  const facilityId = id(req.body.facility_id);
  const customerId = req.body.customer_id ? id(req.body.customer_id) : null;
  const rawQty = req.body.qty && typeof req.body.qty === 'object' ? req.body.qty : {};

  const items = [];
  for (const [invKey, val] of Object.entries(rawQty)) {
    const qtyText = String(val || '').trim();
    if (!qtyText || qtyText === '0') continue;
    const qty = Number(qtyText);
    if (!Number.isInteger(qty) || qty < 0) {
      throw httpError(422, 'Số lượng sản phẩm phải là số nguyên dương.');
    }
    if (qty > 0) {
      const cleanInvId = invKey.startsWith('inv_') ? invKey.slice(4) : invKey;
      items.push({ inventoryId: id(cleanInvId), quantity: qty });
    }
  }

  try {
    const orderId = await saleModel.createOrder({
      actorId: req.user.id,
      facilityId,
      customerId,
      items
    });
    req.setFlash('success', 'Đã tạo đơn bán hàng ở trạng thái Chờ thu tiền (tồn kho chỉ trừ sau khi thu tiền).');
    return res.redirect(303, `/le-tan/don-hang/${orderId}`);
  } catch (error) {
    throw conflict(error);
  }
}

async function show(req, res) {
  const detail = await saleModel.findScopedOrder(req.user.id, id(req.params.id));
  const vietQr = detail.order.status === 'PENDING' && vietqr.isConfigured()
    ? await vietqr.buildQrDetails({
        amount: detail.order.total_amount,
        message: vietqr.saleTransferCode(detail.order.id)
      })
    : null;
  return res.render('reception/sales/show', {
    pageTitle: `Đơn bán hàng #${detail.order.id} - N01SPORT`,
    ...detail,
    vietQr
  });
}

async function statusJson(req, res) {
  const detail = await saleModel.findScopedOrder(req.user.id, id(req.params.id));
  return res.json({
    orderId: detail.order.id,
    orderStatus: detail.order.status,
    paid: detail.order.status === 'PAID'
  });
}

async function settlePayment(req, res) {
  const orderId = id(req.params.id);
  const rawMethod = String(req.body.method || 'CASH').trim().toUpperCase();
  const method = ['CASH', 'BANK_QR'].includes(rawMethod) ? rawMethod : null;
  if (!method) throw httpError(422, 'Phương thức thanh toán không hợp lệ (chỉ nhận CASH hoặc BANK_QR).');
  try {
    await saleModel.settleCashPayment(req.user.id, orderId, method);
  } catch (error) {
    throw conflict(error);
  }
  req.setFlash(
    'success',
    method === 'BANK_QR'
      ? 'Đã xác nhận thu chuyển khoản QR và trừ tồn kho thành công.'
      : 'Đã ghi nhận thu tiền mặt và trừ tồn kho thành công.'
  );
  return res.redirect(303, `/le-tan/don-hang/${orderId}`);
}

async function cancel(req, res) {
  const orderId = id(req.params.id);
  try {
    await saleModel.cancelPendingOrder(req.user.id, orderId);
  } catch (error) {
    throw conflict(error);
  }
  req.setFlash('success', 'Đã hủy đơn bán hàng chưa thanh toán.');
  return res.redirect(303, `/le-tan/don-hang/${orderId}`);
}

module.exports = { products, createForm, store, show, statusJson, settlePayment, cancel };
