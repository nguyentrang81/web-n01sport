const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+]?[0-9]{7,15}$/;

function validateRegistrationInput(body = {}) {
  const errors = {};
  const fullName = String(body.full_name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').replace(/\s+/g, '').trim();
  const password = String(body.password || '');
  const passwordConfirm = String(body.password_confirm || '');

  // Block any attempt to self-assign internal roles in request payload
  if (body.role || body.roles || body.role_id || body.is_admin || body.is_owner) {
    errors.general = 'Không được phép tự gán vai trò nội bộ khi đăng ký tài khoản.';
  }

  if (!fullName || fullName.length < 2 || fullName.length > 150) {
    errors.full_name = 'Vui lòng nhập họ và tên hợp lệ (từ 2 đến 150 ký tự).';
  }

  if (!email && !phone) {
    errors.contact = 'Vui lòng cung cấp ít nhất Email hoặc Số điện thoại để đăng ký.';
  }

  if (email && (!EMAIL_REGEX.test(email) || email.length > 254)) {
    errors.email = 'Định dạng email không hợp lệ.';
  }

  if (phone && !PHONE_REGEX.test(phone)) {
    errors.phone = 'Số điện thoại phải gồm 7–15 chữ số (có thể bắt đầu bằng dấu +).';
  }

  if (!password || password.length < 6) {
    errors.password = 'Mật khẩu phải có ít nhất 6 ký tự.';
  }

  if (password !== passwordConfirm) {
    errors.password_confirm = 'Mật khẩu xác nhận không khớp.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      fullName,
      email: email || null,
      phone: phone || null,
      password
    }
  };
}

function validateProfileUpdateInput(body = {}) {
  const errors = {};
  const fullName = String(body.full_name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').replace(/\s+/g, '').trim();

  if (body.role || body.roles || body.role_id || body.status || body.user_id) {
    errors.general = 'Không được phép thay đổi vai trò, mã định danh hoặc trạng thái qua biểu mẫu hồ sơ.';
  }

  if (!fullName || fullName.length < 2 || fullName.length > 150) {
    errors.full_name = 'Họ và tên phải từ 2 đến 150 ký tự.';
  }

  if (!email && !phone) {
    errors.contact = 'Tài khoản cần giữ ít nhất một kênh liên hệ (Email hoặc Số điện thoại).';
  }

  if (email && (!EMAIL_REGEX.test(email) || email.length > 254)) {
    errors.email = 'Định dạng email không hợp lệ.';
  }

  if (phone && !PHONE_REGEX.test(phone)) {
    errors.phone = 'Số điện thoại phải gồm 7–15 chữ số (có thể bắt đầu bằng dấu +).';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      fullName,
      email: email || null,
      phone: phone || null
    }
  };
}

function validatePasswordChangeInput(body = {}) {
  const errors = {};
  const currentPassword = String(body.current_password || '');
  const newPassword = String(body.new_password || '');
  const confirmPassword = String(body.confirm_password || '');

  if (!currentPassword) {
    errors.current_password = 'Vui lòng nhập mật khẩu hiện tại.';
  }

  if (!newPassword || newPassword.length < 6) {
    errors.new_password = 'Mật khẩu mới phải có ít nhất 6 ký tự.';
  } else if (newPassword === currentPassword) {
    errors.new_password = 'Mật khẩu mới phải khác với mật khẩu hiện tại.';
  }

  if (newPassword !== confirmPassword) {
    errors.confirm_password = 'Mật khẩu xác nhận không khớp.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      currentPassword,
      newPassword
    }
  };
}

const COURT_CODE_REGEX = /^[A-Za-z0-9_-]{2,30}$/;
const TIME_HM_REGEX = /^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$/;
const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function normalizeTimeHms(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (trimmed === '24:00' || trimmed === '24:00:00') return '24:00:00';
  if (!TIME_HM_REGEX.test(trimmed)) return '';
  return trimmed.length === 5 ? `${trimmed}:00` : trimmed;
}

