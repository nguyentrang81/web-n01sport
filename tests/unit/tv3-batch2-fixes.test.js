const test = require('node:test');
const assert = require('node:assert/strict');

const saleController = require('../../src/controllers/sale.controller');
const saleModel = require('../../src/models/sale.model');
const adminModel = require('../../src/models/admin.model');
const { validateProfileUpdateInput } = require('../../src/middlewares/validate');

test('saleController.store preserves exact inventoryId with inv_ prefix (prevents qs array shift)', async () => {
  const origCreate = saleModel.createOrder;
  let captured = null;
  saleModel.createOrder = async (payload) => {
    captured = payload;
    return 99;
  };
  try {
    const req = {
      user: { id: 4 },
      body: {
        facility_id: '1',
        customer_id: '',
        qty: { inv_3: '3', inv_4: '0', inv_1: '0', inv_2: '0' }
      },
      setFlash() {}
    };
    let redirected = '';
    const res = {
      redirect(code, url) {
        redirected = `${code}:${url}`;
      }
    };
    await saleController.store(req, res);
    assert.deepEqual(captured.items, [{ inventoryId: 3, quantity: 3 }]);
    assert.equal(redirected, '303:/le-tan/don-hang/99');
  } finally {
    saleModel.createOrder = origCreate;
  }
});

test('validateProfileUpdateInput enforces valid Vietnamese mobile phone numbers', () => {
  assert.equal(
    validateProfileUpdateInput({ full_name: 'Nguyen Van A', email: 'a@gmail.com', phone: '' }).isValid,
    false
  );
  assert.equal(
    validateProfileUpdateInput({ full_name: 'Nguyen Van A', email: 'a@gmail.com', phone: '0123456789' }).isValid,
    false
  );
  assert.equal(
    validateProfileUpdateInput({ full_name: 'Nguyen Van A', email: 'a@gmail.com', phone: '090512345' }).isValid,
    false
  );
  assert.equal(
    validateProfileUpdateInput({ full_name: 'Nguyen Van A', email: 'a@gmail.com', phone: '0905123456' }).isValid,
    true
  );
  assert.equal(
    validateProfileUpdateInput({ full_name: 'Nguyen Van A', email: 'a@gmail.com', phone: '+84905123456' }).isValid,
    true
  );
});

test('adminModel.setAccountStatus rejects self-locking with 409', async () => {
  await assert.rejects(
    () => adminModel.setAccountStatus(1, 1, 'LOCKED'),
    (err) => err && err.status === 409
  );
});
