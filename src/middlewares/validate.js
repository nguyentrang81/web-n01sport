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

module.exports = {
  validateRegistrationInput,
  validateProfileUpdateInput,
  validatePasswordChangeInput
};
