const userModel = require('../models/user.model');
const notificationModel = require('../models/notification.model');

async function attachCurrentUser(req, res, next) {
  res.locals.currentUser = null;
  res.locals.currentRoles = [];
  res.locals.currentPositions = [];
  res.locals.currentPath = req.path;
  res.locals.unreadNotificationCount = 0;

  // Flash message helper
  res.locals.flash = (req.session && req.session.flash) || null;
  if (req.session && req.session.flash) {
    delete req.session.flash;
  }

  req.setFlash = function setFlash(type, message) {
    if (req.session) {
      req.session.flash = { type, message };
    }
  };

  try {
    const authToken = req.session && req.session.authToken;
    if (!authToken) {
      return next();
    }

    const sessionUser = await userModel.findValidSessionByToken(authToken);
    if (!sessionUser) {
      delete req.session.authToken;
      delete req.session.userId;
      return next();
    }

    const roles = await userModel.getUserEffectiveRoles(sessionUser.id);
    const roleCodes = roles.map((r) => r.code);
    const staffPositions = roleCodes.includes('STAFF') && typeof userModel.getUserStaffPositions === 'function'
      ? await userModel.getUserStaffPositions(sessionUser.id).catch(() => [])
      : [];
    req.user = {
      id: sessionUser.id,
      email: sessionUser.email,
      phone: sessionUser.phone,
      full_name: sessionUser.full_name,
      status: sessionUser.status,
      created_at: sessionUser.created_at,
      roles,
      staffPositions
    };

    res.locals.currentUser = req.user;
    res.locals.currentRoles = roleCodes;
    res.locals.currentPositions = staffPositions;
    res.locals.unreadNotificationCount = await notificationModel.countUnread(req.user.id).catch(() => 0);
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireAuth(req, res, next) {
  if (!req.user) {
    if (req.setFlash) {
      req.setFlash('warning', 'Vui lòng đăng nhập để tiếp tục truy cập trang này.');
    }
    const nextUrl = encodeURIComponent(req.originalUrl || '/tai-khoan/ho-so');
    return res.redirect(`/dang-nhap?next=${nextUrl}`);
  }
  return next();
}

function requireGuest(req, res, next) {
  if (req.user) {
    return res.redirect('/tai-khoan/ho-so');
  }
  return next();
}

module.exports = {
  attachCurrentUser,
  requireAuth,
  requireGuest
};
