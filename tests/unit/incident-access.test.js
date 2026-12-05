const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { formatDateTime } = require('../../src/utils/booking-time');

let scenario;
const calls = [];
const connection = {
  async beginTransaction() { calls.push('begin'); },
  async commit() { calls.push('commit'); },
  async rollback() { calls.push('rollback'); },
  release() { calls.push('release'); },
  async execute(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('SELECT facility_id')) return [[{ facility_id: 2, status: scenario.courtStatus ?? 'ACTIVE' }]];
    if (sql.includes('has_effective_role')) return [[{ allowed: scenario.allowed ?? 1 }]];
    if (sql.includes('SELECT EXISTS')) return [[{ blocked: scenario.blocked ?? 0, invalid_estimate: scenario.invalid ?? 0 }]];
    if (sql.includes('SELECT t.id')) return [scenario.pending ? [{ id: scenario.pending }] : []];
    if (sql.includes('INSERT INTO technical_tickets')) return [{ insertId: 77 }];
    if (sql.includes('INSERT INTO court_blocks') && scenario.failBlock) throw new Error('block insert failed');
    return [{ affectedRows: 1 }];
  }
};
const pool = { async getConnection() { return connection; } };
require.cache[require.resolve('../../src/config/database')] = { exports: pool };
const incidents = require('../../src/models/incident.model');

test('direct block commits ticket, block and audit together', async () => {
  scenario = {}; calls.length = 0;
  assert.equal(await incidents.blockDirect(10, 20, 'Sự cố', null), 77);
  assert.ok(calls.includes('commit'));
  assert.ok(!calls.includes('rollback'));
  const writes = calls.filter(call => call.sql?.startsWith('INSERT'));
  assert.equal(writes.length, 3);
  assert.deepEqual(writes[1].params, [10, 20, 77, 'Sự cố', null]);
  assert.equal(calls.at(-1), 'release');
});

test('unassigned manager or staff cannot create a direct incident/block', async () => {
  scenario = { allowed: 0 }; calls.length = 0;
  await assert.rejects(incidents.blockDirect(10, 20, 'Sự cố', null), { status: 403 });
  assert.ok(!calls.some(call => call.sql?.startsWith('INSERT')));
  assert.ok(calls.includes('rollback'));
});

test('duplicate block and past estimate are rejected before creating a ticket', async () => {
  for (const [state, status] of [[{ blocked: 1 }, 409], [{ invalid: 1 }, 422]]) {
    scenario = state; calls.length = 0;
    await assert.rejects(incidents.blockDirect(10, 20, 'Sự cố', null), { status });
    assert.ok(!calls.some(call => call.sql?.startsWith('INSERT')));
    assert.ok(calls.includes('rollback'));
  }
});

test('block failure rolls back ticket and never commits partial incident', async () => {
  scenario = { failBlock: true }; calls.length = 0;
  await assert.rejects(incidents.blockDirect(10, 20, 'Sự cố', null), /block insert failed/);
  assert.ok(calls.includes('rollback'));
  assert.ok(!calls.includes('commit'));
  assert.equal(calls.at(-1), 'release');
});

const view = path.resolve(__dirname, '../../src/views/management/incidents/index.ejs');
const court = { id: 10, name: '<script>bad</script>', facility_name: 'Cơ sở' };
const base = { pageTitle: 'Sự cố', currentPath: '/quan-ly/su-co',
  currentUser: { full_name: 'Tester' }, csrfToken: 'test-token', flash: null,
  courts: [], managed: [], staff: [], owner: false, incidents: [],
  totalCourts: 0, blockedCourts: 0, q: '', state: '',
  affected: new Map(), bookingLabels: {}, formatDateTime };

test('manager sees direct blocking with no prior staff report and active tab', async () => {
  const html = await ejs.renderFile(view, { ...base, currentRoles: ['FACILITY_MANAGER'], managed: [2], courts: [{ ...court, facility_id: 2, status: 'ACTIVE' }] });
  assert.ok(html.includes('action="/quan-ly/su-co/chan-truc-tiep"'));
  assert.ok(html.includes('class="mgmt-tab active">Sự cố sân'));
  assert.ok(html.includes('&lt;script&gt;bad&lt;/script&gt;'));
  assert.ok(!html.includes('action="/quan-ly/su-co" method="post"'));
});

test('staff sees reporting only, without direct block or management tabs', async () => {
  const html = await ejs.renderFile(view, { ...base, currentRoles: ['STAFF'], staff: [2], courts: [{ ...court, facility_id: 2 }] });
  assert.ok(html.includes('action="/quan-ly/su-co"'));
  assert.ok(!html.includes('chan-truc-tiep'));
  assert.ok(!html.includes('mgmt-subnav'));
});

test('direct block form does not extend owner fallback authority', async () => {
  const html = await ejs.renderFile(view, { ...base, currentRoles: ['OWNER'], owner: true });
  assert.ok(!html.includes('chan-truc-tiep'));
});

