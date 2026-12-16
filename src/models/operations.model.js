const pool = require('../config/database');
const facilityModel = require('./facility.model');
const { httpError } = require('../utils/booking-time');

function toUtcSql(value) {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) throw httpError(422, 'Thời gian không hợp lệ.');
  return d.toISOString().slice(0, 19).replace('T', ' ');
}

function parseVnLocalToUtcSql(raw) {
  if (!raw || typeof raw !== 'string') throw httpError(422, 'Vui lòng chọn thời gian hợp lệ.');
  const trimmed = raw.trim();
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(trimmed) ? `${trimmed}:00+07:00` : trimmed;
  return toUtcSql(normalized);
}

function getScope(user) {
  const isOwner = facilityModel.hasGlobalOwnerAccess(user);
  const managedIds = facilityModel.getManagedFacilityIds(user);
  const isManager = isOwner || managedIds.length > 0;
  return { isOwner, isManager, managedIds };
}

async function listTechnicalBoard(user) {
  const { isOwner, isManager, managedIds } = getScope(user);
  let where = 'e.user_id = ?';
  let params = [user.id];

  if (isOwner) {
    where = '1 = 1';
    params = [];
  } else if (isManager) {
    where = `t.facility_id IN (${managedIds.map(() => '?').join(',')})`;
    params = [...managedIds];
  }

  const [assignments] = await pool.execute(
    `SELECT ta.id, ta.ticket_id, ta.staff_assignment_id, ta.assigned_at, ta.due_at,
            ta.accepted_at, ta.closed_at,
            t.facility_id, t.court_id, t.priority, t.description, t.status AS ticket_status,
            f.name AS facility_name, c.name AS court_name,
            u.full_name AS assignee_name, u.id AS assignee_user_id,
            ru.full_name AS reporter_name
     FROM technical_assignments ta
     JOIN technical_tickets t ON t.id = ta.ticket_id
     JOIN facilities f ON f.id = t.facility_id
     LEFT JOIN courts c ON c.id = t.court_id
     JOIN facility_staff_assignments fsa ON fsa.id = ta.staff_assignment_id
     JOIN employees e ON e.id = fsa.employee_id
     JOIN users u ON u.id = e.user_id
     JOIN users ru ON ru.id = t.reported_by
     WHERE ${where}
     ORDER BY (ta.closed_at IS NULL) DESC, ta.due_at ASC, ta.id DESC
     LIMIT 60`,
    params
  );

  const assignmentIds = assignments.map((a) => a.id);
  const updatesByAssignment = {};
  const maintByAssignment = {};

  if (assignmentIds.length > 0) {
    const placeholders = assignmentIds.map(() => '?').join(',');
    const [[updates], [maintRows]] = await Promise.all([
      pool.execute(
        `SELECT id, assignment_id, update_type, details, evidence_ref, created_at
         FROM technical_updates
         WHERE assignment_id IN (${placeholders})
         ORDER BY created_at DESC, id DESC`,
        assignmentIds
      ),
      pool.execute(
        `SELECT id, assignment_id, details, starts_at, ends_at, status, created_at, decided_at
         FROM maintenance_requests
         WHERE assignment_id IN (${placeholders})
         ORDER BY created_at DESC, id DESC`,
        assignmentIds
      )
    ]);

    for (const u of updates) {
      if (!updatesByAssignment[u.assignment_id]) updatesByAssignment[u.assignment_id] = [];
      updatesByAssignment[u.assignment_id].push(u);
    }
    for (const m of maintRows) {
      if (!maintByAssignment[m.assignment_id]) maintByAssignment[m.assignment_id] = [];
      maintByAssignment[m.assignment_id].push(m);
    }
  }

  const [shifts] = await pool.execute(
    `SELECT sh.id, sh.starts_at, sh.ends_at, f.name AS facility_name
     FROM staff_shifts sh
     JOIN facility_staff_assignments fsa ON fsa.id = sh.staff_assignment_id
     JOIN employees e ON e.id = fsa.employee_id
     JOIN facilities f ON f.id = fsa.facility_id
     WHERE e.user_id = ? AND fsa.position_code = 'TECHNICAL'
     ORDER BY sh.starts_at DESC
     LIMIT 10`,
    [user.id]
  );

  return { assignments, updatesByAssignment, maintByAssignment, shifts };
}

