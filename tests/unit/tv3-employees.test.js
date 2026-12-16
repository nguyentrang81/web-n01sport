const assert = require('node:assert/strict');
const path = require('node:path');
const { test } = require('node:test');
const ejs = require('ejs');
const { formatDateTime } = require('../../src/utils/booking-time');
const { conflict } = require('../../src/services/booking.service');

test('employeeModel isolates facility scope, blocks self-assignment, and never touches user_role_grants', async () => {
  const executedSql = [];
  let empTarget = { id: 12, user_id: 2, employee_code: 'NV_SELF', status: 'ACTIVE' };
  let triggerOverlap = false;

  const conn = {
    async beginTransaction() {},
    async commit() {},
    async rollback() {},
    release() {},
    async execute(sql, params) {
      executedSql.push({ sql, params });
      if (sql.includes('SELECT id FROM employees WHERE employee_code')) return [[]];
      if (sql.includes('SELECT id FROM users WHERE LOWER(email)')) return [[{ id: 99 }]];
      if (sql.includes('SELECT id FROM employees WHERE user_id')) return [[]];
      if (sql.startsWith('INSERT INTO employees')) return [{ insertId: 15 }];
      if (sql.includes('SELECT id, user_id, employee_code, status FROM employees')) return [[empTarget]];
      if (sql.startsWith('INSERT INTO facility_staff_assignments')) {
        if (triggerOverlap) {
          const err = new Error('Staff assignments overlap');
          err.sqlState = '45000';
          throw err;
        }
        return [{ insertId: 201 }];
      }
      if (sql.startsWith('INSERT INTO audit_logs')) return [{ insertId: 300 }];
      return [[]];
    }
  };

  const poolMock = {
    async getConnection() {
      return conn;
    },
    async execute(sql, params) {
      executedSql.push({ sql, params });
      if (sql.includes('FROM employees e')) {
        return [[{ id: 15, employee_code: 'NV_HC_02', full_name: 'Trần Nhân Viên', status: 'ACTIVE' }]];
      }
      if (sql.includes('FROM facility_staff_assignments fsa')) {
        return [[{
          id: 201, facility_id: 1, employee_id: 15, position_code: 'RECEPTIONIST',
          starts_at: new Date(), ends_at: null, facility_name: 'N01 Hải Châu',
          employee_code: 'NV_HC_02', employee_name: 'Trần Nhân Viên'
        }]];
      }
      return [[]];
    }
  };

  const facilityMock = {
    hasGlobalOwnerAccess(user) {
      return Boolean(user && user.roles && user.roles.includes('OWNER'));
    },
    async listAccessibleFacilities() {
      return [{ id: 1, name: 'N01 Hải Châu' }];
    },
    async canAccessFacility(user, facilityId) {
      return Number(facilityId) === 1;
    }
  };

  const dbPath = require.resolve('../../src/config/database');
  const facPath = require.resolve('../../src/models/facility.model');
  const empModelPath = require.resolve('../../src/models/employee.model');
  const prevDb = require.cache[dbPath];
  const prevFac = require.cache[facPath];

  require.cache[dbPath] = { exports: poolMock };
  require.cache[facPath] = { exports: facilityMock };
  delete require.cache[empModelPath];
  const employeeModel = require('../../src/models/employee.model');

  try {
    const actor = { id: 2, roles: ['FACILITY_MANAGER'] };

    // 1. Chặn xem hoặc tạo ở cơ sở ngoài phạm vi
    await assert.rejects(() => employeeModel.listForUser(actor, { facilityId: 99 }), { status: 403 });
    await assert.rejects(() => employeeModel.createEmployee({
      actor, facilityId: 99, employeeCode: 'NV_OUT', fullName: 'Ngoài phạm vi'
    }), { status: 403 });

    // 2. Tạo hồ sơ nhân viên trong cơ sở 1 -> chỉ insert employees + audit_logs
    executedSql.length = 0;
    const empId = await employeeModel.createEmployee({
      actor,
      facilityId: 1,
      employeeCode: 'NV_HC_02',
      fullName: 'Trần Nhân Viên',
      phone: '0905123456',
      linkEmail: 'staff2@n01sport.vn'
    });
    assert.equal(empId, 15);
    assert.equal(executedSql.some((e) => e.sql.includes('user_role_grants')), false);
    assert.equal(executedSql.some((e) => e.sql.includes('INSERT INTO users')), false);
    assert.equal(executedSql.some((e) => e.sql.includes('facility_manager_assignments')), false);

    // 3. Chặn tự phân công chính mình
    await assert.rejects(() => employeeModel.assignReceptionist({
      actor, employeeId: 12, facilityId: 1, startsAt: new Date()
    }), { status: 403 });

    // 4. Phân công hợp lệ RECEPTIONIST cho nhân viên khác
    empTarget = { id: 15, user_id: 99, employee_code: 'NV_HC_02', status: 'ACTIVE' };
    executedSql.length = 0;
    const assignId = await employeeModel.assignReceptionist({
      actor,
      employeeId: 15,
      facilityId: 1,
      startsAt: new Date('2026-12-06T08:00:00Z')
    });
    assert.equal(assignId, 201);
    const assignSql = executedSql.find((e) => e.sql.startsWith('INSERT INTO facility_staff_assignments'));
    assert.equal(assignSql.params[3], 'RECEPTIONIST');

    // 5. Lỗi trigger overlap (SQLSTATE 45000) được map sang HTTP 409 qua conflict()
    triggerOverlap = true;
    await assert.rejects(
      async () => {
        try {
          await employeeModel.assignReceptionist({ actor, employeeId: 15, facilityId: 1, startsAt: new Date() });
        } catch (err) {
          throw conflict(err);
        }
      },
      (err) => err.status === 409 && err.message.includes('trùng thời gian')
    );

    // 6. Lọc theo position và status
    executedSql.length = 0;
    await employeeModel.listForUser(actor, { facilityId: 1, position: 'RECEPTIONIST', status: 'ACTIVE' });
    const empSelect = executedSql.find((e) => e.sql.includes('FROM employees e'));
    assert.ok(empSelect.sql.includes('fsa_pos.position_code = ?'));
    assert.ok(empSelect.sql.includes('e.status = ?'));
    assert.ok(empSelect.params.includes('RECEPTIONIST'));
    assert.ok(empSelect.params.includes('ACTIVE'));
  } finally {
    if (prevDb) require.cache[dbPath] = prevDb; else delete require.cache[dbPath];
    if (prevFac) require.cache[facPath] = prevFac; else delete require.cache[facPath];
    delete require.cache[empModelPath];
  }
});