test('controller lists all court statuses in role scope, with current block independent of history limit', async () => {
  const queries = [];
  pool.execute = async (sql, params) => { queries.push({ sql, params }); return [[]]; };
  const controller = require('../../src/controllers/incident.controller');
  let locals;
  await controller.list({ user: { roles: [
    { code: 'FACILITY_MANAGER', facility_id: 2 }, { code: 'STAFF', facility_id: 3 }
  ] } }, { render(view, data) { locals = data; } });
  assert.deepEqual(queries[0].params, [2, 3]);
  assert.ok(!queries[0].sql.includes("c.status='ACTIVE'"));
  assert.ok(queries[0].sql.includes('LEFT JOIN court_blocks'));
  assert.ok(!queries[0].sql.includes('LIMIT 100'));
  assert.deepEqual(queries[1].params, [2, 3]);
  assert.deepEqual(locals.managed, [2]);
  assert.deepEqual(locals.staff, [3]);
});

test('direct block reuses pending staff report and preserves original reporter/description', async () => {
  scenario = { pending: 55 }; calls.length = 0;
  assert.equal(await incidents.blockDirect(10, 20, 'Lý do chặn', null), 55);
  assert.ok(!calls.some(call => call.sql?.includes('INSERT INTO technical_tickets')));
  assert.ok(calls.some(call => call.sql?.includes('UPDATE technical_tickets') && call.params[0] === 55));
  assert.deepEqual(calls.find(call => call.sql?.includes('INSERT INTO court_blocks')).params, [10, 20, 55, 'Lý do chặn', null]);
  assert.ok(calls.includes('commit'));
});

test('inactive court rejects forged direct-block requests', async () => {
  scenario = { courtStatus: 'INACTIVE' }; calls.length = 0;
  await assert.rejects(incidents.blockDirect(10, 20, 'Sự cố', null), { status: 409 });
  assert.ok(!calls.some(call => call.sql?.startsWith('INSERT')));
});

test('table includes inactive courts and uses current incident id for reopen without history cards', async () => {
  const html = await ejs.renderFile(view, { ...base, currentRoles: ['FACILITY_MANAGER'], managed: [2], courts: [
    { ...court, facility_id: 2, status: 'INACTIVE', code: 'OFFLINE' },
    { ...court, id: 11, facility_id: 2, status: 'ACTIVE', active_incident_id: 123, code: 'BLOCKED' },
    { ...court, id: 12, facility_id: 2, status: 'INACTIVE', active_incident_id: 124, code: 'OFFLINE-BLOCKED' }
  ] });
  assert.ok(html.includes('OFFLINE'));
  assert.ok(html.includes('Ngừng hoạt động'));
  assert.ok(html.includes('/quan-ly/su-co/123/reopen'));
  assert.ok(html.includes('/quan-ly/su-co/124/reopen'));
  assert.ok(!html.includes('chan-truc-tiep'));
  assert.ok(!html.includes('name="court_id" value="10"'));
});

test('mixed-role user can block only managed courts and report only staff courts', async () => {
  const html = await ejs.renderFile(view, { ...base, currentRoles: ['FACILITY_MANAGER','STAFF'], managed: [2], staff: [3], courts: [
    { ...court, facility_id: 2, status: 'ACTIVE' },
    { ...court, id: 11, facility_id: 3, status: 'ACTIVE' }
  ] });
  const managedRow = html.slice(html.indexOf('<tbody>'), html.indexOf('value="11"'));
  assert.ok(managedRow.includes('chan-truc-tiep'));
  assert.equal((html.match(/action="\/quan-ly\/su-co\/chan-truc-tiep"/g) || []).length, 1);
  assert.equal((html.match(/action="\/quan-ly\/su-co"/g) || []).length, 2); // filter GET + staff POST
});

test('controller search/filter defaults to all courts and owner sees global scope', async () => {
  const controller = require('../../src/controllers/incident.controller');
  const records = [
    { ...court, code: 'SAN-1', status: 'ACTIVE', active_incident_id: 44 },
    { ...court, id: 11, name: 'Sân Đà Nẵng', code: 'SAN-2', status: 'INACTIVE' }
  ];
  pool.execute = async sql => [sql.includes('SELECT c.id,c.code') ? records : []];
  let locals;
  const res = { render(view, data) { locals = data; } };
  const user = { roles: [{ code: 'OWNER' }] };
  await controller.list({ user, query: {} }, res);
  assert.equal(locals.courts.length, 2);
  assert.equal(locals.blockedCourts, 1);
  await controller.list({ user, query: { q: 'da nang', state: 'INACTIVE' } }, res);
  assert.deepEqual(locals.courts.map(court => court.id), [11]);
  assert.equal(locals.totalCourts, 2);
});

test('direct blocking route rejects staff and owner, allows facility manager', () => {
  const router = require('../../src/routes/management.routes');
  const route = router.stack.find(layer => layer.route?.path === '/quan-ly/su-co/chan-truc-tiep').route;
  assert.ok(route.methods.post);
  for (const code of ['STAFF', 'OWNER', 'CUSTOMER', 'FACILITY_MANAGER']) {
    let status = 200;
    let reachedController = false;
    const req = { user: { roles: [{ code, facility_id: 2 }] } };
    const res = { status(value) { status = value; return this; }, render() {} };
    const middleware = route.stack.slice(0, -1);
    let index = 0;
    function next() {
      if (index === middleware.length) { reachedController = true; return; }
      middleware[index++].handle(req, res, next);
    }
    next();
    assert.equal(reachedController, code === 'FACILITY_MANAGER');
    assert.equal(status, code === 'FACILITY_MANAGER' ? 200 : 403);
  }
});