function validateCourtInput(body = {}, { isCreate = true } = {}) {
  const errors = {};
  const facilityId = Number(body.facility_id || 0);
  const sportTypeId = Number(body.sport_type_id || 0);
  const code = String(body.code || '').trim().toUpperCase();
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim();

  let amenityIds = body.amenity_ids || [];
  if (!Array.isArray(amenityIds)) {
    amenityIds = amenityIds ? [amenityIds] : [];
  }
  amenityIds = amenityIds.map((id) => Number(id)).filter((id) => id > 0);

  if (isCreate && (!facilityId || facilityId <= 0)) {
    errors.facility_id = 'Vui lòng chọn cơ sở thể thao.';
  }

  if (!sportTypeId || sportTypeId <= 0) {
    errors.sport_type_id = 'Vui lòng chọn môn thể thao.';
  }

  if (!code || !COURT_CODE_REGEX.test(code)) {
    errors.code = 'Mã sân gồm 2–30 ký tự chữ, số, gạch ngang hoặc gạch dưới (ví dụ: HC_CL_03).';
  }

  if (!name || name.length < 3 || name.length > 120) {
    errors.name = 'Tên hiển thị của sân phải từ 3 đến 120 ký tự.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      facilityId,
      sportTypeId,
      code,
      name,
      description: description || null,
      amenityIds
    }
  };
}

function validateOperatingHoursInput(body = {}) {
  const errors = {};
  let weekdays = body.weekdays || [];
  if (!Array.isArray(weekdays)) {
    weekdays = weekdays ? [weekdays] : [];
  }
  weekdays = weekdays.map((w) => Number(w)).filter((w) => w >= 1 && w <= 7);

  const opensAt = normalizeTimeHms(body.opens_at);
  const closesAt = normalizeTimeHms(body.closes_at);
  const validFrom = String(body.valid_from || '').trim();
  const validTo = String(body.valid_to || '').trim();

  if (weekdays.length === 0) {
    errors.weekdays = 'Vui lòng chọn ít nhất một thứ trong tuần.';
  }

  if (!opensAt || !/^\d{2}:(00|30):00$/.test(opensAt) || opensAt < '04:00:00') {
    errors.opens_at = 'Chọn mốc 30 phút từ 04:00.';
  }

  if (!closesAt || !/^\d{2}:(00|30):00$/.test(closesAt) || closesAt > '22:00:00') {
    errors.closes_at = 'Chọn mốc 30 phút đến 22:00.';
  }

  if (opensAt && closesAt && opensAt >= closesAt) {
    errors.closes_at = 'Giờ đóng cửa phải lớn hơn giờ mở cửa.';
  }

  if (!validFrom || !DATE_YMD_REGEX.test(validFrom)) {
    errors.valid_from = 'Vui lòng chọn ngày bắt đầu áp dụng hợp lệ.';
  }

  if (validTo && !DATE_YMD_REGEX.test(validTo)) {
    errors.valid_to = 'Ngày kết thúc không hợp lệ.';
  } else if (validFrom && validTo && validFrom >= validTo) {
    errors.valid_to = 'Ngày kết thúc phải lớn hơn ngày bắt đầu áp dụng.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      weekdays,
      opensAt,
      closesAt,
      validFrom,
      validTo: validTo || null
    }
  };
}

function validatePricingInput(body = {}) {
  const errors = {};
  const courtId = Number(body.court_id || 0);
  let weekdays = body.weekdays || [];
  if (!Array.isArray(weekdays)) {
    weekdays = weekdays ? [weekdays] : [];
  }
  weekdays = weekdays.map((w) => Number(w)).filter((w) => w >= 1 && w <= 7);

  const startsTime = normalizeTimeHms(body.starts_time);
  const endsTime = normalizeTimeHms(body.ends_time);
  const hourlyRate = Number(String(body.hourly_rate || '').replace(/[.,\s]/g, ''));
  const validFrom = String(body.valid_from || '').trim();
  const validTo = String(body.valid_to || '').trim();
  const decisionNote = String(body.decision_note || '').trim();

  if (!courtId || courtId <= 0) {
    errors.court_id = 'Vui lòng chọn sân thể thao cần thiết lập giá.';
  }

  if (weekdays.length === 0) {
    errors.weekdays = 'Vui lòng chọn ít nhất một thứ trong tuần.';
  }

  if (!startsTime) {
    errors.starts_time = 'Giờ bắt đầu khung giá không hợp lệ.';
  }

  if (!endsTime) {
    errors.ends_time = 'Giờ kết thúc khung giá không hợp lệ.';
  }

  if (startsTime && endsTime && startsTime >= endsTime) {
    errors.ends_time = 'Giờ kết thúc phải lớn hơn giờ bắt đầu.';
  }

  if (!Number.isFinite(hourlyRate) || hourlyRate <= 0 || !Number.isInteger(hourlyRate)) {
    errors.hourly_rate = 'Đơn giá mỗi giờ phải là số nguyên dương (VNĐ).';
  }

  if (!validFrom || !DATE_YMD_REGEX.test(validFrom)) {
    errors.valid_from = 'Vui lòng chọn ngày bắt đầu áp dụng.';
  }

  if (validTo && !DATE_YMD_REGEX.test(validTo)) {
    errors.valid_to = 'Ngày kết thúc không hợp lệ.';
  } else if (validFrom && validTo && validFrom >= validTo) {
    errors.valid_to = 'Ngày kết thúc phải lớn hơn ngày bắt đầu áp dụng.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      courtId,
      weekdays,
      startsTime,
      endsTime,
      hourlyRate,
      validFrom,
      validTo: validTo || null,
      decisionNote: decisionNote || null
    }
  };
}

