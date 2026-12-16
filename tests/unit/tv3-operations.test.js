const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const ejs = require('ejs');
const pool = require('../../src/config/database');
const operationsModel = require('../../src/models/operations.model');

test('operationsModel.acceptTechnicalAssignment enforces ownership and updates accepted_at + ticket status', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes('FROM technical_assignments ta')) {
      return [[{
        id: 10,
        ticket_id: 55,
        accepted_at: null,
        closed_at: null,
        facility_id: 1,
        court_id: 2,
        assignee_user_id: 77
      }]];
    }
    return [{ affectedRows: 1 }];
  };

  try {
    await assert.rejects(
      () => operationsModel.acceptTechnicalAssignment({ id: 99, roles: [{ code: 'STAFF', facility_id: 1 }] }, 10),
      (err) => err.status === 403
    );

    queries.length = 0;
    await operationsModel.acceptTechnicalAssignment({ id: 77, roles: [{ code: 'STAFF', facility_id: 1 }] }, 10);
    assert.ok(queries.some((q) => q.sql.includes('UPDATE technical_assignments SET accepted_at')));
    assert.ok(queries.some((q) => q.sql.includes("UPDATE technical_tickets SET status = 'IN_PROGRESS'")));
    assert.ok(queries.some((q) => q.sql.includes('INSERT INTO technical_updates')));
  } finally {
    pool.execute = originalExecute;
  }
});

test('operationsModel.advanceCleaningTask enforces cleaner ownership and completes task with result', async () => {
  const originalExecute = pool.execute;
  const queries = [];
  pool.execute = async (sql, params) => {
    queries.push({ sql, params });
    if (sql.includes('FROM cleaning_tasks ct')) {
      return [[{
        id: 20,
        status: 'IN_PROGRESS',
        accepted_at: '2026-12-16 01:00:00',
        started_at: '2026-12-16 01:05:00',
        completed_at: null,
        facility_id: 1,
        cleaner_user_id: 88
      }]];
    }
    return [{ affectedRows: 1 }];
  };

  try {
    await assert.rejects(
      () => operationsModel.advanceCleaningTask({ id: 99, roles: [{ code: 'STAFF', facility_id: 1 }] }, 20, { nextStatus: 'COMPLETED' }),
      (err) => err.status === 403
    );

    queries.length = 0;
    await operationsModel.advanceCleaningTask({ id: 88, roles: [{ code: 'STAFF', facility_id: 1 }] }, 20, {
      nextStatus: 'COMPLETED',
      result: 'Đã lau sạch mặt sân'
    });
    const upd = queries.find((q) => q.sql.includes("SET status = 'COMPLETED'"));
    assert.ok(upd);
    assert.equal(upd.params[0], 'Đã lau sạch mặt sân');
  } finally {
    pool.execute = originalExecute;
  }
});

test('operations views (technical, cleaning, manager dispatch) render cleanly and escape untrusted HTML', async () => {
  const common = {
    currentUser: { id: 77, full_name: 'Nguyễn Văn Kỹ Thuật' },
    currentRoles: ['STAFF', 'FACILITY_MANAGER'],
    currentPath: '/ky-thuat/nhiem-vu',
    csrfToken: 'csrf-ops',
    flash: {},
    unreadNotificationCount: 0,
    formatDateTime: (v) => String(v || '')
  };

  const techHtml = await ejs.renderFile(path.join(__dirname, '../../src/views/operations/technical.ejs'), {
    ...common,
    pageTitle: 'Nhiệm vụ kỹ thuật',
    shifts: [],
    assignments: [{
      id: 10,
      ticket_id: 55,
      priority: 'HIGH',
      description: '<script>alert(1)</script>Đèn hỏng',
      facility_name: 'N01 Hải Châu',
      court_name: 'Sân 1',
      due_at: '2026-12-17 10:00',
      accepted_at: null,
      closed_at: null,
      assignee_name: 'Nguyễn Văn Kỹ Thuật'
    }],
    updatesByAssignment: {},
    maintByAssignment: {}
  });
  assert.match(techHtml, /Nhiệm vụ kỹ thuật/);
  assert.match(techHtml, /Tiếp nhận nhiệm vụ/);
  assert.ok(!techHtml.includes('<script>alert(1)</script>'));

  const cleanHtml = await ejs.renderFile(path.join(__dirname, '../../src/views/operations/cleaning.ejs'), {
    ...common,
    currentPath: '/ve-sinh/cong-viec',
    pageTitle: 'Công việc vệ sinh',
    shifts: [],
    courts: [{ id: 1, name: 'Sân 1', facility_name: 'N01 Hải Châu' }],
    tasks: [{
      id: 20,
      status: 'ASSIGNED',
      priority: 'HIGH',
      court_name: 'Sân 1',
      area_label: null,
      details: '<img src=x onerror=alert(1)>Lau sân',
      scheduled_at: '2026-12-16 12:00',
      facility_name: 'N01 Hải Châu',
      result: null
    }]
  });
  assert.match(cleanHtml, /Công việc vệ sinh theo ca/);
  assert.match(cleanHtml, /Nhận việc/);
  assert.ok(!cleanHtml.includes('<img src=x onerror=alert(1)>'));

  const mgrHtml = await ejs.renderFile(path.join(__dirname, '../../src/views/management/operations/index.ejs'), {
    ...common,
    currentPath: '/quan-ly/dieu-phoi',
    pageTitle: 'Điều phối Kỹ thuật & Vệ sinh',
    openTickets: [],
    techStaff: [],
    maintRequests: [],
    cleaningShifts: [],
    courts: [],
    cleaningTasks: []
  });
  assert.match(mgrHtml, /Điều phối Kỹ thuật &amp; Vệ sinh/);
});