test('management employee views render cleanly and escape user text', async () => {
  const base = {
    currentPath: '/quan-ly/nhan-vien',
    currentUser: { full_name: 'Quản lý Hải Châu' },
    currentRoles: ['FACILITY_MANAGER'],
    csrfToken: 'csrf-emp',
    flash: null,
    formatDateTime
  };

  const indexHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/management/employees/index.ejs'), {
    ...base,
    pageTitle: 'Nhân viên',
    facilities: [{ id: 1, name: 'N01 Hải Châu' }],
    employees: [{
      id: 15,
      employee_code: 'NV_HC_02',
      full_name: '<script>alert(1)</script>',
      phone: '0905123456',
      user_email: 'staff@n01sport.vn',
      status: 'ACTIVE',
      assignments: [{ position_code: 'RECEPTIONIST', facility_name: 'N01 Hải Châu', ends_at: null }]
    }],
    assignments: [{
      facility_name: 'N01 Hải Châu',
      employee_code: 'NV_HC_02',
      employee_name: 'Phạm Thu Lễ Tân',
      position_code: 'RECEPTIONIST',
      starts_at: new Date(),
      ends_at: null
    }],
    filters: { q: '', facilityId: '' }
  });
  assert.ok(!indexHtml.includes('<script>alert(1)</script>'));
  assert.ok(indexHtml.includes('action="/quan-ly/nhan-vien/15/phan-cong"'));
  assert.ok(indexHtml.includes('Phân công'));
  assert.ok(!indexHtml.includes('Phân công Lễ tân'));

  const formHtml = await ejs.renderFile(path.resolve(__dirname, '../../src/views/management/employees/form.ejs'), {
    ...base,
    pageTitle: 'Thêm nhân viên',
    facilities: [{ id: 1, name: 'N01 Hải Châu' }],
    errors: {},
    formData: { facility_id: 1, employee_code: '', full_name: '', phone: '', link_email: '' }
  });
  assert.ok(formHtml.includes('action="/quan-ly/nhan-vien"'));
  assert.ok(formHtml.includes('Lưu hồ sơ nhân viên'));
});
