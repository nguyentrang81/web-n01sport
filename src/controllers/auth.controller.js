const crypto = require('crypto');
const env = require('../config/env');
const userModel = require('../models/user.model');
const { validateRegistrationInput } = require('../middlewares/validate');
const { USER_STATUSES } = require('../constants/roles');

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (forwarded && typeof forwarded === 'string') {
    return forwarded.split(',')[0].trim();
  }
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

function showRegisterForm(req, res) {
  return res.render('auth/register', {
    pageTitle: 'Đăng ký tài khoản - N01SPORT',
    errors: {},
    formData: {
      full_name: '',
      email: '',
      phone: ''
    }
  });
}

async function register(req, res, next) {
  try {
    const validation = validateRegistrationInput(req.body);
    const formData = {
      full_name: req.body.full_name || '',
      email: req.body.email || '',
      phone: req.body.phone || ''
    };

    if (!validation.isValid) {
      return res.status(422).render('auth/register', {
        pageTitle: 'Đăng ký tài khoản - N01SPORT',
        errors: validation.errors,
        formData
      });
    }

    const duplicate = await userModel.checkDuplicateContact({
      email: validation.values.email,
      phone: validation.values.phone
    });

    if (duplicate) {
      return res.status(409).render('auth/register', {
        pageTitle: 'Đăng ký tài khoản - N01SPORT',
        errors: { [duplicate.field]: duplicate.message },
        formData
      });
    }

    const newUser = await userModel.registerCustomerAccount(validation.values);
    const sessionInfo = await userModel.createAuthSession(newUser.id);

    await userModel.recordLoginEvent({
      userId: newUser.id,
      outcome: 'REGISTER_SUCCESS',
      ipAddress: getClientIp(req)
    });

    req.session.authToken = sessionInfo.rawToken;
    req.session.userId = newUser.id;
    req.setFlash('success', `Chào mừng ${newUser.full_name}! Tài khoản khách hàng của bạn đã được tạo thành công.`);

    return res.redirect(303, '/tai-khoan/ho-so');
  } catch (error) {
    return next(error);
  }
}

function showLoginForm(req, res) {
  return res.render('auth/login', {
    pageTitle: 'Đăng nhập - N01SPORT',
    errors: {},
    formData: {
      identifier: ''
    },
    nextUrl: req.query.next || ''
  });
}

async function login(req, res, next) {
  try {
    const identifier = String(req.body.identifier || '').trim();
    const password = String(req.body.password || '');
    const nextUrl = String(req.body.next || '');
    const ipAddress = getClientIp(req);

    const errors = {};
    if (!identifier) {
      errors.identifier = 'Vui lòng nhập Email hoặc Số điện thoại.';
    }
    if (!password) {
      errors.password = 'Vui lòng nhập mật khẩu.';
    }

    if (Object.keys(errors).length > 0) {
      return res.status(422).render('auth/login', {
        pageTitle: 'Đăng nhập - N01SPORT',
        errors,
        formData: { identifier },
        nextUrl
      });
    }

    const user = await userModel.findByIdentifier(identifier);
    if (!user) {
      await userModel.recordLoginEvent({
        userId: null,
        outcome: 'INVALID_CREDENTIALS',
        ipAddress
      });

      return res.status(401).render('auth/login', {
        pageTitle: 'Đăng nhập - N01SPORT',
        errors: { general: 'Tài khoản hoặc mật khẩu không chính xác.' },
        formData: { identifier },
        nextUrl
      });
    }

    if (user.status === USER_STATUSES.LOCKED || user.status === USER_STATUSES.DISABLED) {
      await userModel.recordLoginEvent({
        userId: user.id,
        outcome: `BLOCKED_${user.status}`,
        ipAddress
      });

      return res.status(403).render('auth/login', {
        pageTitle: 'Đăng nhập - N01SPORT',
        errors: {
          general: 'Tài khoản của bạn hiện đang bị khóa hoặc ngừng kích hoạt. Vui lòng liên hệ quản trị viên.'
        },
        formData: { identifier },
        nextUrl
      });
    }

    if (user.status !== USER_STATUSES.ACTIVE) {
      await userModel.recordLoginEvent({
        userId: user.id,
        outcome: `INACTIVE_${user.status}`,
        ipAddress
      });

      return res.status(403).render('auth/login', {
        pageTitle: 'Đăng nhập - N01SPORT',
        errors: {
          general: 'Tài khoản chưa được kích hoạt. Vui lòng hoàn tất xác minh.'
        },
        formData: { identifier },
        nextUrl
      });
    }

    const passwordMatches = userModel.verifyPassword(password, user.password_hash);
    if (!passwordMatches) {
      await userModel.recordLoginEvent({
        userId: user.id,
        outcome: 'INVALID_PASSWORD',
        ipAddress
      });

      return res.status(401).render('auth/login', {
        pageTitle: 'Đăng nhập - N01SPORT',
        errors: { general: 'Tài khoản hoặc mật khẩu không chính xác.' },
        formData: { identifier },
        nextUrl
      });
    }

    const sessionInfo = await userModel.createAuthSession(user.id);
    await userModel.recordLoginEvent({
      userId: user.id,
      outcome: 'SUCCESS',
      ipAddress
    });

    req.session.authToken = sessionInfo.rawToken;
    req.session.userId = user.id;
    req.setFlash('success', `Đăng nhập thành công! Xin chào, ${user.full_name}.`);

    const safeRedirect =
      nextUrl && nextUrl.startsWith('/') && !nextUrl.startsWith('//')
        ? nextUrl
        : '/tai-khoan/ho-so';

    return res.redirect(303, safeRedirect);
  } catch (error) {
    return next(error);
  }
}