async function verifyTechnicalAssignmentAccess(user, assignmentId) {
  const { isOwner, isManager, managedIds } = getScope(user);
  const [[row]] = await pool.execute(
    `SELECT ta.id, ta.ticket_id, ta.accepted_at, ta.closed_at,
            t.facility_id, t.court_id, e.user_id AS assignee_user_id
     FROM technical_assignments ta
     JOIN technical_tickets t ON t.id = ta.ticket_id
     JOIN facility_staff_assignments fsa ON fsa.id = ta.staff_assignment_id
     JOIN employees e ON e.id = fsa.employee_id
     WHERE ta.id = ?
     LIMIT 1`,
    [assignmentId]
  );
  if (!row) throw httpError(404, 'Không tìm thấy nhiệm vụ kỹ thuật.');
  const allowed = isOwner
    || (isManager && managedIds.includes(Number(row.facility_id)))
    || Number(row.assignee_user_id) === Number(user.id);
  if (!allowed) throw httpError(403, 'Bạn không có quyền thao tác nhiệm vụ kỹ thuật này.');
  return row;
}

async function acceptTechnicalAssignment(user, assignmentId) {
  const row = await verifyTechnicalAssignmentAccess(user, assignmentId);
  if (row.closed_at) throw httpError(409, 'Nhiệm vụ này đã được đóng.');
  if (!row.accepted_at) {
    await pool.execute(
      `UPDATE technical_assignments SET accepted_at = UTC_TIMESTAMP(6) WHERE id = ? AND accepted_at IS NULL`,
      [assignmentId]
    );
    await pool.execute(
      `UPDATE technical_tickets SET status = 'IN_PROGRESS' WHERE id = ? AND status IN ('OPEN', 'REOPENED')`,
      [row.ticket_id]
    );
    await pool.execute(
      `INSERT INTO technical_updates (assignment_id, update_type, details)
       VALUES (?, 'INSPECTION', 'Nhân viên kỹ thuật đã tiếp nhận nhiệm vụ và bắt đầu kiểm tra hiện trường.')`,
      [assignmentId]
    );
  }
  return row;
}

async function addTechnicalUpdate(user, assignmentId, { details, evidenceRef }) {
  const row = await verifyTechnicalAssignmentAccess(user, assignmentId);
  if (row.closed_at) throw httpError(409, 'Nhiệm vụ đã đóng, không thể cập nhật thêm.');
  const cleanDetails = typeof details === 'string' ? details.trim() : '';
  if (!cleanDetails || cleanDetails.length > 1000) {
    throw httpError(422, 'Nội dung cập nhật tiến độ bắt buộc và tối đa 1.000 ký tự.');
  }
  const cleanEvidence = typeof evidenceRef === 'string' && evidenceRef.trim() ? evidenceRef.trim().slice(0, 500) : null;
  if (!row.accepted_at) {
    await pool.execute(
      `UPDATE technical_assignments SET accepted_at = UTC_TIMESTAMP(6) WHERE id = ? AND accepted_at IS NULL`,
      [assignmentId]
    );
  }
  await pool.execute(
    `INSERT INTO technical_updates (assignment_id, update_type, details, evidence_ref)
     VALUES (?, 'PROGRESS', ?, ?)`,
    [assignmentId, cleanDetails, cleanEvidence]
  );
  return row;
}

