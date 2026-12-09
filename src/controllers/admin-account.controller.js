const adminModel = require('../models/admin.model');
const { ROLE_LABELS, USER_STATUS_LABELS } = require('../constants/roles');
const { id, httpError } = require('../utils/booking-time');
const {
  validateAdminCreateAccountInput,
  validateAdminRoleActionInput
} = require('../middlewares/validate');

// M-9.1.1 / Danh sách tài khoản hệ thống: GET /quan-tri/tai-khoan
async function index(req, res, next) {
  try {
    const filters = {
      q: typeof req.query.q === 'string' ? req.query.q.trim() : '',
      status: typeof req.query.status === 'string' ? req.query.status.trim() : '',
      roleCode: typeof req.query.roleCode === 'string' ? req.query.roleCode.trim() : '',
      page: req.query.page ? Math.max(1, Number(req.query.page) || 1) : 1
    };

    const data = await adminModel.listAccounts(filters);

    const pageUrl = (pageNum) => {
      const params = new URLSearchParams();
      if (filters.q) params.set('q', filters.q);
      if (filters.status) params.set('status', filters.status);
      if (filters.roleCode) params.set('roleCode', filters.roleCode);
      params.set('page', String(pageNum));
      return `/quan-tri/tai-khoan?${params.toString()}`;
    };

    return res.render('admin/accounts/index', {
      pageTitle: 'Quản lý tài khoản hệ thống - N01SPORT',
      ...data,
      filters,
      roleLabels: ROLE_LABELS,
      statusLabels: USER_STATUS_LABELS,
      pageUrl
    });
  } catch (error) {
    return next(error);
  }
}

