const ROLES = Object.freeze({
  CUSTOMER: 'CUSTOMER',
  COACH: 'COACH',
  OWNER: 'OWNER',
  FACILITY_MANAGER: 'FACILITY_MANAGER',
  STAFF: 'STAFF',
  SYSTEM_ADMIN: 'SYSTEM_ADMIN'
});

const ROLE_LABELS = Object.freeze({
  CUSTOMER: 'Khách hàng',
  COACH: 'Huấn luyện viên',
  OWNER: 'Chủ hệ thống',
  FACILITY_MANAGER: 'Quản lý cơ sở',
  STAFF: 'Nhân viên',
  SYSTEM_ADMIN: 'Quản trị viên hệ thống'
});

const USER_STATUSES = Object.freeze({
  ACTIVE: 'ACTIVE',
  PENDING_VERIFICATION: 'PENDING_VERIFICATION',
  LOCKED: 'LOCKED',
  DISABLED: 'DISABLED'
});

const USER_STATUS_LABELS = Object.freeze({
  ACTIVE: 'Đang hoạt động',
  PENDING_VERIFICATION: 'Chờ xác minh',
  LOCKED: 'Đang tạm khóa',
  DISABLED: 'Đã vô hiệu hóa'
});

module.exports = {
  ROLES,
  ROLE_LABELS,
  USER_STATUSES,
  USER_STATUS_LABELS
};
