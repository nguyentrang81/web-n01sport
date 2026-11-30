const userModel = require('../models/user.model');
const { ROLE_LABELS, USER_STATUS_LABELS } = require('../constants/roles');
const {
  validateProfileUpdateInput,
  validatePasswordChangeInput
} = require('../middlewares/validate');

async function showProfile(req, res, next) {
  try {
    // M-1.2.1: Strictly query only the currently authenticated user's profile
    const profileData = await userModel.getFullAccountProfile(req.user.id);
    if (!profileData) {
      req.setFlash('error', 'Không tìm thấy thông tin tài khoản.');
      return res.redirect('/dang-nhap');
    }

    return res.render('customer/profile', {
      pageTitle: 'Hồ sơ cá nhân - N01SPORT',
      profile: profileData,
      roleLabels: ROLE_LABELS,
      statusLabels: USER_STATUS_LABELS,
      profileErrors: {},
      passwordErrors: {},
      formValues: {
        full_name: profileData.user.full_name || '',
        email: profileData.user.email || '',
        phone: profileData.user.phone || ''
      },
      activeTab: req.query.tab === 'security' ? 'security' : 'info'
    });
  } catch (error) {
    return next(error);
  }
}

async function updateProfile(req, res, next) {
  try {
    const userId = req.user.id;
    const validation = validateProfileUpdateInput(req.body);
    const formValues = {
      full_name: req.body.full_name || '',
      email: req.body.email || '',
      phone: req.body.phone || ''
    };

    if (!validation.isValid) {
      const profileData = await userModel.getFullAccountProfile(userId);
      return res.status(422).render('customer/profile', {
        pageTitle: 'Hồ sơ cá nhân - N01SPORT',
        profile: profileData,
        roleLabels: ROLE_LABELS,
        statusLabels: USER_STATUS_LABELS,
        profileErrors: validation.errors,
        passwordErrors: {},
        formValues,
        activeTab: 'info'
      });
    }

    const duplicate = await userModel.checkDuplicateContact({
      email: validation.values.email,
      phone: validation.values.phone,
      excludeUserId: userId
    });

    if (duplicate) {
      const profileData = await userModel.getFullAccountProfile(userId);
      return res.status(409).render('customer/profile', {
        pageTitle: 'Hồ sơ cá nhân - N01SPORT',
        profile: profileData,
        roleLabels: ROLE_LABELS,
        statusLabels: USER_STATUS_LABELS,
        profileErrors: { [duplicate.field]: duplicate.message },
        passwordErrors: {},
        formValues,
        activeTab: 'info'
      });
    }

    await userModel.updatePersonalProfile(userId, validation.values);
    req.setFlash('success', 'Đã cập nhật thông tin hồ sơ cá nhân thành công.');
    return res.redirect(303, '/tai-khoan/ho-so');
  } catch (error) {
    return next(error);
  }
}

async function changePassword(req, res, next) {
  try {
    const userId = req.user.id;
    const validation = validatePasswordChangeInput(req.body);
    const currentUserRecord = await userModel.findById(userId);

    if (!validation.isValid) {
      const profileData = await userModel.getFullAccountProfile(userId);
      return res.status(422).render('customer/profile', {
        pageTitle: 'Đổi mật khẩu - N01SPORT',
        profile: profileData,
        roleLabels: ROLE_LABELS,
        statusLabels: USER_STATUS_LABELS,
        profileErrors: {},
        passwordErrors: validation.errors,
        formValues: {
          full_name: profileData.user.full_name || '',
          email: profileData.user.email || '',
          phone: profileData.user.phone || ''
        },
        activeTab: 'security'
      });
    }

    const isCurrentValid = userModel.verifyPassword(
      validation.values.currentPassword,
      currentUserRecord.password_hash
    );

    if (!isCurrentValid) {
      const profileData = await userModel.getFullAccountProfile(userId);
      return res.status(401).render('customer/profile', {
        pageTitle: 'Đổi mật khẩu - N01SPORT',
        profile: profileData,
        roleLabels: ROLE_LABELS,
        statusLabels: USER_STATUS_LABELS,
        profileErrors: {},
        passwordErrors: {
          current_password: 'Mật khẩu hiện tại không chính xác.'
        },
        formValues: {
          full_name: profileData.user.full_name || '',
          email: profileData.user.email || '',
          phone: profileData.user.phone || ''
        },
        activeTab: 'security'
      });
    }

    // M-1.2.3: Hash new password, revoke all old sessions via DB trigger, and rotate current session token
    const newSession = await userModel.updatePasswordAndRotateSession(
      userId,
      validation.values.newPassword
    );
    req.session.authToken = newSession.rawToken;

    req.setFlash(
      'success',
      'Đổi mật khẩu thành công! Tất cả các phiên đăng nhập khác trên thiết bị cũ đã được thu hồi.'
    );
    return res.redirect(303, '/tai-khoan/ho-so?tab=security');
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  showProfile,
  updateProfile,
  changePassword
};
