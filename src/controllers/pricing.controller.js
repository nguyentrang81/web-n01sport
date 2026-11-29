const courtModel = require('../models/court.model');
const facilityModel = require('../models/facility.model');
const { validatePricingInput } = require('../middlewares/validate');

function getVietnamTodayString() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

// M-2.3.3: GET /quan-ly/bang-gia (OWNER & FACILITY_MANAGER view active pricing)
async function index(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const selectedFacilityId = req.query.facilityId || '';
    const selectedCourtId = req.query.courtId || '';
    const activeDate = req.query.date || getVietnamTodayString();

    const courts = await courtModel.listCourtsForUser(req.user, {
      facilityId: selectedFacilityId
    });

    const prices = await courtModel.listActivePrices({
      user: req.user,
      facilityId: selectedFacilityId || null,
      courtId: selectedCourtId || null,
      activeDate
    });

    return res.render('management/pricing/index', {
      pageTitle: 'Bảng giá sân hiện hành - N01SPORT',
      facilities,
      courts,
      prices,
      weekdayLabels: courtModel.WEEKDAY_LABELS,
      filters: {
        facilityId: selectedFacilityId,
        courtId: selectedCourtId,
        date: activeDate
      },
      isOwner: facilityModel.hasGlobalOwnerAccess(req.user)
    });
  } catch (error) {
    return next(error);
  }
}

// M-2.3.1: GET /chu-he-thong/bang-gia/them (OWNER only)
async function createForm(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const courts = await courtModel.listCourtsForUser(req.user, {});
    const todayStr = getVietnamTodayString();

    return res.render('owner/pricing/form', {
      pageTitle: 'Thiết lập bảng giá sân - N01SPORT',
      facilities,
      courts,
      weekdayLabels: courtModel.WEEKDAY_LABELS,
      errors: {},
      formData: {
        court_id: req.query.courtId || (courts[0] ? courts[0].id : ''),
        weekdays: [1, 2, 3, 4, 5, 6, 7],
        starts_time: '05:30',
        ends_time: '17:00',
        hourly_rate: '90000',
        valid_from: todayStr,
        valid_to: '',
        decision_note: ''
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-2.3.1: POST /chu-he-thong/bang-gia (OWNER only)
async function store(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const courts = await courtModel.listCourtsForUser(req.user, {});
    const validation = validatePricingInput(req.body);

    const formData = {
      court_id: req.body.court_id || '',
      weekdays: validation.values.weekdays,
      starts_time: req.body.starts_time || '05:30',
      ends_time: req.body.ends_time || '17:00',
      hourly_rate: req.body.hourly_rate || '',
      valid_from: req.body.valid_from || getVietnamTodayString(),
      valid_to: req.body.valid_to || '',
      decision_note: req.body.decision_note || ''
    };

    if (!validation.isValid) {
      return res.status(422).render('owner/pricing/form', {
        pageTitle: 'Thiết lập bảng giá sân - N01SPORT',
        facilities,
        courts,
        weekdayLabels: courtModel.WEEKDAY_LABELS,
        errors: validation.errors,
        formData
      });
    }

    try {
      const createdCount = await courtModel.createOwnerApprovedPrices({
        ownerId: req.user.id,
        courtId: validation.values.courtId,
        weekdays: validation.values.weekdays,
        startsTime: validation.values.startsTime,
        endsTime: validation.values.endsTime,
        hourlyRate: validation.values.hourlyRate,
        validFrom: validation.values.validFrom,
        validTo: validation.values.validTo,
        decisionNote: validation.values.decisionNote
      });

      req.setFlash(
        'success',
        `Đã thiết lập và phê duyệt ${createdCount} khung giá (${Number(validation.values.hourlyRate).toLocaleString('vi-VN')} đ/giờ) thành công!`
      );
      return res.redirect(303, `/quan-ly/bang-gia?courtId=${validation.values.courtId}`);
    } catch (dbErr) {
      return res.status(409).render('owner/pricing/form', {
        pageTitle: 'Thiết lập bảng giá sân - N01SPORT',
        facilities,
        courts,
        weekdayLabels: courtModel.WEEKDAY_LABELS,
        errors: { general: dbErr.message },
        formData
      });
    }
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  index,
  createForm,
  store
};