async function createMaintenanceRequest(user, assignmentId, { details, startsAt, endsAt }) {
  const row = await verifyTechnicalAssignmentAccess(user, assignmentId);
  if (row.closed_at) throw httpError(409, 'Nhiệm vụ đã đóng, không thể đề xuất khóa sân.');
  const cleanDetails = typeof details === 'string' ? details.trim() : '';
  if (!cleanDetails || cleanDetails.length > 1000) {
    throw httpError(422, 'Lý do đề xuất bảo trì bắt buộc và tối đa 1.000 ký tự.');
  }
  const startSql = parseVnLocalToUtcSql(startsAt);
  const endSql = parseVnLocalToUtcSql(endsAt);
  if (startSql >= endSql) {
    throw httpError(422, 'Thời gian kết thúc bảo trì phải sau thời gian bắt đầu.');
  }
  const [result] = await pool.execute(
    `INSERT INTO maintenance_requests (assignment_id, details, starts_at, ends_at, status)
     VALUES (?, ?, ?, ?, 'PENDING')`,
    [assignmentId, cleanDetails, startSql, endSql]
  );
  return { id: result.insertId };
}

async function closeTechnicalAssignment(user, assignmentId, details) {
  const row = await verifyTechnicalAssignmentAccess(user, assignmentId);
  if (row.closed_at) throw httpError(409, 'Nhiệm vụ này đã đóng trước đó.');
  const cleanDetails = typeof details === 'string' && details.trim()
    ? details.trim().slice(0, 1000)
    : 'Đã khắc phục xong sự cố và bàn giao hoạt động bình thường.';

  await pool.execute(
    `UPDATE technical_assignments
     SET accepted_at = COALESCE(accepted_at, UTC_TIMESTAMP(6)),
         closed_at = UTC_TIMESTAMP(6)
     WHERE id = ?`,
    [assignmentId]
  );
  await pool.execute(
    `INSERT INTO technical_updates (assignment_id, update_type, details)
     VALUES (?, 'RESOLVED', ?)`,
    [assignmentId, cleanDetails]
  );
  await pool.execute(
    `UPDATE technical_tickets
     SET status = 'CLOSED', resolved_by = ?, resolved_at = UTC_TIMESTAMP(6)
     WHERE id = ?`,
    [user.id, row.ticket_id]
  );
  return row;
}

async function listCleaningBoard(user) {
  const { isOwner, isManager, managedIds } = getScope(user);
  let where = 'e.user_id = ?';
  let params = [user.id];

  if (isOwner) {
    where = '1 = 1';
    params = [];
  } else if (isManager) {
    where = `fsa.facility_id IN (${managedIds.map(() => '?').join(',')})`;
    params = [...managedIds];
  }

  const [tasks] = await pool.execute(
    `SELECT ct.id, ct.shift_id, ct.court_id, ct.area_label, ct.details, ct.priority,
            ct.assigned_at, ct.scheduled_at, ct.accepted_at, ct.started_at, ct.completed_at,
            ct.status, ct.result,
            c.name AS court_name, f.id AS facility_id, f.name AS facility_name,
            sh.starts_at AS shift_starts_at, sh.ends_at AS shift_ends_at,
            u.full_name AS cleaner_name, u.id AS cleaner_user_id
     FROM cleaning_tasks ct
     JOIN staff_shifts sh ON sh.id = ct.shift_id
     JOIN facility_staff_assignments fsa ON fsa.id = sh.staff_assignment_id
     JOIN employees e ON e.id = fsa.employee_id
     JOIN users u ON u.id = e.user_id
     JOIN facilities f ON f.id = fsa.facility_id
     LEFT JOIN courts c ON c.id = ct.court_id
     WHERE ${where}
     ORDER BY FIELD(ct.status, 'IN_PROGRESS', 'ACCEPTED', 'ASSIGNED', 'COMPLETED', 'CANCELLED'),
              ct.scheduled_at ASC, ct.id DESC
     LIMIT 60`,
    params
  );

  const [shifts] = await pool.execute(
    `SELECT sh.id, sh.starts_at, sh.ends_at, f.id AS facility_id, f.name AS facility_name
     FROM staff_shifts sh
     JOIN facility_staff_assignments fsa ON fsa.id = sh.staff_assignment_id
     JOIN employees e ON e.id = fsa.employee_id
     JOIN facilities f ON f.id = fsa.facility_id
     WHERE e.user_id = ? AND fsa.position_code = 'CLEANING'
     ORDER BY sh.starts_at DESC
     LIMIT 10`,
    [user.id]
  );

  const facilityIds = [...new Set([
    ...shifts.map((s) => Number(s.facility_id)),
    ...tasks.map((t) => Number(t.facility_id)),
    ...managedIds
  ])].filter(Boolean);

  let courts = [];
  if (isOwner) {
    const [rows] = await pool.execute(
      `SELECT c.id, c.name, c.facility_id, f.name AS facility_name
       FROM courts c JOIN facilities f ON f.id = c.facility_id
       WHERE c.status = 'ACTIVE' AND f.status = 'ACTIVE' AND f.code <> 'DEMO_DN'
       ORDER BY f.id, c.id`
    );
    courts = rows;
  } else if (facilityIds.length > 0) {
    const [rows] = await pool.execute(
      `SELECT c.id, c.name, c.facility_id, f.name AS facility_name
       FROM courts c JOIN facilities f ON f.id = c.facility_id
       WHERE c.facility_id IN (${facilityIds.map(() => '?').join(',')}) AND c.status = 'ACTIVE'
       ORDER BY f.id, c.id`,
      facilityIds
    );
    courts = rows;
  }

  return { tasks, shifts, courts };
}

