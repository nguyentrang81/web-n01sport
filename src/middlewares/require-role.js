function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      if (req.setFlash) {
        req.setFlash('warning', 'Vui lòng đăng nhập để tiếp tục.');
      }
      return res.redirect('/dang-nhap');
    }

    const userRoleCodes = (req.user.roles || []).map((r) => r.code);
    const hasMatch = allowedRoles.some((role) => userRoleCodes.includes(role));

    if (!hasMatch) {
      return res.status(403).render('errors/403', {
        pageTitle: 'Không có quyền truy cập - N01SPORT',
        message: 'Tài khoản của bạn không có quyền thực hiện thao tác hoặc truy cập phân khu này.'
      });
    }

    return next();
  };
}

function requireStaffPosition(...allowedPositions) {
  return (req, res, next) => {
    if (!req.user) {
      if (req.setFlash) {
        req.setFlash('warning', 'Vui lòng đăng nhập để tiếp tục.');
      }
      return res.redirect('/dang-nhap');
    }

    const userRoleCodes = (req.user.roles || []).map((r) => r.code);
    if (userRoleCodes.includes('OWNER') || userRoleCodes.includes('FACILITY_MANAGER')) {
      return next();
    }

    const positions = Array.isArray(req.user.staffPositions) ? req.user.staffPositions : [];
    const hasMatch = allowedPositions.some((pos) => positions.includes(pos));
    if (!hasMatch) {
      return res.status(403).render('errors/403', {
        pageTitle: 'Không có quyền truy cập - N01SPORT',
        message: 'Vị trí công việc hiện tại của bạn không có quyền truy cập phân khu nghiệp vụ này.'
      });
    }

    return next();
  };
}

module.exports = { requireRole, requireStaffPosition };
