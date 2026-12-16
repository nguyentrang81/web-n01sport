const operationsModel = require('../models/operations.model');
const { id } = require('../utils/booking-time');

function handleSqlGuardError(error, req, res, redirectTo) {
  if (error && (error.sqlState === '45000' || error.status === 422 || error.status === 409)) {
    req.setFlash('error', error.status ? error.message : 'Thao tác không hợp lệ theo quy định ca làm hoặc trạng thái.');
    return res.redirect(303, redirectTo);
  }
  throw error;
}

// === TECHNICAL STAFF ===
async function technicalBoard(req, res) {
  const data = await operationsModel.listTechnicalBoard(req.user);
  return res.render('operations/technical', {
    pageTitle: 'Nhiệm vụ kỹ thuật & Bảo trì · N01SPORT',
    ...data
  });
}

async function acceptTechnical(req, res) {
  try {
    await operationsModel.acceptTechnicalAssignment(req.user, id(req.params.id));
    req.setFlash('success', 'Đã tiếp nhận nhiệm vụ kỹ thuật.');
    return res.redirect(303, '/ky-thuat/nhiem-vu');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/ky-thuat/nhiem-vu');
  }
}

async function updateTechnical(req, res) {
  try {
    await operationsModel.addTechnicalUpdate(req.user, id(req.params.id), {
      details: req.body.details,
      evidenceRef: req.body.evidence_ref
    });
    req.setFlash('success', 'Đã lưu cập nhật tiến độ xử lý kỹ thuật.');
    return res.redirect(303, '/ky-thuat/nhiem-vu');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/ky-thuat/nhiem-vu');
  }
}

async function requestMaintenance(req, res) {
  try {
    await operationsModel.createMaintenanceRequest(req.user, id(req.params.id), {
      details: req.body.details,
      startsAt: req.body.starts_at,
      endsAt: req.body.ends_at
    });
    req.setFlash('success', 'Đã gửi đề xuất khóa sân bảo trì lên Quản lý cơ sở.');
    return res.redirect(303, '/ky-thuat/nhiem-vu');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/ky-thuat/nhiem-vu');
  }
}

async function closeTechnical(req, res) {
  try {
    await operationsModel.closeTechnicalAssignment(req.user, id(req.params.id), req.body.details);
    req.setFlash('success', 'Đã hoàn tất và đóng nhiệm vụ kỹ thuật.');
    return res.redirect(303, '/ky-thuat/nhiem-vu');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/ky-thuat/nhiem-vu');
  }
}

// === CLEANING STAFF ===
async function cleaningBoard(req, res) {
  const data = await operationsModel.listCleaningBoard(req.user);
  return res.render('operations/cleaning', {
    pageTitle: 'Công việc vệ sinh theo ca · N01SPORT',
    ...data
  });
}

async function updateCleaningStatus(req, res) {
  try {
    await operationsModel.advanceCleaningTask(req.user, id(req.params.id), {
      nextStatus: req.body.next_status,
      result: req.body.result
    });
    req.setFlash('success', 'Đã cập nhật trạng thái công việc vệ sinh.');
    return res.redirect(303, '/ve-sinh/cong-viec');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/ve-sinh/cong-viec');
  }
}

async function reportIncidentFromCleaning(req, res) {
  try {
    await operationsModel.reportIncidentFromCleaning(req.user, {
      courtId: id(req.body.court_id),
      priority: req.body.priority,
      description: req.body.description
    });
    req.setFlash('success', 'Đã gửi phiếu sự cố phát sinh sang bộ phận Kỹ thuật & Quản lý.');
    return res.redirect(303, '/ve-sinh/cong-viec');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/ve-sinh/cong-viec');
  }
}

// === MANAGER / OWNER DISPATCH & APPROVAL ===
async function managerOperations(req, res) {
  const data = await operationsModel.listManagerOperations(req.user);
  return res.render('management/operations/index', {
    pageTitle: 'Điều phối Kỹ thuật & Vệ sinh · N01SPORT',
    ...data
  });
}

async function assignTechnical(req, res) {
  try {
    await operationsModel.assignTechnicalTicket(req.user, {
      ticketId: id(req.body.ticket_id),
      staffAssignmentId: id(req.body.staff_assignment_id),
      dueAt: req.body.due_at
    });
    req.setFlash('success', 'Đã giao phiếu sự cố cho nhân viên kỹ thuật.');
    return res.redirect(303, '/quan-ly/dieu-phoi');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/quan-ly/dieu-phoi');
  }
}

async function decideMaintenance(req, res) {
  try {
    const approved = req.body.decision === 'APPROVE';
    await operationsModel.decideMaintenanceRequest(req.user, id(req.params.id), { approved });
    req.setFlash('success', approved ? 'Đã duyệt đề xuất khóa sân bảo trì.' : 'Đã từ chối đề xuất bảo trì.');
    return res.redirect(303, '/quan-ly/dieu-phoi');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/quan-ly/dieu-phoi');
  }
}

async function assignCleaning(req, res) {
  try {
    await operationsModel.createCleaningTask(req.user, {
      shiftId: id(req.body.shift_id),
      courtId: req.body.court_id ? id(req.body.court_id) : null,
      areaLabel: req.body.area_label,
      details: req.body.details,
      priority: req.body.priority,
      scheduledAt: req.body.scheduled_at
    });
    req.setFlash('success', 'Đã giao công việc vệ sinh mới theo ca.');
    return res.redirect(303, '/quan-ly/dieu-phoi');
  } catch (error) {
    return handleSqlGuardError(error, req, res, '/quan-ly/dieu-phoi');
  }
}

module.exports = {
  technicalBoard,
  acceptTechnical,
  updateTechnical,
  requestMaintenance,
  closeTechnical,
  cleaningBoard,
  updateCleaningStatus,
  reportIncidentFromCleaning,
  managerOperations,
  assignTechnical,
  decideMaintenance,
  assignCleaning
};