async function advanceCleaningTask(user, taskId, { nextStatus, result }) {
  const allowedStatuses = ['ACCEPTED', 'IN_PROGRESS', 'COMPLETED'];
  if (!allowedStatuses.includes(nextStatus)) {
    throw httpError(422, 'Trạng thái công việc vệ sinh không hợp lệ.');
  }
  const { isOwner, isManager, managedIds } = getScope(user);
  const [[task]] = await pool.execute(
    `SELECT ct.id, ct.status, ct.accepted_at, ct.started_at, ct.completed_at,
            fsa.facility_id, e.user_id AS cleaner_user_id
     FROM cleaning_tasks ct
     JOIN staff_shifts sh ON sh.id = ct.shift_id
     JOIN facility_staff_assignments fsa ON fsa.id = sh.staff_assignment_id
     JOIN employees e ON e.id = fsa.employee_id
     WHERE ct.id = ?
     LIMIT 1`,
    [taskId]
  );
  if (!task) throw httpError(404, 'Không tìm thấy công việc vệ sinh.');
  const permitted = isOwner
    || (isManager && managedIds.includes(Number(task.facility_id)))
    || Number(task.cleaner_user_id) === Number(user.id);
  if (!permitted) throw httpError(403, 'Bạn không có quyền cập nhật công việc vệ sinh này.');
  if (['COMPLETED', 'CANCELLED'].includes(task.status)) {
    throw httpError(409, 'Công việc vệ sinh này đã kết thúc.');
  }

  if (nextStatus === 'ACCEPTED') {
    await pool.execute(
      `UPDATE cleaning_tasks
       SET status = 'ACCEPTED', accepted_at = COALESCE(accepted_at, UTC_TIMESTAMP(6))
       WHERE id = ?`,
      [taskId]
    );
  } else if (nextStatus === 'IN_PROGRESS') {
    await pool.execute(
      `UPDATE cleaning_tasks
       SET status = 'IN_PROGRESS',
           accepted_at = COALESCE(accepted_at, UTC_TIMESTAMP(6)),
           started_at = COALESCE(started_at, UTC_TIMESTAMP(6))
       WHERE id = ?`,
      [taskId]
    );
  } else if (nextStatus === 'COMPLETED') {
    const cleanResult = typeof result === 'string' && result.trim()
      ? result.trim().slice(0, 1000)
      : 'Đã vệ sinh sạch sẽ theo tiêu chuẩn.';
    await pool.execute(
      `UPDATE cleaning_tasks
       SET status = 'COMPLETED',
           accepted_at = COALESCE(accepted_at, UTC_TIMESTAMP(6)),
           started_at = COALESCE(started_at, UTC_TIMESTAMP(6)),
           completed_at = UTC_TIMESTAMP(6),
           result = ?
       WHERE id = ?`,
      [cleanResult, taskId]
    );
  }
  return task;
}

