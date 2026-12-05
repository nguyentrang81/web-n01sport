const assert = require('node:assert/strict');
const { test } = require('node:test');
const { once } = require('node:events');

if (!/^n01sport_test_[a-f0-9]+$/.test(process.env.DB_NAME || '')) {
  throw new Error('Set DB_NAME to a seeded n01sport_test_<id> schema.');
}

const app = require('../../src/app');
const pool = require('../../src/config/database');
const { today } = require('../../src/utils/booking-time');
const gateway = require('../../src/integrations/payments/sandbox.adapter');

function nextDay(offset) {
  const date = new Date(today() + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function rows(sql, values = []) {
  return (await pool.execute(sql, values))[0];
}

test('TV2: đặt sân, thanh toán, báo sự cố, hủy và hoàn tiền', async () => {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  function session() {
    let cookie = '';
    let token = '';
    return async function request(path, status, fields) {
      const response = await fetch(origin + path, {
        headers: cookie ? { cookie } : {},
        method: fields ? 'POST' : 'GET',
        body: fields && new URLSearchParams({ _csrf: token, ...fields }),
        redirect: 'manual'
      });
      const setCookie = response.headers.get('set-cookie');
      if (setCookie) cookie = setCookie.split(';')[0];
      const text = await response.text();
      const formToken = /name="_csrf" value="([^"]+)"/.exec(text)?.[1];
      if (formToken) token = formToken;
      if (status !== null) {
        assert.equal(response.status, status, path + ' ' + text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(-500));
      }
      return { response, text, location: response.headers.get('location') };
    };
  }

  async function login(role, csrfPage) {
    const request = session();
    await request('/dang-nhap', 200);
    await request('/dang-nhap', 303, { identifier: role + '@n01sport.vn', password: 'Password123!' });
    await request(csrfPage, 200);
    return request;
  }

  try {
    const [court] = await rows("SELECT id FROM courts WHERE code='HC_CL_01'");
    assert.ok(court);
    const day = nextDay(2);
    const publicRequest = session();
    await publicRequest('/', 200);
    assert.ok((await publicRequest('/san?khuVuc=HOA_CUONG&ngay=' + day, 200)).text.includes('Yonex'));
    await publicRequest('/san?khuVuc=INVALID', 422);
    await publicRequest('/san/' + court.id + '?ngay=' + day, 200);
    const [customer, manager, staff, owner] = await Promise.all([
      login('customer', '/san/' + court.id + '/dat-san?ngay=' + day),
      login('manager', '/quan-ly/lich-dat'),
      login('staff', '/quan-ly/su-co'),
      login('owner', '/chu-he-thong/hoan-tien')
    ]);
    const bookingInput = { court_id: court.id, ngay: day, bat_dau: '16:30', ket_thuc: '17:30', khuyen_mai: 'DANANG20' };
    await customer('/dat-san/bao-gia', 200, bookingInput);
    await customer('/dat-san/bao-gia', 422, { ...bookingInput, bat_dau: '16:15' });
    const parallel = await Promise.all([customer('/dat-san', null, bookingInput), customer('/dat-san', null, bookingInput)]);
    assert.deepEqual(parallel.map(x => x.response.status).sort(), [303, 409]);
    const bookingPath = parallel.find(x => x.response.status === 303).location;
    const bookingId = Number(bookingPath.split('/').at(-1));
    const [held] = await rows('SELECT status,court_fee,discount_amount,amount_due FROM bookings WHERE id=?', [bookingId]);
    assert.equal(held.status, 'PENDING_PAYMENT');
    assert.deepEqual([held.court_fee, held.discount_amount, held.amount_due].map(Number), [110000, 22000, 88000]);

    await customer(bookingPath, 200);
    for (let i = 0; i < 2; i++) await customer(bookingPath + '/thanh-toan', 303, {});
    const firstPayments = await rows('SELECT id,amount,status FROM payments WHERE booking_id=?', [bookingId]);
    assert.equal(firstPayments.length, 1);
    const [first] = firstPayments;
    const qr = await customer(bookingPath + '/thanh-toan', 200);
    assert.match(qr.text, /data:image\/png;base64,/);
    await customer('/chu-he-thong/mo-phong/thanh-toan/' + first.id, 403, { result: 'success' });
    await owner('/chu-he-thong/mo-phong/thanh-toan/' + first.id, 303, { result: 'failure' });
    await customer(bookingPath + '/thanh-toan', 303, {});
    const [second] = await rows("SELECT id,amount,status FROM payments WHERE booking_id=? AND status='PENDING'", [bookingId]);
    assert.ok(second && second.id !== first.id);
    const paymentEvent = gateway.simulate('payment', second, true);
    const callback = async (url, event, signature) => fetch(origin + '/webhooks/' + url, {
      method: 'POST', body: event.body,
      headers: { 'content-type': 'application/json', 'X-TV2-Signature': signature }
    });
    assert.equal((await callback('payments', paymentEvent, '0'.repeat(64))).status, 401);
    await owner('/chu-he-thong/mo-phong/thanh-toan/' + second.id, 303, { result: 'success' });
    const duplicate = await callback('payments', paymentEvent, paymentEvent.signature);
    assert.equal(duplicate.status, 200);
    assert.equal((await duplicate.json()).outcome, 'DUPLICATE');
    await customer(bookingPath + '/bien-nhan', 200);
    assert.equal((await rows('SELECT status FROM bookings WHERE id=?', [bookingId]))[0].status, 'CONFIRMED');
    await owner('/chu-he-thong/mo-phong/thanh-toan/' + first.id, 303, { result: 'success' });
    assert.equal((await rows('SELECT status FROM payments WHERE id=?', [first.id]))[0].status, 'LATE_SUCCESS');

    const free = await customer('/dat-san', 303, { ...bookingInput, bat_dau: '14:00', ket_thuc: '14:30', khuyen_mai: 'TV2FREE100' });
    const freeId = Number(free.location.split('/').at(-1));
    const [freeBooking] = await rows('SELECT status,amount_due FROM bookings WHERE id=?', [freeId]);
    assert.equal(freeBooking.status, 'CONFIRMED');
    assert.equal(Number(freeBooking.amount_due), 0);
    assert.equal((await rows('SELECT id FROM payments WHERE booking_id=?', [freeId])).length, 0);
    await customer(free.location + '/thanh-toan', 409, {});
    await customer(free.location, 200);
    await customer(free.location + '/huy', 303, {});

    const another = await customer('/dat-san', 303, { ...bookingInput, bat_dau: '13:00', ket_thuc: '13:30', khuyen_mai: '' });
    await customer(another.location, 200);
    await customer(another.location + '/huy', 303, {});
    const anotherId = Number(another.location.split('/').at(-1));
    assert.equal((await rows('SELECT status FROM bookings WHERE id=?', [anotherId]))[0].status, 'CANCELLED');

    await staff('/quan-ly/su-co', 303, { court_id: court.id, description: 'TV2 kiểm thử sự cố kỹ thuật' });
    const [incident] = await rows('SELECT MAX(id) AS id FROM technical_tickets WHERE court_id=?', [court.id]);
    const incidentPath = '/quan-ly/su-co/' + incident.id;
    await staff(incidentPath + '/block', 403, { note: 'Không có quyền chặn' });
    await manager('/quan-ly/su-co', 200);
    await manager(incidentPath + '/block', 303, { note: 'Chặn sân do lỗi thiết bị' });
    await manager('/quan-ly/lich-san?courtId=' + court.id + '&date=' + day, 200);
    await customer('/dat-san', 409, { ...bookingInput, bat_dau: '13:00', ket_thuc: '13:30', khuyen_mai: '' });
    await manager(incidentPath + '/de-xuat-huy', 303, { booking_id: bookingId, reason: 'Sân dừng vận hành' });
    const [cancellation] = await rows('SELECT id,status FROM booking_cancellation_requests WHERE booking_id=?', [bookingId]);
    assert.equal(cancellation.status, 'PENDING');
    await owner('/chu-he-thong/hoan-tien', 200);
    const decidePath = '/chu-he-thong/hoan-tien/' + cancellation.id + '/duyet';
    await manager(decidePath, 403, { decision: 'approve' });
    await owner(decidePath, 303, { decision: 'approve', reason: 'Duyệt hủy do sự cố' });
    await owner(decidePath, 409, { decision: 'approve', reason: 'Trùng thao tác duyệt' });
    assert.equal((await rows('SELECT status FROM bookings WHERE id=?', [bookingId]))[0].status, 'CANCELLED');
    assert.equal((await rows('SELECT status FROM promotion_usages WHERE booking_id=?', [bookingId]))[0].status, 'RELEASED');

    const [refund] = await rows('SELECT r.id,r.amount,r.status,r.request_id FROM refunds r JOIN refund_requests q ON q.id=r.request_id WHERE q.payment_id=?', [second.id]);
    assert.equal(Number(refund.amount), 88000);
    assert.equal(refund.status, 'PENDING');
    await owner('/chu-he-thong/mo-phong/hoan-tien/' + refund.id, 303, { result: 'failure' });
    assert.equal((await rows('SELECT status FROM refunds WHERE id=?', [refund.id]))[0].status, 'FAILED');
    await owner('/chu-he-thong/hoan-tien/' + refund.request_id + '/thu-lai', 303, {});
    const [retry] = await rows("SELECT id FROM refunds WHERE request_id=? AND status='PENDING'", [refund.request_id]);
    await owner('/chu-he-thong/mo-phong/hoan-tien/' + retry.id, 303, { result: 'success' });
    assert.equal((await rows('SELECT status FROM refunds WHERE id=?', [retry.id]))[0].status, 'SUCCEEDED');
    await manager(incidentPath + '/reopen', 303, { note: 'Đã khắc phục sự cố' });
    const reopened = await publicRequest('/api/san/' + court.id + '/lich-trong?ngay=' + day, 200);
    const calendar = JSON.parse(reopened.text);
    assert.equal(calendar.slots.find(slot => slot.startHm === '16:30').state, 'AVAILABLE');
    await customer(bookingPath, 200);
  } finally {
    await new Promise(resolve => server.close(resolve));
    await pool.end();
  }
});
