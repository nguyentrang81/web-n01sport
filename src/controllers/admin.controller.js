const adminModel = require('../models/admin.model');
const { ROLE_LABELS, USER_STATUS_LABELS } = require('../constants/roles');
const { id } = require('../utils/booking-time');

async function accounts(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
  const rows = await adminModel.listAccounts({ q, status });

  return res.render('admin/accounts/index', {
    pageTitle: 'Quản lý tài khoản - Quản trị N01SPORT',
    accounts: rows,
    filters: { q, status },
    roleLabels: ROLE_LABELS,
    statusLabels: USER_STATUS_LABELS
  });
}

async function toggleAccountStatus(req, res) {
  const targetUserId = id(req.params.id);
  const nextStatus = String(req.body.status || '').trim().toUpperCase();
  const updated = await adminModel.setAccountStatus(req.user.id, targetUserId, nextStatus);

  req.setFlash(
    'success',
    nextStatus === 'LOCKED'
      ? `Đã khóa tài khoản ${updated.full_name} và thu hồi phiên đăng nhập.`
      : `Đã mở khóa tài khoản ${updated.full_name}.`
  );
  return res.redirect(303, '/quan-tri/tai-khoan');
}

async function auditLogs(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim().toUpperCase().slice(0, 60) : '';
  const logs = await adminModel.listAuditLogs({ q, entityType });

  return res.render('admin/audit/index', {
    pageTitle: 'Nhật ký hệ thống - Quản trị N01SPORT',
    logs,
    filters: { q, entityType }
  });
}

module.exports = { accounts, toggleAccountStatus, auditLogs };