async function reportIncidentFromCleaning(user, { courtId, priority, description }) {
  const cleanDesc = typeof description === 'string' ? description.trim() : '';
  if (!cleanDesc || cleanDesc.length > 1000) {
    throw httpError(422, 'Mô tả sự cố bắt buộc và tối đa 1.000 ký tự.');
  }
  const cleanPriority = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority) ? priority : 'HIGH';
  const [[court]] = await pool.execute(
    `SELECT id, facility_id FROM courts WHERE id = ? AND status = 'ACTIVE' LIMIT 1`,
    [courtId]
  );
  if (!court) throw httpError(404, 'Không tìm thấy sân hợp lệ để báo sự cố.');

  const [result] = await pool.execute(
    `INSERT INTO technical_tickets (facility_id, court_id, reported_by, priority, description, status)
     VALUES (?, ?, ?, ?, ?, 'OPEN')`,
    [court.facility_id, court.id, user.id, cleanPriority, `[NV Vệ sinh báo cáo] ${cleanDesc}`]
  );
  return { id: result.insertId };
}

async function listManagerOperations(user) {
  const { isOwner, managedIds } = getScope(user);
  if (!isOwner && !managedIds.length) {
    return { openTickets: [], techStaff: [], maintRequests: [], cleaningShifts: [], courts: [], cleaningTasks: [] };
  }
  const facFilter = isOwner ? '1 = 1' : `f.id IN (${managedIds.map(() => '?').join(',')})`;
  const facParams = isOwner ? [] : [...managedIds];

  const [[openTickets], [techStaff], [maintRequests], [cleaningShifts], [courts], [cleaningTasks]] = await Promise.all([
    pool.execute(
      `SELECT t.id, t.facility_id, t.court_id, t.priority, t.description, t.status, t.created_at,
              f.name AS facility_name, c.name AS court_name,
              (SELECT COUNT(*) FROM technical_assignments ta WHERE ta.ticket_id = t.id AND ta.closed_at IS NULL) AS active_assignments
       FROM technical_tickets t
       JOIN facilities f ON f.id = t.facility_id
       LEFT JOIN courts c ON c.id = t.court_id
       WHERE ${facFilter} AND t.status IN ('OPEN', 'IN_PROGRESS', 'REOPENED')
       ORDER BY t.created_at DESC LIMIT 40`,
      facParams
    ),
    pool.execute(
      `SELECT fsa.id AS staff_assignment_id, fsa.facility_id, f.name AS facility_name, u.full_name, u.email
       FROM facility_staff_assignments fsa
       JOIN employees e ON e.id = fsa.employee_id
       JOIN users u ON u.id = e.user_id
       JOIN facilities f ON f.id = fsa.facility_id
       WHERE ${facFilter} AND fsa.position_code = 'TECHNICAL'
         AND fsa.starts_at <= UTC_TIMESTAMP(6) AND (fsa.ends_at IS NULL OR fsa.ends_at > UTC_TIMESTAMP(6))
       ORDER BY f.id, u.full_name`,
      facParams
    ),
    pool.execute(
      `SELECT mr.id, mr.assignment_id, mr.details, mr.starts_at, mr.ends_at, mr.status, mr.created_at,
              t.id AS ticket_id, t.facility_id, t.court_id, f.name AS facility_name, c.name AS court_name,
              u.full_name AS tech_name
       FROM maintenance_requests mr
       JOIN technical_assignments ta ON ta.id = mr.assignment_id
       JOIN technical_tickets t ON t.id = ta.ticket_id
       JOIN facilities f ON f.id = t.facility_id
       LEFT JOIN courts c ON c.id = t.court_id
       JOIN facility_staff_assignments fsa ON fsa.id = ta.staff_assignment_id
       JOIN employees e ON e.id = fsa.employee_id
       JOIN users u ON u.id = e.user_id
       WHERE ${facFilter}
       ORDER BY (mr.status = 'PENDING') DESC, mr.created_at DESC
       LIMIT 40`,
      facParams
    ),
    pool.execute(
      `SELECT sh.id AS shift_id, sh.starts_at, sh.ends_at, f.id AS facility_id, f.name AS facility_name, u.full_name
       FROM staff_shifts sh
       JOIN facility_staff_assignments fsa ON fsa.id = sh.staff_assignment_id
       JOIN employees e ON e.id = fsa.employee_id
       JOIN users u ON u.id = e.user_id
       JOIN facilities f ON f.id = fsa.facility_id
       WHERE ${facFilter} AND fsa.position_code = 'CLEANING' AND sh.ends_at > UTC_TIMESTAMP(6)
       ORDER BY sh.starts_at ASC LIMIT 40`,
      facParams
    ),
    pool.execute(
      `SELECT c.id, c.name, c.facility_id, f.name AS facility_name
       FROM courts c JOIN facilities f ON f.id = c.facility_id
       WHERE ${facFilter} AND c.status = 'ACTIVE' AND f.code <> 'DEMO_DN'
       ORDER BY f.id, c.id`,
      facParams
    ),
    pool.execute(
      `SELECT ct.id, ct.status, ct.priority, ct.area_label, ct.details, ct.scheduled_at, ct.result,
              c.name AS court_name, f.name AS facility_name, u.full_name AS cleaner_name
       FROM cleaning_tasks ct
       JOIN staff_shifts sh ON sh.id = ct.shift_id
       JOIN facility_staff_assignments fsa ON fsa.id = sh.staff_assignment_id
       JOIN employees e ON e.id = fsa.employee_id
       JOIN users u ON u.id = e.user_id
       JOIN facilities f ON f.id = fsa.facility_id
       LEFT JOIN courts c ON c.id = ct.court_id
       WHERE ${facFilter}
       ORDER BY ct.assigned_at DESC LIMIT 30`,
      facParams
    )
  ]);

  return { openTickets, techStaff, maintRequests, cleaningShifts, courts, cleaningTasks };
}