// M-9.1.1: GET /quan-tri/tai-khoan/them
async function createForm(req, res, next) {
  try {
    const context = await adminModel.getCreateAccountFormContext();
    return res.render('admin/accounts/form', {
      pageTitle: 'Tạo & Liên kết tài khoản nội bộ - N01SPORT',
      ...context,
      roleLabels: ROLE_LABELS,
      errors: {},
      formData: {
        mode: req.query.mode === 'link' ? 'link' : 'create',
        full_name: '',
        email: '',
        phone: '',
        employee_id: req.query.employeeId || '',
        new_employee_code: '',
        existing_user_id: '',
        initial_role_code: '',
        reason: ''
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-9.1.1: POST /quan-tri/tai-khoan
async function store(req, res, next) {
  try {
    const context = await adminModel.getCreateAccountFormContext();
    const validation = validateAdminCreateAccountInput(req.body);

    const formData = {
      mode: req.body.mode === 'link' ? 'link' : 'create',
      full_name: req.body.full_name || '',
      email: req.body.email || '',
      phone: req.body.phone || '',
      employee_id: req.body.employee_id || '',
      new_employee_code: req.body.new_employee_code || '',
      existing_user_id: req.body.existing_user_id || '',
      initial_role_code: req.body.initial_role_code || '',
      reason: req.body.reason || ''
    };

    if (!validation.isValid) {
      return res.status(422).render('admin/accounts/form', {
        pageTitle: 'Tạo & Liên kết tài khoản nội bộ - N01SPORT',
        ...context,
        roleLabels: ROLE_LABELS,
        errors: validation.errors,
        formData
      });
    }

    try {
      const result = await adminModel.createOrLinkInternalAccount({
        actorId: req.user.id,
        ...validation.values
      });

      if (result.mode === 'link') {
        req.setFlash(
          'success',
          `Đã liên kết tài khoản với hồ sơ nhân viên ${result.linkedEmployeeCode}. Bạn có thể cấp vai trò theo căn cứ phân công/bổ nhiệm bên dưới.`
        );
      } else {
        const empNote = result.linkedEmployeeCode ? ` (gắn mã NV ${result.linkedEmployeeCode})` : '';
        req.setFlash(
          'success',
          `Đã tạo tài khoản nội bộ thành công${empNote}. Tiếp tục kiểm tra và cấp vai trò phù hợp tại đây.`
        );
      }

      return res.redirect(303, `/quan-tri/tai-khoan/${result.userId}/vai-tro`);
    } catch (dbErr) {
      return res.status(dbErr.status || 409).render('admin/accounts/form', {
        pageTitle: 'Tạo & Liên kết tài khoản nội bộ - N01SPORT',
        ...context,
        roleLabels: ROLE_LABELS,
        errors: dbErr.field ? { [dbErr.field]: dbErr.message } : { general: dbErr.message },
        formData
      });
    }
  } catch (error) {
    return next(error);
  }
}

// M-9.1.3: POST /quan-tri/tai-khoan/:id/trang-thai
async function toggleStatus(req, res, next) {
  try {
    const targetUserId = id(req.params.id);
    const nextStatus = String(req.body.status || '').trim().toUpperCase();
    const reason = String(req.body.reason || '').trim();

    try {
      const result = await adminModel.updateAccountStatus({
        actorId: req.user.id,
        targetUserId,
        nextStatus,
        reason
      });

      if (!result.changed) {
        req.setFlash('warning', `Tài khoản "${result.user.full_name}" hiện đã ở trạng thái này.`);
      } else if (nextStatus === 'ACTIVE') {
        req.setFlash('success', `Đã mở khóa tài khoản "${result.user.full_name}" thành công.`);
      } else {
        req.setFlash(
          'success',
          `Đã khóa tài khoản "${result.user.full_name}" và thu hồi toàn bộ phiên đăng nhập đang hoạt động.`
        );
      }
      return res.redirect(303, '/quan-tri/tai-khoan');
    } catch (err) {
      if (err.status && err.status >= 400 && err.status < 500) {
        req.setFlash('error', err.message);
        return res.redirect(303, '/quan-tri/tai-khoan');
      }
      throw err;
    }
  } catch (error) {
    return next(error);
  }
}

// M-9.1.4: GET /quan-tri/tai-khoan/:id/vai-tro
async function roleForm(req, res, next) {
  try {
    const targetUserId = id(req.params.id);
    const context = await adminModel.getUserRoleManagementContext(targetUserId);
    if (!context) {
      throw httpError(404, 'Không tìm thấy tài khoản người dùng.');
    }

    return res.render('admin/accounts/roles', {
      pageTitle: `Phân quyền tài khoản — ${context.targetUser.full_name} | N01SPORT`,
      ...context,
      roleLabels: ROLE_LABELS,
      statusLabels: USER_STATUS_LABELS,
      errors: {},
      formData: {
        role_code: '',
        manager_assignment_id: '',
        staff_assignment_id: '',
        coach_profile_id: '',
        reason: ''
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-9.1.4: POST /quan-tri/tai-khoan/:id/vai-tro
async function manageRole(req, res, next) {
  try {
    const targetUserId = id(req.params.id);
    const context = await adminModel.getUserRoleManagementContext(targetUserId);
    if (!context) {
      throw httpError(404, 'Không tìm thấy tài khoản người dùng.');
    }

    const validation = validateAdminRoleActionInput(req.body);
    const formData = {
      role_code: req.body.role_code || '',
      manager_assignment_id: req.body.manager_assignment_id || '',
      staff_assignment_id: req.body.staff_assignment_id || '',
      coach_profile_id: req.body.coach_profile_id || '',
      reason: req.body.reason || ''
    };

    if (!validation.isValid) {
      return res.status(422).render('admin/accounts/roles', {
        pageTitle: `Phân quyền tài khoản — ${context.targetUser.full_name} | N01SPORT`,
        ...context,
        roleLabels: ROLE_LABELS,
        statusLabels: USER_STATUS_LABELS,
        errors: validation.errors,
        formData
      });
    }

    try {
      if (validation.values.action === 'revoke') {
        const revoked = await adminModel.revokeRoleFromUser({
          actorId: req.user.id,
          targetUserId,
          grantId: validation.values.grantId,
          reason: validation.values.reason
        });
        req.setFlash(
          'success',
          `Đã thu hồi vai trò "${ROLE_LABELS[revoked.role_code] || revoked.role_code}" của tài khoản ${context.targetUser.full_name}.`
        );
      } else {
        await adminModel.grantRoleToUser({
          actorId: req.user.id,
          targetUserId,
          roleCode: validation.values.roleCode,
          managerAssignmentId: validation.values.managerAssignmentId,
          staffAssignmentId: validation.values.staffAssignmentId,
          coachProfileId: validation.values.coachProfileId,
          reason: validation.values.reason
        });
        req.setFlash(
          'success',
          `Đã cấp vai trò "${ROLE_LABELS[validation.values.roleCode] || validation.values.roleCode}" cho tài khoản ${context.targetUser.full_name}.`
        );
      }

      return res.redirect(303, `/quan-tri/tai-khoan/${targetUserId}/vai-tro`);
    } catch (dbErr) {
      return res.status(dbErr.status || 409).render('admin/accounts/roles', {
        pageTitle: `Phân quyền tài khoản — ${context.targetUser.full_name} | N01SPORT`,
        ...context,
        roleLabels: ROLE_LABELS,
        statusLabels: USER_STATUS_LABELS,
        errors: { general: dbErr.message },
        formData
      });
    }
  } catch (error) {
    return next(error);
  }
}

// M-9.4.2: GET /quan-tri/nhat-ky (Read-only Audit Log Viewer)
async function auditIndex(req, res, next) {
  try {
    const filters = {
      q: typeof req.query.q === 'string' ? req.query.q.trim() : '',
      actorId: typeof req.query.actorId === 'string' ? req.query.actorId.trim() : '',
      action: typeof req.query.action === 'string' ? req.query.action.trim() : '',
      entityType: typeof req.query.entityType === 'string' ? req.query.entityType.trim() : '',
      facilityId: typeof req.query.facilityId === 'string' ? req.query.facilityId.trim() : '',
      from: typeof req.query.from === 'string' ? req.query.from.trim() : '',
      to: typeof req.query.to === 'string' ? req.query.to.trim() : '',
      page: req.query.page ? Math.max(1, Number(req.query.page) || 1) : 1
    };

    const data = await adminModel.listAuditLogs(filters);

    const pageUrl = (pageNum) => {
      const params = new URLSearchParams();
      for (const [k, v] of Object.entries(filters)) {
        if (k !== 'page' && v) params.set(k, v);
      }
      params.set('page', String(pageNum));
      return `/quan-tri/nhat-ky?${params.toString()}`;
    };

    return res.render('admin/audit/index', {
      pageTitle: 'Nhật ký thao tác hệ thống - N01SPORT',
      ...data,
      filters,
      pageUrl
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  index,
  createForm,
  store,
  toggleStatus,
  roleForm,
  manageRole,
  auditIndex
};
