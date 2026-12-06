const promotions = require('../models/promotion.model');
const { id, httpError } = require('../utils/booking-time');
const { conflict } = require('../services/booking.service');

const ownerUrl = '/chu-he-thong/khuyen-mai';
const mgmtUrl = '/quan-ly/khuyen-mai';

function parseVnLocalDateTime(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(trimmed);
  if (!match) return null;
  const date = new Date(`${match[1]}T${match[2]}:00+07:00`);
  return Number.isNaN(+date) ? null : date;
}

function validatePromotionBody(body = {}) {
  const errors = {};
  const code = String(body.code || '').trim().toUpperCase();
  const name = String(body.name || '').trim();
  const discountType = String(body.discount_type || '').trim().toUpperCase();
  const discountValue = Number(body.discount_value);
  const minSubtotal = body.min_subtotal === '' || body.min_subtotal === undefined ? 0 : Number(body.min_subtotal);
  const usageLimitRaw = String(body.usage_limit || '').trim();
  const usageLimit = usageLimitRaw === '' ? null : Number(usageLimitRaw);
  const startsAt = parseVnLocalDateTime(body.starts_at);
  const endsAt = parseVnLocalDateTime(body.ends_at);
  const facilityId = body.facility_id ? Number(body.facility_id) : null;
  const decisionNote = String(body.decision_note || '').trim() || null;

  if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
    errors.code = 'Mã khuyến mãi gồm 3–40 ký tự chữ in hoa, số, gạch ngang hoặc gạch dưới.';
  }
  if (name.length < 3 || name.length > 160) {
    errors.name = 'Tên chương trình phải từ 3 đến 160 ký tự.';
  }
  if (!['PERCENT', 'FIXED'].includes(discountType)) {
    errors.discount_type = 'Chọn loại giảm giá theo phần trăm hoặc số tiền cố định.';
  }
  if (!Number.isFinite(discountValue) || discountValue <= 0) {
    errors.discount_value = 'Giá trị giảm phải lớn hơn 0.';
  } else if (discountType === 'PERCENT' && discountValue > 100) {
    errors.discount_value = 'Tỷ lệ giảm phần trăm tối đa là 100%.';
  } else if (discountType === 'FIXED' && !Number.isInteger(discountValue)) {
    errors.discount_value = 'Số tiền giảm cố định phải là số nguyên (VND).';
  }
  if (!Number.isInteger(minSubtotal) || minSubtotal < 0) {
    errors.min_subtotal = 'Đơn tối thiểu phải là số nguyên không âm.';
  }
  if (usageLimit !== null && (!Number.isInteger(usageLimit) || usageLimit <= 0)) {
    errors.usage_limit = 'Giới hạn lượt sử dụng phải là số nguyên dương (hoặc để trống).';
  }
  if (!startsAt) {
    errors.starts_at = 'Chọn thời điểm bắt đầu hợp lệ.';
  }
  if (!endsAt) {
    errors.ends_at = 'Chọn thời điểm kết thúc hợp lệ.';
  } else if (startsAt && startsAt >= endsAt) {
    errors.ends_at = 'Thời điểm kết thúc phải sau thời điểm bắt đầu.';
  }
  if (body.facility_id && (!Number.isSafeInteger(facilityId) || facilityId < 1)) {
    errors.facility_id = 'Cơ sở áp dụng không hợp lệ.';
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
    values: {
      facilityId,
      code,
      name,
      discountType,
      discountValue,
      minSubtotal,
      usageLimit,
      startsAt,
      endsAt,
      decisionNote
    }
  };
}

async function list(req, res) {
  return res.render('owner/promotions/index', {
    pageTitle: 'Duyệt khuyến mãi',
    versions: await promotions.list()
  });
}

async function managementList(req, res) {
  const data = await promotions.listForManagement(req.user);
  return res.render('management/promotions/index', {
    pageTitle: 'Chương trình khuyến mãi - N01SPORT',
    ...data
  });
}

async function createForm(req, res) {
  const { facilities, isOwner } = await promotions.listForManagement(req.user);
  const now = new Date(Date.now() + 7 * 3600 * 1000);
  const later = new Date(now.getTime() + 30 * 86400 * 1000);
  const fmt = (d) => d.toISOString().slice(0, 16);

  return res.render('management/promotions/form', {
    pageTitle: 'Đề xuất / Tạo khuyến mãi - N01SPORT',
    facilities,
    isOwner,
    errors: {},
    formData: {
      facility_id: isOwner ? '' : (facilities[0]?.id || ''),
      code: '',
      name: '',
      discount_type: 'PERCENT',
      discount_value: '10',
      min_subtotal: '0',
      usage_limit: '',
      starts_at: fmt(now),
      ends_at: fmt(later),
      decision_note: ''
    }
  });
}

async function store(req, res) {
  const { facilities, isOwner } = await promotions.listForManagement(req.user);
  const validation = validatePromotionBody(req.body);
  const formData = {
    facility_id: req.body.facility_id || '',
    code: req.body.code || '',
    name: req.body.name || '',
    discount_type: req.body.discount_type || 'PERCENT',
    discount_value: req.body.discount_value || '',
    min_subtotal: req.body.min_subtotal || '0',
    usage_limit: req.body.usage_limit || '',
    starts_at: req.body.starts_at || '',
    ends_at: req.body.ends_at || '',
    decision_note: req.body.decision_note || ''
  };

  if (!validation.isValid) {
    return res.status(422).render('management/promotions/form', {
      pageTitle: 'Đề xuất / Tạo khuyến mãi - N01SPORT',
      facilities,
      isOwner,
      errors: validation.errors,
      formData
    });
  }

  try {
    const result = await promotions.propose({
      actorId: req.user.id,
      ...validation.values
    });
    req.setFlash(
      'success',
      result.approval === 'APPROVED'
        ? `Đã tạo và kích hoạt mã khuyến mãi ${validation.values.code}.`
        : `Đã gửi đề xuất khuyến mãi ${validation.values.code} chờ Chủ hệ thống phê duyệt.`
    );
    return res.redirect(303, mgmtUrl);
  } catch (error) {
    const mapped = conflict(error);
    return res.status(mapped.status || 409).render('management/promotions/form', {
      pageTitle: 'Đề xuất / Tạo khuyến mãi - N01SPORT',
      facilities,
      isOwner,
      errors: { general: mapped.message },
      formData
    });
  }
}

async function decide(req, res) {
  if (!['approve', 'reject'].includes(req.body.decision)) throw httpError(422, 'Quyết định không hợp lệ.');
  const decision = req.body.decision === 'approve' ? 'APPROVED' : 'REJECTED';
  const note = typeof req.body.reason === 'string' ? req.body.reason.trim() : '';
  if (note.length > 1000 || (!note && decision === 'REJECTED')) {
    throw httpError(422, 'Nhập lý do từ chối; nội dung tối đa 1.000 ký tự.');
  }
  try {
    await promotions.decide(id(req.params.id), req.user.id, decision, note);
  } catch (e) {
    throw conflict(e);
  }
  req.setFlash('success', 'Đã lưu quyết định khuyến mãi.');
  return res.redirect(303, ownerUrl);
}

async function toggle(req, res) {
  if (!['0', '1'].includes(req.body.enabled)) throw httpError(422, 'Trạng thái bật/tắt không hợp lệ.');
  await promotions.toggle(id(req.params.id), req.user.id, req.body.enabled === '1');
  req.setFlash('success', 'Đã cập nhật trạng thái chương trình.');
  return res.redirect(303, ownerUrl);
}

module.exports = { list, managementList, createForm, store, decide, toggle };