async function logout(req, res, next) {
  try {
    const authToken = req.session && req.session.authToken;
    if (authToken) {
      await userModel.revokeSessionByToken(authToken);
    }

    req.session.destroy((err) => {
      if (err) {
        return next(err);
      }
      res.clearCookie('n01sport.sid');
      return res.redirect(303, '/dang-nhap?loggedOut=1');
    });
  } catch (error) {
    return next(error);
  }
}

async function completeGoogleSignIn(req, res, { email, fullName }) {
  const ipAddress = getClientIp(req);
  const { user, isNewUser } = await userModel.findOrCreateGoogleUser({ email, fullName });

  if (user.status === USER_STATUSES.LOCKED || user.status === USER_STATUSES.DISABLED) {
    await userModel.recordLoginEvent({
      userId: user.id,
      outcome: `BLOCKED_${user.status}`,
      ipAddress
    });
    req.setFlash(
      'error',
      'Tài khoản liên kết với Google này hiện đang bị khóa hoặc vô hiệu hóa.'
    );
    return res.redirect('/dang-nhap');
  }

  const sessionInfo = await userModel.createAuthSession(user.id);
  await userModel.recordLoginEvent({
    userId: user.id,
    outcome: isNewUser ? 'REGISTER_SUCCESS' : 'SUCCESS',
    ipAddress
  });

  req.session.authToken = sessionInfo.rawToken;
  req.session.userId = user.id;

  const nextUrl = req.session.oauthNextUrl || '';
  delete req.session.oauthNextUrl;
  delete req.session.oauthState;

  if (!user.phone) {
    req.setFlash(
      'warning',
      `Chào mừng ${user.full_name}! Vui lòng bổ sung số điện thoại liên hệ trước khi đặt sân.`
    );
    return res.redirect(303, '/tai-khoan/ho-so?needPhone=1');
  }

  if (isNewUser) {
    req.setFlash(
      'success',
      `Chào mừng ${user.full_name}! Tài khoản N01SPORT của bạn đã được liên kết với Google.`
    );
  } else {
    req.setFlash('success', `Đăng nhập bằng Google thành công! Xin chào, ${user.full_name}.`);
  }

  const safeRedirect =
    nextUrl && nextUrl.startsWith('/') && !nextUrl.startsWith('//')
      ? nextUrl
      : '/tai-khoan/ho-so';

  return res.redirect(303, safeRedirect);
}

function resolveGoogleCallbackUrl(req) {
  if (process.env.GOOGLE_CALLBACK_URL && process.env.GOOGLE_CALLBACK_URL.trim()) {
    return process.env.GOOGLE_CALLBACK_URL.trim();
  }
  const host = req.get('host');
  if (host) {
    return `${req.protocol}://${host}/auth/google/callback`;
  }
  return env.google.callbackUrl;
}