async function assignTechnicalTicket(user, { ticketId, staffAssignmentId, dueAt }) {
  const { isOwner, managedIds } = getScope(user);
  const [[ticket]] = await pool.execute(`SELECT id, facility_id FROM technical_tickets WHERE id = ? LIMIT 1`, [ticketId]);
  if (!ticket) throw httpError(404, 'Không tìm thấy phiếu sự cố.');
  if (!isOwner && !managedIds.includes(Number(ticket.facility_id))) {
    throw httpError(403, 'Bạn không có quyền giao việc tại cơ sở này.');
  }
  const dueSql = parseVnLocalToUtcSql(dueAt);
  const [result] = await pool.execute(
    `INSERT INTO technical_assignments (ticket_id, staff_assignment_id, assigned_by, assigned_at, due_at)
     VALUES (?, ?, ?, UTC_TIMESTAMP(6), ?)`,
    [ticketId, staffAssignmentId, user.id, dueSql]
  );
  return { id: result.insertId };
}

async function decideMaintenanceRequest(user, requestId, { approved }) {
  const { isOwner, managedIds } = getScope(user);
  const [[reqRow]] = await pool.execute(
    `SELECT mr.id, mr.status, mr.starts_at, mr.ends_at, mr.details,
            t.facility_id, t.court_id
     FROM maintenance_requests mr
     JOIN technical_assignments ta ON ta.id = mr.assignment_id
     JOIN technical_tickets t ON t.id = ta.ticket_id
     WHERE mr.id = ? LIMIT 1`,
    [requestId]
  );
  if (!reqRow) throw httpError(404, 'Không tìm thấy đề xuất bảo trì.');
  if (!isOwner && !managedIds.includes(Number(reqRow.facility_id))) {
    throw httpError(403, 'Bạn không có quyền duyệt đề xuất tại cơ sở này.');
  }
  if (reqRow.status !== 'PENDING') throw httpError(409, 'Đề xuất này đã được xử lý.');

  const nextStatus = approved ? 'APPROVED' : 'REJECTED';
  await pool.execute(
    `UPDATE maintenance_requests
     SET status = ?, decided_by = ?, decided_at = UTC_TIMESTAMP(6)
     WHERE id = ? AND status = 'PENDING'`,
    [nextStatus, user.id, requestId]
  );

  if (approved && reqRow.court_id) {
    await pool.execute(
      `INSERT INTO court_blocks (court_id, maintenance_id, created_by, starts_at, ends_at, reason)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [reqRow.court_id, reqRow.id, user.id, toUtcSql(reqRow.starts_at), toUtcSql(reqRow.ends_at), reqRow.details]
    );
  }
  return { status: nextStatus };
}

async function createCleaningTask(user, { shiftId, courtId, areaLabel, details, priority, scheduledAt }) {
  const { isOwner, managedIds } = getScope(user);
  const [[shift]] = await pool.execute(
    `SELECT sh.id, sh.starts_at, sh.ends_at, fsa.facility_id, fsa.position_code
     FROM staff_shifts sh
     JOIN facility_staff_assignments fsa ON fsa.id = sh.staff_assignment_id
     WHERE sh.id = ? LIMIT 1`,
    [shiftId]
  );
  if (!shift || shift.position_code !== 'CLEANING') {
    throw httpError(404, 'Không tìm thấy ca làm hợp lệ của nhân viên vệ sinh.');
  }
  if (!isOwner && !managedIds.includes(Number(shift.facility_id))) {
    throw httpError(403, 'Bạn không có quyền giao việc vệ sinh tại cơ sở này.');
  }
  const cleanDetails = typeof details === 'string' ? details.trim() : '';
  const cleanArea = typeof areaLabel === 'string' && areaLabel.trim() ? areaLabel.trim().slice(0, 160) : null;
  const parsedCourtId = courtId ? Number(courtId) : null;
  if (!parsedCourtId && !cleanArea) {
    throw httpError(422, 'Vui lòng chọn sân hoặc nhập tên khu vực cần vệ sinh.');
  }
  if (!cleanDetails || cleanDetails.length > 1000) {
    throw httpError(422, 'Nội dung công việc vệ sinh bắt buộc và tối đa 1.000 ký tự.');
  }
  const cleanPriority = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'].includes(priority) ? priority : 'MEDIUM';
  const schedSql = scheduledAt ? parseVnLocalToUtcSql(scheduledAt) : toUtcSql(shift.starts_at);

  const [result] = await pool.execute(
    `INSERT INTO cleaning_tasks (shift_id, court_id, assigned_by, area_label, details, priority, scheduled_at, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'ASSIGNED')`,
    [shift.id, parsedCourtId, user.id, cleanArea, cleanDetails, cleanPriority, schedSql]
  );
  return { id: result.insertId };
}

module.exports = {
  listTechnicalBoard,
  acceptTechnicalAssignment,
  addTechnicalUpdate,
  createMaintenanceRequest,
  closeTechnicalAssignment,
  listCleaningBoard,
  advanceCleaningTask,
  reportIncidentFromCleaning,
  listManagerOperations,
  assignTechnicalTicket,
  decideMaintenanceRequest,
  createCleaningTask
};
