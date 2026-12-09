const pool = require('../config/database');
const availability = require('./availability.service');
const { httpError } = require('../utils/booking-time');

async function quote(courtId, interval, inputCode) {
  const { court, amount } = await availability.quote(courtId, interval);
  const code = inputCode?.trim();
  if (!code) return { court, amount, discount: 0, due: amount, promotionId: null };
  if (code.length > 40) throw httpError(422, 'Mã khuyến mãi không hợp lệ.');

  const [[discount]] = await pool.execute(
    `SELECT pv.id, LEAST(?, IF(pv.discount_type='FIXED',pv.discount_value,
             ROUND(?*pv.discount_value/100))) AS reduction
     FROM promotions p JOIN promotion_versions pv ON pv.promotion_id=p.id
     WHERE UPPER(p.code)=UPPER(?) AND p.is_enabled=1
       AND (p.facility_id IS NULL OR p.facility_id=?)
       AND pv.approval='APPROVED' AND pv.starts_at<=UTC_TIMESTAMP(6) AND pv.ends_at>UTC_TIMESTAMP(6)
       AND pv.min_subtotal<=? AND (pv.usage_limit IS NULL OR pv.usage_limit>(
         SELECT COUNT(*) FROM promotion_usages pu JOIN bookings b ON b.id=pu.booking_id
         WHERE pu.promotion_version_id=pv.id AND (pu.status='USED' OR
           (pu.status='HELD' AND b.status='PENDING_PAYMENT' AND b.expires_at>UTC_TIMESTAMP(6)))))
     ORDER BY pv.starts_at DESC,pv.id DESC LIMIT 1`,
    [amount, amount, code, court.facility_id, amount]
  );
  if (!discount) throw httpError(422, 'Mã khuyến mãi sai, đã hết hạn hoặc không còn lượt sử dụng.');
  const reduction = Number(discount.reduction);
  return { court, amount, discount: reduction, due: amount - reduction, promotionId: discount.id };
}

module.exports = { quote };
