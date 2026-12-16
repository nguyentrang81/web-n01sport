const pool = require('../config/database');
const { hashPassword } = require('../models/user.model');
const logger = require('./logger');

async function ensureStaffAccount({
  email, phone, fullName, employeeCode, positionCode, facilityId, managerUserId, adminUserId, staffRoleId, passwordHash
}) {
  let [[user]] = await pool.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
  if (!user) {
    const [res] = await pool.execute(
      `INSERT INTO users (email, phone, full_name, password_hash, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [email, phone, fullName, passwordHash]
    );
    user = { id: res.insertId };
  }

  let [[emp]] = await pool.execute('SELECT id FROM employees WHERE user_id = ? LIMIT 1', [user.id]);
  if (!emp) {
    const [res] = await pool.execute(
      `INSERT INTO employees (user_id, employee_code, full_name, phone, status)
       VALUES (?, ?, ?, ?, 'ACTIVE')`,
      [user.id, employeeCode, fullName, phone]
    );
    emp = { id: res.insertId };
  }

  let [[assign]] = await pool.execute(
    `SELECT id FROM facility_staff_assignments
     WHERE facility_id = ? AND employee_id = ? AND position_code = ? AND ends_at IS NULL
     LIMIT 1`,
    [facilityId, emp.id, positionCode]
  );
  if (!assign) {
    const [res] = await pool.execute(
      `INSERT INTO facility_staff_assignments (facility_id, employee_id, assigned_by, position_code, starts_at)
       VALUES (?, ?, ?, ?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 7 DAY))`,
      [facilityId, emp.id, managerUserId, positionCode]
    );
    assign = { id: res.insertId };
  }

  const [[grant]] = await pool.execute(
    `SELECT id FROM user_role_grants
     WHERE user_id = ? AND role_id = ? AND facility_id = ? AND revoked_at IS NULL
     LIMIT 1`,
    [user.id, staffRoleId, facilityId]
  );
  if (!grant) {
    await pool.execute(
      `INSERT INTO user_role_grants (user_id, role_id, facility_id, staff_assignment_id, granted_by, granted_at, reason)
       VALUES (?, ?, ?, ?, ?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 1 DAY), ?)`,
      [user.id, staffRoleId, facilityId, assign.id, adminUserId, `Phân công ${positionCode} tại cơ sở Hải Châu`]
    );
  }

  return { userId: user.id, employeeId: emp.id, assignmentId: assign.id };
}

async function ensureOpsDemoData() {
  try {
    const [[fac]] = await pool.execute(`SELECT id FROM facilities WHERE code = 'DN_HAICHAU' LIMIT 1`);
    const [[mgr]] = await pool.execute(`SELECT id FROM users WHERE email = 'manager@n01sport.vn' LIMIT 1`);
    const [[adm]] = await pool.execute(`SELECT id FROM users WHERE email = 'admin@n01sport.vn' LIMIT 1`);
    const [[staffRole]] = await pool.execute(`SELECT id FROM roles WHERE code = 'STAFF' LIMIT 1`);
    const [[court]] = await pool.execute(
      `SELECT id FROM courts WHERE facility_id = ? AND status = 'ACTIVE' ORDER BY id ASC LIMIT 1`,
      [fac ? fac.id : 0]
    );
    if (!fac || !mgr || !adm || !staffRole || !court) return;

    const passwordHash = hashPassword('Password123!');

    const tech = await ensureStaffAccount({
      email: 'tech@n01sport.vn',
      phone: '0905000007',
      fullName: 'Nguyễn Văn Kỹ Thuật (Technical)',
      employeeCode: 'NV_TECH_001',
      positionCode: 'TECHNICAL',
      facilityId: fac.id,
      managerUserId: mgr.id,
      adminUserId: adm.id,
      staffRoleId: staffRole.id,
      passwordHash
    });

    const cleaner = await ensureStaffAccount({
      email: 'cleaner@n01sport.vn',
      phone: '0905000008',
      fullName: 'Trần Thị Vệ Sinh (Cleaning)',
      employeeCode: 'NV_CLN_001',
      positionCode: 'CLEANING',
      facilityId: fac.id,
      managerUserId: mgr.id,
      adminUserId: adm.id,
      staffRoleId: staffRole.id,
      passwordHash
    });

    // Ensure 1 active shift for tech & cleaner
    const [[techShift]] = await pool.execute(
      `SELECT id FROM staff_shifts WHERE staff_assignment_id = ? AND ends_at > UTC_TIMESTAMP(6) LIMIT 1`,
      [tech.assignmentId]
    );
    if (!techShift) {
      await pool.execute(
        `INSERT INTO staff_shifts (staff_assignment_id, starts_at, ends_at)
         VALUES (?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 2 HOUR), DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 30 DAY))`,
        [tech.assignmentId]
      );
    }

    let [[cleanShift]] = await pool.execute(
      `SELECT id FROM staff_shifts WHERE staff_assignment_id = ? AND ends_at > UTC_TIMESTAMP(6) LIMIT 1`,
      [cleaner.assignmentId]
    );
    if (!cleanShift) {
      const [res] = await pool.execute(
        `INSERT INTO staff_shifts (staff_assignment_id, starts_at, ends_at)
         VALUES (?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 2 HOUR), DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 30 DAY))`,
        [cleaner.assignmentId]
      );
      cleanShift = { id: res.insertId };
    }

    // Seed 1 sample technical assignment if none exist for tech
    const [[existingTechAssign]] = await pool.execute(
      `SELECT id FROM technical_assignments WHERE staff_assignment_id = ? LIMIT 1`,
      [tech.assignmentId]
    );
    if (!existingTechAssign) {
      const [ticketRes] = await pool.execute(
        `INSERT INTO technical_tickets (facility_id, court_id, reported_by, priority, description, status)
         VALUES (?, ?, ?, 'HIGH', 'Đèn LED góc cuối sân nhấp nháy khi bật công suất cao, cần kiểm tra chấn lưu.', 'OPEN')`,
        [fac.id, court.id, mgr.id]
      );
      await pool.execute(
        `INSERT INTO technical_assignments (ticket_id, staff_assignment_id, assigned_by, assigned_at, due_at)
         VALUES (?, ?, ?, UTC_TIMESTAMP(6), DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 2 DAY))`,
        [ticketRes.insertId, tech.assignmentId, mgr.id]
      );
    }

    // Seed 2 sample cleaning tasks if none exist for cleaner
    const [[existingCleanTask]] = await pool.execute(
      `SELECT id FROM cleaning_tasks WHERE shift_id = ? LIMIT 1`,
      [cleanShift.id]
    );
    if (!existingCleanTask) {
      await pool.execute(
        `INSERT INTO cleaning_tasks (shift_id, court_id, assigned_by, area_label, details, priority, scheduled_at, status)
         VALUES
           (?, ?, ?, NULL, 'Lau mặt sân bằng dung dịch chuyên dụng, thu gom vỏ cầu và kiểm tra ghế nghỉ.', 'HIGH', DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 1 HOUR), 'ASSIGNED'),
           (?, NULL, ?, 'Nhà vệ sinh & Sảnh lễ tân tầng 1', 'Khử mùi, bổ sung giấy và xà phòng rửa tay, lau khô sàn chống trượt.', 'MEDIUM', DATE_ADD(UTC_TIMESTAMP(6), INTERVAL 2 HOUR), 'ASSIGNED')`,
        [cleanShift.id, court.id, mgr.id, cleanShift.id, mgr.id]
      );
    }

    logger.info('Verified TECHNICAL (tech@n01sport.vn) and CLEANING (cleaner@n01sport.vn) demo accounts & tasks');
  } catch (err) {
    logger.warn('Could not auto-seed tech/cleaning demo data:', err.message);
  }
}

module.exports = { ensureOpsDemoData };
