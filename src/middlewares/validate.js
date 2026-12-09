const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+]?[0-9]{7,15}$/;
const VN_PHONE_REGEX = /^(?:0|\+84)(?:3|5|7|8|9)[0-9]{8}$/;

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

  if (phone && !VN_PHONE_REGEX.test(phone)) {
    errors.phone = 'Số điện thoại không hợp lệ (đủ 10 số, đầu số di động VN: 03, 05, 07, 08, 09 hoặc +84).';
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

  if (!phone) {
    errors.phone = 'Vui lòng nhập số điện thoại liên hệ.';
  } else if (!VN_PHONE_REGEX.test(phone)) {
    errors.phone = 'Số điện thoại không hợp lệ (đủ 10 số, đầu số di động VN: 03, 05, 07, 08, 09 hoặc +84).';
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

module.exports = {
  validateRegistrationInput,
  validateProfileUpdateInput,
  validatePasswordChangeInput,
  validateCourtInput,
  validateOperatingHoursInput,
  validatePricingInput
};