function startGoogleAuth(req, res) {
  const state = crypto.randomBytes(16).toString('hex');
  req.session.oauthState = state;
  req.session.oauthNextUrl = String(req.query.next || '');

  // If real Google OAuth credentials are configured, redirect to Google Accounts
  if (env.google.clientId && env.google.clientSecret) {
    const params = new URLSearchParams({
      client_id: env.google.clientId,
      redirect_uri: resolveGoogleCallbackUrl(req),
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account',
      state
    });
    return res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  }

  // In production without real OAuth keys, never fall back to fake account chooser
  if (env.nodeEnv === 'production') {
    req.setFlash(
      'warning',
      'Đăng nhập bằng Google thật chưa được cấu hình (cần thêm GOOGLE_CLIENT_ID và GOOGLE_CLIENT_SECRET trên server).'
    );
    return res.redirect('/dang-nhap');
  }

  // In local development without GOOGLE_CLIENT_ID configured, show a Google Account Chooser screen
  return res.render('auth/google-chooser', {
    pageTitle: 'Đăng nhập bằng Google - N01SPORT',
    state
  });
}

async function handleGoogleCallback(req, res, next) {
  try {
    const { code, state, error } = req.query;
    if (error) {
      req.setFlash('warning', 'Bạn đã hủy đăng nhập bằng Google.');
      return res.redirect('/dang-nhap');
    }

    if (!state || !req.session.oauthState || state !== req.session.oauthState) {
      req.setFlash('error', 'Phiên xác thực Google không hợp lệ hoặc đã hết hạn.');
      return res.redirect('/dang-nhap');
    }

    if (!env.google.clientId || !env.google.clientSecret) {
      req.setFlash('error', 'Chưa cấu hình Google OAuth Client ID / Secret.');
      return res.redirect('/dang-nhap');
    }

    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: String(code || ''),
        client_id: env.google.clientId,
        client_secret: env.google.clientSecret,
        redirect_uri: resolveGoogleCallbackUrl(req),
        grant_type: 'authorization_code'
      }).toString()
    });

    if (!tokenRes.ok) {
      req.setFlash('error', 'Không thể xác thực mã truy cập với máy chủ Google.');
      return res.redirect('/dang-nhap');
    }

    const tokenData = await tokenRes.json();
    const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
      headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });

    if (!userRes.ok) {
      req.setFlash('error', 'Không thể lấy thông tin tài khoản từ Google.');
      return res.redirect('/dang-nhap');
    }

    const profile = await userRes.json();
    if (!profile.email || profile.email_verified === false) {
      req.setFlash('error', 'Tài khoản Google này chưa xác minh địa chỉ Email.');
      return res.redirect('/dang-nhap');
    }

    return await completeGoogleSignIn(req, res, {
      email: profile.email,
      fullName: profile.name || profile.given_name || profile.email.split('@')[0]
    });
  } catch (err) {
    return next(err);
  }
}

async function handleGoogleSimulate(req, res, next) {
  try {
    if (env.nodeEnv === 'production') {
      req.setFlash('error', 'Chế độ đăng nhập Google mô phỏng bị tắt trên môi trường thật.');
      return res.redirect('/dang-nhap');
    }
    const { state, email, full_name } = req.body;
    if (!state || !req.session.oauthState || state !== req.session.oauthState) {
      req.setFlash('error', 'Phiên xác thực Google không hợp lệ. Vui lòng thử lại.');
      return res.redirect('/dang-nhap');
    }

    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(full_name || '').trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      req.setFlash('error', 'Vui lòng chọn hoặc nhập một tài khoản Gmail hợp lệ.');
      return res.redirect('/auth/google');
    }

    return await completeGoogleSignIn(req, res, {
      email: cleanEmail,
      fullName: cleanName || cleanEmail.split('@')[0]
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  showRegisterForm,
  register,
  showLoginForm,
  login,
  logout,
  startGoogleAuth,
  handleGoogleCallback,
  handleGoogleSimulate
};
