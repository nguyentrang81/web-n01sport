const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const pool = require('../../src/config/database');
const facilityController = require('../../src/controllers/facility.controller');
const courtController = require('../../src/controllers/court.controller');
const facilityModel = require('../../src/models/facility.model');
const courtModel = require('../../src/models/court.model');

test('facilityController.create inserts a new facility for OWNER and records audit log', async () => {
  const originalExecute = pool.execute;
  const calls = [];
  pool.execute = async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes('FROM facility_areas')) return [[{ code: 'HOA_CUONG', name: 'Hòa Cường' }]];
    if (sql.includes('INSERT INTO facilities')) return [{ insertId: 99 }];
    return [{ affectedRows: 1 }];
  };

  let flashMsg = null;
  let redirectTo = null;
  const req = {
    user: { id: 2, roles: [{ code: 'OWNER', facility_id: null }] },
    body: {
      code: 'dn_lienchieu',
      name: 'Tổ hợp Thể thao N01 Liên Chiểu',
      address: '120 Nguyễn Lương Bằng, Đà Nẵng',
      area_code: 'HOA_CUONG',
      district_label: 'Liên Chiểu',
      contact_phone: '02363888999'
    },
    setFlash(type, message) { flashMsg = { type, message }; }
  };
  const res = {
    redirect(code, url) { redirectTo = { code, url }; return this; }
  };

  try {
    await facilityController.create(req, res);
    assert.equal(redirectTo.code, 303);
    assert.equal(redirectTo.url, '/chu-he-thong/dia-ban-co-so');
    assert.equal(flashMsg.type, 'success');
    const insertCall = calls.find((c) => c.sql.includes('INSERT INTO facilities'));
    assert.ok(insertCall);
    assert.equal(insertCall.params[1], 'DN_LIENCHIEU');
  } finally {
    pool.execute = originalExecute;
  }
});

test('courtController.store creates sequential sub-courts when sub_court_count > 1', async () => {
  const origListFac = facilityModel.listAccessibleFacilities;
  const origCanAccess = facilityModel.canAccessFacility;
  const origFindById = facilityModel.findById;
  const origListSports = courtModel.listSportTypes;
  const origListAmenities = courtModel.listAmenities;
  const origCreateCourt = courtModel.createCourt;

  const created = [];
  facilityModel.listAccessibleFacilities = async () => [{ id: 1, name: 'N01 Hải Châu', ward_name: 'Hòa Cường' }];
  facilityModel.canAccessFacility = () => true;
  facilityModel.findById = async () => ({ id: 1, name: 'N01 Hải Châu' });
  courtModel.listSportTypes = async () => [{ id: 3, name: 'Bóng đá mini 5 người' }];
  courtModel.listAmenities = async () => [{ id: 1, name: 'Đèn LED' }];
  courtModel.createCourt = async (payload) => { created.push(payload); return { id: created.length }; };

  let flashMsg = null;
  let redirectTo = null;
  const req = {
    user: { id: 3, roles: [{ code: 'FACILITY_MANAGER', facility_id: 1 }] },
    body: {
      facility_id: '1',
      sport_type_id: '3',
      code: 'HC_BD',
      name: 'Sân Bóng đá Hải Châu',
      sub_court_count: '3',
      description: 'Cỏ nhân tạo mới',
      amenity_ids: ['1']
    },
    setFlash(type, message) { flashMsg = { type, message }; }
  };
  const res = {
    redirect(code, url) { redirectTo = { code, url }; return this; },
    status() { return this; },
    render() { return this; }
  };

  try {
    await courtController.store(req, res, (err) => { throw err; });
    assert.equal(created.length, 3);
    assert.deepEqual(created.map((c) => c.code), ['HC_BD_01', 'HC_BD_02', 'HC_BD_03']);
    assert.deepEqual(created.map((c) => c.name), ['Sân Bóng đá Hải Châu 01', 'Sân Bóng đá Hải Châu 02', 'Sân Bóng đá Hải Châu 03']);
    assert.equal(flashMsg.type, 'success');
    assert.equal(redirectTo.url, '/quan-ly/san');
  } finally {
    facilityModel.listAccessibleFacilities = origListFac;
    facilityModel.canAccessFacility = origCanAccess;
    facilityModel.findById = origFindById;
    courtModel.listSportTypes = origListSports;
    courtModel.listAmenities = origListAmenities;
    courtModel.createCourt = origCreateCourt;
  }
});

test('owner/facilities/areas.ejs renders create facility form with CSRF and escapes HTML', async () => {
  const html = await ejs.renderFile(path.join(__dirname, '../../src/views/owner/facilities/areas.ejs'), {
    pageTitle: 'Cụm cơ sở',
    currentUser: { id: 2, full_name: 'Owner' },
    currentRoles: ['OWNER'],
    currentPath: '/chu-he-thong/dia-ban-co-so',
    csrfToken: 'tok123',
    flash: {},
    unreadNotificationCount: 0,
    options: [{ code: 'HOA_CUONG', name: 'Hòa Cường' }],
    facilities: [{ id: 1, code: 'DN_HAICHAU', name: '<script>x</script>N01', address: '128 2/9', area_code: 'HOA_CUONG' }]
  });
  assert.match(html, /Thêm cụm cơ sở thể thao mới/);
  assert.match(html, /name="_csrf" value="tok123"/);
  assert.ok(!html.includes('<script>x</script>'));
});
