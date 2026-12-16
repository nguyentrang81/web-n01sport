const employeeModel = require('../models/employee.model');
const facilityModel = require('../models/facility.model');
const { conflict } = require('../services/booking.service');
const { id, httpError } = require('../utils/booking-time');

function parseVnLocalDateTime(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(trimmed);
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}:00+07:00`);
  return Number.isNaN(+date) ? null : date;
}

function validateCreateBody(body = {}) {
  const errors = {};
  const facilityId = Number(body.facility_id);
  const employeeCode = String(body.employee_code || '').trim().toUpperCase();
  const fullName = String(body.full_name || '').trim();
  const phone = String(body.phone || '').trim();
  const linkEmail = String(body.link_email || '').trim().toLowerCase();
  const rawPos = String(body.position_code || '').trim().toUpperCase();
  const allowedPositions = ['', 'RECEPTIONIST', 'TECHNICAL', 'CLEANING', 'FACILITY_MANAGER'];
  const positionCode = allowedPositions.includes(rawPos) ? rawPos : null;

  if (!Number.isSafeInteger(facilityId) || facilityId < 1) {
    errors.facility_id = 'Vui lòng chọn cơ sở quản lý hợp lệ.';
  }
  if (!/^[A-Z0-9_-]{3,40}$/.test(employeeCode)) {
    errors.employee_code = 'Mã nhân viên gồm 3–40 ký tự chữ in hoa, số, gạch ngang hoặc gạch dưới.';
  }
  if (fullName.length < 2 || fullName.length > 150) {
    errors.full_name = 'Họ tên nhân viên phải từ 2 đến 150 ký tự.';
  }
  if (phone && !/^[0-9+\-\s]{8,20}$/.test(phone)) {
    errors.phone = 'Số điện thoại không hợp lệ (8–20 ký tự số).';
  }
  if (linkEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(linkEmail)) {
    errors.link_email = 'Định dạng email tài khoản liên kết không hợp lệ.';
  }
  if (positionCode === null) {
    errors.position_code = 'Vị trí phân quyền không hợp lệ.';
  }
  if (positionCode === 'FACILITY_MANAGER' && !linkEmail) {
    errors.link_email = 'Bổ nhiệm Quản lý cơ sở yêu cầu nhập Email tài khoản đang hoạt động để cấp quyền.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      facilityId,
      employeeCode,
      fullName,
      phone: phone || null,
      linkEmail,
      positionCode: positionCode || ''
    }
  };
}

async function index(req, res) {
  const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
  const facilityId = req.query.facilityId ? id(req.query.facilityId) : null;
  const position = ['RECEPTIONIST', 'TECHNICAL', 'CLEANING'].includes(req.query.position) ? req.query.position : '';
  const status = ['ACTIVE', 'INACTIVE'].includes(req.query.status) ? req.query.status : '';
  const data = await employeeModel.listForUser(req.user, { facilityId, q, position, status });

  return res.render('management/employees/index', {
    pageTitle: 'Quản lý nhân viên - N01SPORT',
    ...data,
    filters: { q, facilityId: facilityId || '', position, status }
  });
}

async function createForm(req, res) {
  const facilities = await facilityModel.listAccessibleFacilities(req.user);
  return res.render('management/employees/form', {
    pageTitle: 'Thêm nhân viên mới - N01SPORT',
    facilities,
    errors: {},
    formData: {
      facility_id: facilities[0] ? facilities[0].id : '',
      employee_code: '',
      full_name: '',
      phone: '',
      link_email: '',
      position_code: ''
    }
  });
}

async function store(req, res) {
  const facilities = await facilityModel.listAccessibleFacilities(req.user);
  const { isValid, errors, values } = validateCreateBody(req.body);
  if (!isValid) {
    return res.status(422).render('management/employees/form', {
      pageTitle: 'Thêm nhân viên mới - N01SPORT',
      facilities,
      errors,
      formData: req.body
    });
  }

  try {
    await employeeModel.createEmployee({
      actor: req.user,
      ...values
    });
    const posLabelMap = {
      RECEPTIONIST: 'Nhân viên Lễ tân',
      TECHNICAL: 'Nhân viên Kỹ thuật',
      CLEANING: 'Nhân viên Vệ sinh',
      FACILITY_MANAGER: 'Quản lý cơ sở'
    };
    const posText = values.positionCode ? ` và phân quyền ${posLabelMap[values.positionCode] || values.positionCode}` : '';
    req.setFlash('success', `Đã thêm hồ sơ nhân viên ${values.employeeCode}${posText}.`);
    return res.redirect(303, '/quan-ly/nhan-vien');
  } catch (error) {
    if (error.status === 409 || error.status === 422) {
      return res.status(error.status).render('management/employees/form', {
        pageTitle: 'Thêm nhân viên mới - N01SPORT',
        facilities,
        errors: { general: error.message },
        formData: req.body
      });
    }
    throw conflict(error);
  }
}

async function assign(req, res) {
  const employeeId = id(req.params.id);
  const facilityId = id(req.body.facility_id);
  const rawPos = String(req.body.position_code || 'RECEPTIONIST').trim().toUpperCase();
  const positionCode = ['RECEPTIONIST', 'TECHNICAL', 'CLEANING'].includes(rawPos) ? rawPos : 'RECEPTIONIST';
  const startsRaw = String(req.body.starts_at || '').trim();
  const endsRaw = String(req.body.ends_at || '').trim();

  const startsAt = startsRaw ? parseVnLocalDateTime(startsRaw) : new Date();
  if (!startsAt) {
    throw httpError(422, 'Thời điểm bắt đầu phân công không đúng định dạng.');
  }

  let endsAt = null;
  if (endsRaw) {
    endsAt = parseVnLocalDateTime(endsRaw);
    if (!endsAt) {
      throw httpError(422, 'Thời điểm kết thúc phân công không đúng định dạng.');
    }
    if (endsAt <= startsAt) {
      throw httpError(422, 'Thời điểm kết thúc phân công phải sau thời điểm bắt đầu.');
    }
  }

  try {
    await employeeModel.assignReceptionist({
      actor: req.user,
      employeeId,
      facilityId,
      positionCode,
      startsAt,
      endsAt
    });
    req.setFlash('success', 'Đã phân công nhân viên tại cơ sở thành công.');
    return res.redirect(303, '/quan-ly/nhan-vien');
  } catch (error) {
    throw conflict(error);
  }
}

module.exports = {
  index,
  createForm,
  store,
  assign
};