const FACILITY_CODE_REGEX = /^[A-Za-z0-9_-]{2,32}$/;

function parseLocalDateTimeInput(raw) {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Support HTML datetime-local (YYYY-MM-DDTHH:mm or YYYY-MM-DDTHH:mm:ss) interpreted in Asia/Ho_Chi_Minh (+07:00)
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(trimmed)) {
    const withSec = trimmed.length === 16 ? `${trimmed}:00` : trimmed;
    const dt = new Date(`${withSec}+07:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(trimmed);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function validateFacilityInput(body = {}, { allowedAreaCodes = [] } = {}) {
  const errors = {};
  const code = String(body.code || '').trim().toUpperCase();
  const name = String(body.name || '').trim();
  const address = String(body.address || '').trim();
  const areaCode = String(body.area_code || '').trim();
  const districtLabel = String(body.district_label || '').trim();
  const wardName = String(body.ward_name || '').trim();
  const contactPhone = String(body.contact_phone || '').replace(/\s+/g, '').trim();
  const rawLat = String(body.latitude ?? '').trim();
  const rawLng = String(body.longitude ?? '').trim();

  if (!code || !FACILITY_CODE_REGEX.test(code)) {
    errors.code = 'Mã cơ sở gồm 2–32 ký tự chữ in hoa, số, gạch ngang hoặc gạch dưới (ví dụ: DN_HAICHAU_02).';
  }

  if (!name || name.length < 3 || name.length > 150) {
    errors.name = 'Tên cơ sở phải từ 3 đến 150 ký tự.';
  }

  if (!address || address.length < 5 || address.length > 255) {
    errors.address = 'Địa chỉ cơ sở phải từ 5 đến 255 ký tự.';
  }

  if (!areaCode) {
    errors.area_code = 'Vui lòng chọn phường/khu vực thuộc danh mục TP. Đà Nẵng.';
  } else if (allowedAreaCodes.length > 0 && !allowedAreaCodes.includes(areaCode)) {
    errors.area_code = 'Mã khu vực/phường không nằm trong danh mục hợp lệ.';
  }

  if (wardName && wardName.length > 100) {
    errors.ward_name = 'Tên phường không vượt quá 100 ký tự.';
  }

  if (districtLabel && districtLabel.length > 80) {
    errors.district_label = 'Tên khu vực/quận không vượt quá 80 ký tự.';
  }

  if (contactPhone && !PHONE_REGEX.test(contactPhone)) {
    errors.contact_phone = 'Số điện thoại liên hệ phải gồm 7–15 chữ số (có thể bắt đầu bằng dấu +).';
  }

  let latitude = null;
  let longitude = null;
  const hasLat = rawLat !== '';
  const hasLng = rawLng !== '';

  if (hasLat !== hasLng) {
    errors.coordinates = 'Vui lòng nhập đầy đủ cả Vĩ độ và Kinh độ, hoặc để trống cả hai.';
  } else if (hasLat && hasLng) {
    const parsedLat = Number(rawLat);
    const parsedLng = Number(rawLng);
    if (!Number.isFinite(parsedLat) || parsedLat < -90 || parsedLat > 90) {
      errors.latitude = 'Vĩ độ phải nằm trong khoảng từ -90 đến 90 (Đà Nẵng khoảng 16.05).';
    } else {
      latitude = Number(parsedLat.toFixed(6));
    }
    if (!Number.isFinite(parsedLng) || parsedLng < -180 || parsedLng > 180) {
      errors.longitude = 'Kinh độ phải nằm trong khoảng từ -180 đến 180 (Đà Nẵng khoảng 108.22).';
    } else {
      longitude = Number(parsedLng.toFixed(6));
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      code,
      name,
      address,
      areaCode,
      districtLabel: districtLabel || null,
      wardName,
      latitude,
      longitude,
      contactPhone: contactPhone || null
    }
  };
}

function validateManagerAppointmentInput(body = {}) {
  const errors = {};
  const employeeId = Number(body.employee_id || 0);
  const decisionRef = String(body.decision_ref || '').trim();
  const rawStartsAt = String(body.starts_at || '').trim();
  const rawEndsAt = String(body.ends_at || '').trim();

  if (!employeeId || !Number.isInteger(employeeId) || employeeId < 1) {
    errors.employee_id = 'Vui lòng chọn nhân viên được bổ nhiệm làm quản lý chính.';
  }

  if (!decisionRef || decisionRef.length < 3 || decisionRef.length > 150) {
    errors.decision_ref = 'Số / tham chiếu quyết định bổ nhiệm phải từ 3 đến 150 ký tự (ví dụ: QD-BN-2026-02).';
  }

  let startsAt = new Date();
  if (rawStartsAt) {
    const parsed = parseLocalDateTimeInput(rawStartsAt);
    if (!parsed) {
      errors.starts_at = 'Thời điểm bắt đầu hiệu lực không hợp lệ.';
    } else {
      startsAt = parsed;
    }
  }

  let endsAt = null;
  if (rawEndsAt) {
    const parsedEnd = parseLocalDateTimeInput(rawEndsAt);
    if (!parsedEnd) {
      errors.ends_at = 'Thời điểm kết thúc nhiệm kỳ không hợp lệ.';
    } else if (parsedEnd <= startsAt) {
      errors.ends_at = 'Thời điểm kết thúc phải sau thời điểm bắt đầu hiệu lực.';
    } else {
      endsAt = parsedEnd;
    }
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      employeeId,
      decisionRef,
      startsAt,
      endsAt
    }
  };
}

const VALID_ROLE_CODES = ['CUSTOMER', 'COACH', 'OWNER', 'FACILITY_MANAGER', 'STAFF', 'SYSTEM_ADMIN'];
const EMP_CODE_REGEX = /^[A-Za-z0-9_-]{3,40}$/;

function validateAdminCreateAccountInput(body = {}) {
  const errors = {};
  const mode = body.mode === 'link' ? 'link' : 'create';
  const employeeId = body.employee_id ? Number(body.employee_id) : null;
  const existingUserId = body.existing_user_id ? Number(body.existing_user_id) : null;
  const newEmployeeCode = String(body.new_employee_code || '').trim().toUpperCase();
  const initialRoleCode = String(body.initial_role_code || '').trim().toUpperCase();
  const reason = String(body.reason || '').trim();

  if (mode === 'link') {
    if (!existingUserId || !Number.isInteger(existingUserId) || existingUserId < 1) {
      errors.existing_user_id = 'Vui lòng chọn tài khoản người dùng sẵn có cần liên kết.';
    }
    if (!employeeId || !Number.isInteger(employeeId) || employeeId < 1) {
      errors.employee_id = 'Vui lòng chọn hồ sơ nhân viên cần liên kết với tài khoản.';
    }
    return {
      isValid: Object.keys(errors).length === 0,
      errors,
      values: {
        mode,
        existingUserId,
        employeeId,
        reason: reason || null
      }
    };
  }

  const fullName = String(body.full_name || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const phone = String(body.phone || '').replace(/\s+/g, '').trim();
  const password = String(body.password || '');
  const passwordConfirm = String(body.password_confirm || '');

  if (!fullName || fullName.length < 2 || fullName.length > 150) {
    errors.full_name = 'Họ và tên phải từ 2 đến 150 ký tự.';
  }

  if (!email && !phone) {
    errors.contact = 'Vui lòng nhập ít nhất Email hoặc Số điện thoại đăng nhập.';
  }

  if (email && (!EMAIL_REGEX.test(email) || email.length > 254)) {
    errors.email = 'Định dạng email không hợp lệ.';
  }

  if (phone && !PHONE_REGEX.test(phone)) {
    errors.phone = 'Số điện thoại phải gồm 7–15 chữ số (có thể bắt đầu bằng dấu +).';
  }

  if (!password || password.length < 6) {
    errors.password = 'Mật khẩu khởi tạo phải có ít nhất 6 ký tự.';
  }

  if (password !== passwordConfirm) {
    errors.password_confirm = 'Mật khẩu xác nhận không khớp.';
  }

  if (employeeId !== null && (!Number.isInteger(employeeId) || employeeId < 1)) {
    errors.employee_id = 'Hồ sơ nhân viên được chọn không hợp lệ.';
  }

  if (employeeId && newEmployeeCode) {
    errors.new_employee_code = 'Chỉ chọn hồ sơ nhân viên có sẵn hoặc nhập mã nhân viên mới, không chọn cả hai.';
  } else if (newEmployeeCode && !EMP_CODE_REGEX.test(newEmployeeCode)) {
    errors.new_employee_code = 'Mã nhân viên mới gồm 3–40 ký tự chữ in hoa, số, gạch ngang hoặc gạch dưới.';
  }

  if (initialRoleCode && !['OWNER', 'SYSTEM_ADMIN', 'CUSTOMER'].includes(initialRoleCode)) {
    errors.initial_role_code = 'Các vai trò theo cơ sở (Quản lý cơ sở, Nhân viên, HLV) cần được cấp sau tại màn hình Phân quyền kèm quyết định bổ nhiệm/phân công hợp lệ.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      mode,
      fullName,
      email: email || null,
      phone: phone || null,
      password,
      employeeId: employeeId || null,
      newEmployeeCode: newEmployeeCode || null,
      initialRoleCode: initialRoleCode || null,
      reason: reason || null
    }
  };
}

function validateAdminRoleActionInput(body = {}) {
  const errors = {};
  const action = body.action === 'revoke' ? 'revoke' : 'grant';
  const reason = String(body.reason || '').trim();

  if (action === 'revoke') {
    const grantId = Number(body.grant_id || 0);
    if (!grantId || !Number.isInteger(grantId) || grantId < 1) {
      errors.grant_id = 'Mã quyền cần thu hồi không hợp lệ.';
    }
    return {
      isValid: Object.keys(errors).length === 0,
      errors,
      values: {
        action,
        grantId,
        reason: reason || null
      }
    };
  }

  const roleCode = String(body.role_code || '').trim().toUpperCase();
  const managerAssignmentId = body.manager_assignment_id ? Number(body.manager_assignment_id) : null;
  const staffAssignmentId = body.staff_assignment_id ? Number(body.staff_assignment_id) : null;
  const coachProfileId = body.coach_profile_id ? Number(body.coach_profile_id) : null;

  if (!VALID_ROLE_CODES.includes(roleCode)) {
    errors.role_code = 'Vai trò không hợp lệ. Chỉ hỗ trợ 6 vai trò chuẩn của hệ thống (hạng VIP không phải vai trò phân quyền).';
  }

  if (roleCode === 'FACILITY_MANAGER' && (!managerAssignmentId || managerAssignmentId < 1)) {
    errors.manager_assignment_id = 'Cấp quyền Quản lý cơ sở bắt buộc phải chọn quyết định bổ nhiệm còn hiệu lực.';
  }

  if (roleCode === 'STAFF' && (!staffAssignmentId || staffAssignmentId < 1)) {
    errors.staff_assignment_id = 'Cấp quyền Nhân viên bắt buộc phải chọn phân công công việc tại cơ sở còn hiệu lực.';
  }

  if (roleCode === 'COACH' && (!coachProfileId || coachProfileId < 1)) {
    errors.coach_profile_id = 'Cấp quyền Huấn luyện viên bắt buộc phải chọn hồ sơ HLV đã được duyệt còn hiệu lực.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      action,
      roleCode,
      managerAssignmentId: roleCode === 'FACILITY_MANAGER' ? managerAssignmentId : null,
      staffAssignmentId: roleCode === 'STAFF' ? staffAssignmentId : null,
      coachProfileId: roleCode === 'COACH' ? coachProfileId : null,
      reason: reason || null
    }
  };
}

module.exports = {
  validateRegistrationInput,
  validateProfileUpdateInput,
  validatePasswordChangeInput,
  validateCourtInput,
  validateOperatingHoursInput,
  validatePricingInput,
  parseLocalDateTimeInput,
  validateFacilityInput,
  validateManagerAppointmentInput,
  validateAdminCreateAccountInput,
  validateAdminRoleActionInput
};
