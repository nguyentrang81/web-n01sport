const fs = require('node:fs');
const path = require('node:path');
const pool = require('../config/database');
const { hashPassword } = require('../models/user.model');
const logger = require('./logger');

async function ensureFiveClubFacilities() {
  try {
    const [[owner]] = await pool.execute(`SELECT id FROM users WHERE email = 'owner@n01sport.vn' LIMIT 1`);
    const [[hc]] = await pool.execute(`SELECT id FROM facilities WHERE code = 'DN_HAICHAU' LIMIT 1`);
    const [[tk]] = await pool.execute(`SELECT id FROM facilities WHERE code = 'DN_THANHKHE' LIMIT 1`);
    const [[st]] = await pool.execute(`SELECT id FROM facilities WHERE code = 'DN_SONTRA' LIMIT 1`);
    if (!owner || !hc || !tk || !st) return;

    // 1. Align the 5 facilities to 1-club = 1-facility naming & new Da Nang ward-level addresses (2-tier admin)
    await pool.execute(
      `UPDATE facilities
       SET name = 'Sân Cầu Lông Sông Hàn Pro',
           address = '128 Đường 2 Tháng 9, Phường Hòa Cường, TP. Đà Nẵng',
           district_label = 'Phường Hòa Cường',
           ward_name = 'Phường Hòa Cường',
           area_code = 'HOA_CUONG'
       WHERE code = 'DN_HAICHAU'`
    );
    await pool.execute(
      `UPDATE facilities
       SET name = 'Apex Pickleball Đà Nẵng',
           address = '45 Điện Biên Phủ, Phường Thanh Khê, TP. Đà Nẵng',
           district_label = 'Phường Thanh Khê',
           ward_name = 'Phường Thanh Khê',
           area_code = 'THANH_KHE'
       WHERE code = 'DN_THANHKHE'`
    );
    await pool.execute(
      `UPDATE facilities
       SET name = 'Mỹ Khê Tennis Club',
           address = '86 Phạm Văn Đồng, Phường An Hải, TP. Đà Nẵng',
           district_label = 'Phường An Hải',
           ward_name = 'Phường An Hải',
           area_code = 'AN_HAI'
       WHERE code = 'DN_SONTRA'`
    );
    await pool.execute(
      `UPDATE facilities
       SET address = '128 Đường 2 Tháng 9, Phường Hòa Cường, TP. Đà Nẵng',
           district_label = 'Phường Hòa Cường',
           ward_name = 'Phường Hòa Cường',
           area_code = 'HOA_CUONG'
       WHERE code = 'DN_HAICHAU_PK'`
    );
    await pool.execute(
      `UPDATE facilities
       SET address = '45 Điện Biên Phủ, Phường Thanh Khê, TP. Đà Nẵng',
           district_label = 'Phường Thanh Khê',
           ward_name = 'Phường Thanh Khê',
           area_code = 'THANH_KHE'
       WHERE code = 'DN_THANHKHE_BD'`
    );

    // 2. Ensure the 2 separated clubs exist as independent facilities
    let [[hcPk]] = await pool.execute(`SELECT id FROM facilities WHERE code = 'DN_HAICHAU_PK' LIMIT 1`);
    if (!hcPk) {
      const [res] = await pool.execute(
        `INSERT INTO facilities (created_by, code, name, address, district_label, ward_name, area_code, contact_phone, status)
         VALUES (?, 'DN_HAICHAU_PK', 'Hàn River Pickleball Club', '128 Đường 2 Tháng 9, Quận Hải Châu, TP. Đà Nẵng', 'Hải Châu', 'Phường Hòa Cường Bắc', 'HOA_CUONG', '02363888112', 'ACTIVE')`,
        [owner.id]
      );
      hcPk = { id: res.insertId };
    }

    let [[tkBd]] = await pool.execute(`SELECT id FROM facilities WHERE code = 'DN_THANHKHE_BD' LIMIT 1`);
    if (!tkBd) {
      const [res] = await pool.execute(
        `INSERT INTO facilities (created_by, code, name, address, district_label, ward_name, area_code, contact_phone, status)
         VALUES (?, 'DN_THANHKHE_BD', 'Sân Bóng Đá Mini Thanh Khê Arena', '45 Điện Biên Phủ, Quận Thanh Khê, TP. Đà Nẵng', 'Thanh Khê', 'Phường Chính Gián', 'THANH_KHE', '02363888223', 'ACTIVE')`,
        [owner.id]
      );
      tkBd = { id: res.insertId };
    }

    // 3. Check if any Pickleball courts still sit under DN_HAICHAU or Football courts under DN_THANHKHE
    const [[needMove]] = await pool.execute(
      `SELECT COUNT(*) AS cnt
       FROM courts c
       JOIN sport_types s ON s.id = c.sport_type_id
       WHERE (c.facility_id = ? AND s.name = 'Pickleball')
          OR (c.facility_id = ? AND s.name = 'Bóng đá mini 5 người')`,
      [hc.id, tk.id]
    );

    if (Number(needMove?.cnt || 0) > 0) {
      const sqlPath = path.join(__dirname, '..', '..', 'database', 'migrations', '13_operational_workflows.sql');
      const sqlText = fs.readFileSync(sqlPath, 'utf8');
      const trigStart = sqlText.indexOf('CREATE TRIGGER courts_update_guard');
      const trigEnd = sqlText.indexOf('\nEND$$', trigStart);
      const restoreTriggerSql = trigStart >= 0 && trigEnd >= 0 ? sqlText.slice(trigStart, trigEnd + 4) : null;

      await pool.query('DROP TRIGGER IF EXISTS courts_update_guard');
      try {
        await pool.execute(
          `UPDATE courts c JOIN sport_types s ON s.id = c.sport_type_id
           SET c.facility_id = ?
           WHERE c.facility_id = ? AND s.name = 'Pickleball'`,
          [hcPk.id, hc.id]
        );
        await pool.execute(
          `UPDATE courts c JOIN sport_types s ON s.id = c.sport_type_id
           SET c.facility_id = ?
           WHERE c.facility_id = ? AND s.name = 'Bóng đá mini 5 người'`,
          [tkBd.id, tk.id]
        );
        await pool.execute(
          `UPDATE technical_tickets t JOIN courts c ON c.id = t.court_id
           SET t.facility_id = c.facility_id
           WHERE t.facility_id <> c.facility_id`
        );
      } finally {
        if (restoreTriggerSql) {
          await pool.query(restoreTriggerSql);
        }
      }
      logger.info('Migrated 5 Da Nang clubs into 5 independent facilities (1 club = 1 facility)');
    }

    // 4. Copy F&B inventory to newly separated clubs if empty, and assign staff@n01sport.vn to DN_HAICHAU_PK too so cashier can sell across 2 venues
    for (const targetId of [hcPk.id, tkBd.id]) {
      const [[invCount]] = await pool.execute('SELECT COUNT(*) AS cnt FROM facility_inventory WHERE facility_id = ?', [targetId]);
      if (Number(invCount?.cnt || 0) === 0) {
        await pool.execute(
          `INSERT INTO facility_inventory (facility_id, product_id, unit_price, on_hand, is_active)
           SELECT ?, product_id, unit_price, on_hand, is_active
           FROM facility_inventory WHERE facility_id = ?`,
          [targetId, hc.id]
        ).catch(() => {});
      }
    }

    const [[staffUser]] = await pool.execute(`SELECT id FROM users WHERE email = 'staff@n01sport.vn' LIMIT 1`);
    const [[mgrUser]] = await pool.execute(`SELECT id FROM users WHERE email = 'manager@n01sport.vn' LIMIT 1`);
    const [[admUser]] = await pool.execute(`SELECT id FROM users WHERE email = 'admin@n01sport.vn' LIMIT 1`);
    const [[staffRole]] = await pool.execute(`SELECT id FROM roles WHERE code = 'STAFF' LIMIT 1`);
    const [[mgrRole]] = await pool.execute(`SELECT id FROM roles WHERE code = 'FACILITY_MANAGER' LIMIT 1`);

    // 5. Grant manager@n01sport.vn FACILITY_MANAGER across all active facilities that don't have another manager yet
    if (mgrUser && admUser && mgrRole) {
      const [[mgrEmp]] = await pool.execute('SELECT id FROM employees WHERE user_id = ? LIMIT 1', [mgrUser.id]);
      if (mgrEmp) {
        const [allFacs] = await pool.execute(`SELECT id, code, name FROM facilities WHERE status = 'ACTIVE' AND code <> 'DEMO_DN'`);
        for (const fac of allFacs) {
          let [[mgrAssign]] = await pool.execute(
            `SELECT id, employee_id FROM facility_manager_assignments WHERE facility_id = ? AND ends_at IS NULL LIMIT 1`,
            [fac.id]
          );
          if (!mgrAssign) {
            const [res] = await pool.execute(
              `INSERT INTO facility_manager_assignments (facility_id, employee_id, appointed_by, decision_ref, starts_at)
               VALUES (?, ?, ?, ?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY))`,
              [fac.id, mgrEmp.id, owner.id, `QD-BN-2026-${fac.code}`]
            );
            mgrAssign = { id: res.insertId, employee_id: mgrEmp.id };
          }
          if (Number(mgrAssign.employee_id) === Number(mgrEmp.id)) {
            const [[mgrGrant]] = await pool.execute(
              `SELECT id FROM user_role_grants
               WHERE user_id = ? AND role_id = ? AND facility_id = ? AND revoked_at IS NULL LIMIT 1`,
              [mgrUser.id, mgrRole.id, fac.id]
            );
            if (!mgrGrant) {
              await pool.execute(
                `INSERT INTO user_role_grants (user_id, role_id, facility_id, manager_assignment_id, granted_by, granted_at, reason)
                 VALUES (?, ?, ?, ?, ?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 15 DAY), ?)`,
                [mgrUser.id, mgrRole.id, fac.id, mgrAssign.id, admUser.id, `Bổ nhiệm Quản lý cơ sở ${fac.name}`]
              );
            }
          }
        }
      }
    }

    if (staffUser && mgrUser && admUser && staffRole) {
      const [[staffEmp]] = await pool.execute('SELECT id FROM employees WHERE user_id = ? LIMIT 1', [staffUser.id]);
      if (staffEmp) {
        let [[pkAssign]] = await pool.execute(
          `SELECT id FROM facility_staff_assignments
           WHERE facility_id = ? AND employee_id = ? AND position_code = 'RECEPTIONIST' AND ends_at IS NULL LIMIT 1`,
          [hcPk.id, staffEmp.id]
        );
        if (!pkAssign) {
          const [res] = await pool.execute(
            `INSERT INTO facility_staff_assignments (facility_id, employee_id, assigned_by, position_code, starts_at)
             VALUES (?, ?, ?, 'RECEPTIONIST', DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 7 DAY))`,
            [hcPk.id, staffEmp.id, mgrUser.id]
          );
          pkAssign = { id: res.insertId };
        }
        const [[pkGrant]] = await pool.execute(
          `SELECT id FROM user_role_grants
           WHERE user_id = ? AND role_id = ? AND facility_id = ? AND revoked_at IS NULL LIMIT 1`,
          [staffUser.id, staffRole.id, hcPk.id]
        );
        if (!pkGrant) {
          await pool.execute(
            `INSERT INTO user_role_grants (user_id, role_id, facility_id, staff_assignment_id, granted_by, granted_at, reason)
             VALUES (?, ?, ?, ?, ?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 1 DAY), 'Phân công quầy lễ tân kiêm Hàn River Pickleball Club')`,
            [staffUser.id, staffRole.id, hcPk.id, pkAssign.id, admUser.id]
          );
        }
      }
    }
  } catch (err) {
    logger.warn('Could not split 5 club facilities:', err.message);
  }
}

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
  await ensureFiveClubFacilities();
  try {
    const [[fac]] = await pool.execute(`SELECT id FROM facilities WHERE code = 'DN_HAICHAU' LIMIT 1`);
    const [[mgr]] = await pool.execute(`SELECT id FROM users WHERE email = 'manager@n01sport.vn' LIMIT 1`);
    const [[adm]] = await pool.execute(`SELECT id FROM users WHERE email = 'admin@n01sport.vn' LIMIT 1`);
    const [[staffRole]] = await pool.execute(`SELECT id FROM roles WHERE code = 'STAFF' LIMIT 1`);
    const [[ownerRole]] = await pool.execute(`SELECT id FROM roles WHERE code = 'OWNER' LIMIT 1`);
    const [[court]] = await pool.execute(
      `SELECT id FROM courts WHERE facility_id = ? AND status = 'ACTIVE' ORDER BY id ASC LIMIT 1`,
      [fac ? fac.id : 0]
    );
    if (!fac || !mgr || !adm || !staffRole || !court) return;

    const passwordHash = hashPassword('Password123!');

    // Ensure upgraded system-wide manager (OWNER) account: quanly@n01sport.vn
    if (ownerRole) {
      let [[qlUser]] = await pool.execute(`SELECT id FROM users WHERE email = 'quanly@n01sport.vn' LIMIT 1`);
      if (!qlUser) {
        const [res] = await pool.execute(
          `INSERT INTO users (email, phone, full_name, password_hash, status)
           VALUES ('quanly@n01sport.vn', '0905000009', 'Quản Lý Nâng Cấp (Owner)', ?, 'ACTIVE')`,
          [passwordHash]
        );
        qlUser = { id: res.insertId };
      }
      const [[qlGrant]] = await pool.execute(
        `SELECT id FROM user_role_grants
         WHERE user_id = ? AND role_id = ? AND revoked_at IS NULL LIMIT 1`,
        [qlUser.id, ownerRole.id]
      );
      if (!qlGrant) {
        await pool.execute(
          `INSERT INTO user_role_grants (user_id, role_id, facility_id, granted_by, granted_at, reason)
           VALUES (?, ?, NULL, ?, DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 1 DAY), 'Tài khoản Quản lý nâng cấp toàn hệ thống')`,
          [qlUser.id, ownerRole.id, adm.id]
        );
      }
    }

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
