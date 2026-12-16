const express=require('express');
const {requireAuth}=require('../middlewares/require-auth');
const {requireRole, requireStaffPosition}=require('../middlewares/require-role');
const {ROLES}=require('../constants/roles');
const reception=require('../controllers/reception.controller');
const reports=require('../controllers/report.controller');
const sales=require('../controllers/sale.controller');
const notificationModel=require('../models/notification.model');
const {emitBookingCompletedSafe}=require('../events/loyalty.events');
const {id}=require('../utils/booking-time');
const router=express.Router();
const access=[requireAuth,requireRole(ROLES.STAFF,ROLES.FACILITY_MANAGER,ROLES.OWNER),requireStaffPosition('RECEPTIONIST')];

async function notifyReceptionAction(req, res) {
  const bookingId = id(req.params.id);
  const actionMap = {
    'check-in': { kind: 'BOOKING_CHECKED_IN', title: (c) => `Đã check-in sân (${c})`, body: (c) => `Lễ tân đã xác nhận nhận sân cho lịch đặt ${c}.` },
    'vang': { kind: 'BOOKING_NO_SHOW', title: (c) => `Ghi nhận vắng mặt (${c})`, body: (c) => `Lịch đặt ${c} đã được ghi nhận trạng thái vắng mặt sau quá giờ nhận sân.` },
    'hoan-tat': { kind: 'BOOKING_COMPLETED', title: (c) => `Hoàn tất lượt chơi (${c})`, body: (c) => `Lịch đặt ${c} đã được lễ tân xác nhận hoàn tất.` },
    'dung-som': { kind: 'BOOKING_COMPLETED', title: (c) => `Hoàn tất dừng sớm (${c})`, body: (c) => `Lễ tân đã ghi nhận dừng sớm và hoàn tất lịch đặt ${c}.` }
  };
  let redirectArgs = null;
  const wrappedRes = Object.create(res, {
    redirect: { value: (...args) => { redirectArgs = args; return res; } }
  });
  await reception.action(req, wrappedRes);
  const cfg = actionMap[req.params.action];
  if (cfg) {
    await notificationModel.notifyBookingStatus(bookingId, cfg.kind, cfg.title, cfg.body);
  }
  if (req.params.action === 'hoan-tat' || req.params.action === 'dung-som') {
    await emitBookingCompletedSafe({ bookingId, actorId: req.user?.id || null });
  }
  if (redirectArgs) return res.redirect(...redirectArgs);
  return undefined;
}

router.get('/le-tan/lich-dat',...access,reception.list);
router.get('/le-tan/lich-dat/:id',...access,reception.show);
router.post('/le-tan/lich-dat/:id/:action',...access,notifyReceptionAction);
router.get('/quan-ly/doanh-thu',requireAuth,requireRole(ROLES.OWNER,ROLES.FACILITY_MANAGER),reports.revenue);
router.get('/quan-ly/bao-cao/doanh-thu',requireAuth,requireRole(ROLES.OWNER,ROLES.FACILITY_MANAGER),reports.revenue);

// Phân hệ 04: Bán hàng F&B / phụ trợ tại quầy (TV3)
router.get('/le-tan/san-pham',...access,sales.products);
router.get('/le-tan/don-hang/them',...access,sales.createForm);
router.post('/le-tan/don-hang',...access,sales.store);
router.get('/le-tan/don-hang/:id',...access,sales.show);
router.get('/le-tan/don-hang/:id/trang-thai',...access,sales.statusJson);
router.post('/le-tan/don-hang/:id/thu-tien',...access,sales.settlePayment);
router.post('/le-tan/don-hang/:id/huy',...access,sales.cancel);

module.exports=router;
