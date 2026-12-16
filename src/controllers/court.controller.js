const availability = require('../services/availability.service');
const { clock, dateKey, id, httpError, localInstant } = require('../utils/booking-time');
const courtModel = require('../models/court.model');
const facilityModel = require('../models/facility.model');
const {
  validateCourtInput,
  validateOperatingHoursInput
} = require('../middlewares/validate');

function getVietnamTodayString() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function getMondayAndSunday(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) {
    return getMondayAndSunday(getVietnamTodayString());
  }
  const day = d.getUTCDay(); // 0 = Sun, 1..6 = Mon..Sat
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(d);
  mon.setUTCDate(d.getUTCDate() + diffToMon);

  const days = [];
  for (let i = 0; i < 7; i++) {
    const cur = new Date(mon);
    cur.setUTCDate(mon.getUTCDate() + i);
    const ymd = cur.toISOString().slice(0, 10);
    const isoWeekday = i + 1;
    days.push({
      date: ymd,
      weekday: isoWeekday,
      label: courtModel.WEEKDAY_LABELS[isoWeekday],
      shortDate: ymd.split('-').reverse().slice(0, 2).join('/')
    });
  }

  return {
    fromDate: days[0].date,
    toDate: days[6].date,
    prevWeekDate: new Date(mon.getTime() - 7 * 86400000).toISOString().slice(0, 10),
    nextWeekDate: new Date(mon.getTime() + 7 * 86400000).toISOString().slice(0, 10),
    days
  };
}

// GET /quan-ly (Management Dashboard)
async function dashboard(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const courts = await courtModel.listCourtsForUser(req.user, {});
    const prices = await courtModel.listActivePrices({ user: req.user });

    return res.render('management/dashboard', {
      pageTitle: 'Bảng điều khiển Quản lý - N01SPORT',
      facilities,
      courts,
      activePriceCount: prices.length,
      isOwner: facilityModel.hasGlobalOwnerAccess(req.user)
    });
  } catch (error) {
    return next(error);
  }
}

// M-2.1.1: GET /quan-ly/san
async function index(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const sportTypes = await courtModel.listSportTypes();

    const filters = {
      q: req.query.q || '',
      facilityId: req.query.facilityId || '',
      sportTypeId: req.query.sportTypeId || '',
      status: req.query.status || ''
    };

    const courts = await courtModel.listCourtsForUser(req.user, filters);

    return res.render('management/courts/index', {
      pageTitle: 'Quản lý danh sách sân - N01SPORT',
      courts,
      facilities,
      sportTypes,
      filters,
      isOwner: facilityModel.hasGlobalOwnerAccess(req.user)
    });
  } catch (error) {
    return next(error);
  }
}

function buildSubCourtIdentity(baseCode, baseName, index, total) {
  if (total <= 1) return { code: baseCode, name: baseName };
  const codeMatch = /^(.*?)(\d+)$/.exec(baseCode);
  let code;
  if (codeMatch) {
    const num = Number(codeMatch[2]) + index;
    code = `${codeMatch[1]}${String(num).padStart(codeMatch[2].length, '0')}`;
  } else {
    code = `${baseCode}_${String(index + 1).padStart(2, '0')}`;
  }

  const nameMatch = /^(.*?)(\d+)$/.exec(baseName);
  let name;
  if (nameMatch) {
    const num = Number(nameMatch[2]) + index;
    name = `${nameMatch[1]}${String(num).padStart(nameMatch[2].length, '0')}`;
  } else {
    name = `${baseName} ${String(index + 1).padStart(2, '0')}`;
  }
  return { code, name };
}

// M-2.1.2: GET /quan-ly/san/them
async function createForm(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const sportTypes = await courtModel.listSportTypes();
    const amenities = await courtModel.listAmenities();
    const preFacilityId = req.query.facilityId && facilities.some((f) => String(f.id) === String(req.query.facilityId))
      ? String(req.query.facilityId)
      : (facilities[0]?.id || '');
    const preSportId = req.query.sportTypeId && sportTypes.some((s) => String(s.id) === String(req.query.sportTypeId))
      ? String(req.query.sportTypeId)
      : (sportTypes[0]?.id || '');

    return res.render('management/courts/form', {
      pageTitle: 'Thêm sân thể thao mới - N01SPORT',
      isEdit: false,
      court: null,
      facilities,
      sportTypes,
      amenities,
      errors: {},
      formData: {
        facility_id: preFacilityId,
        sport_type_id: preSportId,
        code: typeof req.query.code === 'string' ? req.query.code : '',
        name: typeof req.query.name === 'string' ? req.query.name : '',
        sub_court_count: 1,
        description: '',
        amenity_ids: amenities.map((a) => Number(a.id))
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-2.1.2: POST /quan-ly/san
async function store(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const sportTypes = await courtModel.listSportTypes();
    const amenities = await courtModel.listAmenities();
    const validation = validateCourtInput(req.body, { isCreate: true });

    const rawSubCount = req.body.sub_court_count !== undefined && req.body.sub_court_count !== ''
      ? Number(req.body.sub_court_count)
      : 1;
    const subCourtCount = Number.isInteger(rawSubCount) && rawSubCount >= 1 && rawSubCount <= 12 ? rawSubCount : null;

    const formData = {
      facility_id: req.body.facility_id || '',
      sport_type_id: req.body.sport_type_id || '',
      code: req.body.code || '',
      name: req.body.name || '',
      sub_court_count: req.body.sub_court_count || 1,
      description: req.body.description || '',
      amenity_ids: validation.values.amenityIds
    };

    if (!subCourtCount) {
      validation.isValid = false;
      validation.errors.sub_court_count = 'Số lượng sân con phải là số nguyên từ 1 đến 12.';
    }

    if (!validation.isValid) {
      return res.status(422).render('management/courts/form', {
        pageTitle: 'Thêm sân thể thao mới - N01SPORT',
        isEdit: false,
        court: null,
        facilities,
        sportTypes,
        amenities,
        errors: validation.errors,
        formData
      });
    }

    // Check facility permission
    if (!facilityModel.canAccessFacility(req.user, validation.values.facilityId)) {
      return res.status(403).render('errors/403', {
        pageTitle: 'Không có quyền trên cơ sở này - N01SPORT',
        message: 'Bạn chỉ được phép thêm sân cho cơ sở thuộc phạm vi quản lý được giao.'
      });
    }

    const targetFacility = await facilityModel.findById(validation.values.facilityId);
    if (!targetFacility) {
      return res.status(422).render('management/courts/form', {
        pageTitle: 'Thêm sân thể thao mới - N01SPORT',
        isEdit: false,
        court: null,
        facilities,
        sportTypes,
        amenities,
        errors: { facility_id: 'Cơ sở đã chọn không tồn tại.' },
        formData
      });
    }

    const createdNames = [];
    try {
      for (let i = 0; i < subCourtCount; i += 1) {
        const item = buildSubCourtIdentity(validation.values.code, validation.values.name, i, subCourtCount);
        await courtModel.createCourt({
          actorId: req.user.id,
          facilityId: validation.values.facilityId,
          sportTypeId: validation.values.sportTypeId,
          code: item.code,
          name: item.name,
          description: validation.values.description,
          amenityIds: validation.values.amenityIds
        });
        createdNames.push(`${item.name} (${item.code})`);
      }
    } catch (dbErr) {
      if (dbErr.field === 'code') {
        return res.status(409).render('management/courts/form', {
          pageTitle: 'Thêm sân thể thao mới - N01SPORT',
          isEdit: false,
          court: null,
          facilities,
          sportTypes,
          amenities,
          errors: { code: dbErr.message },
          formData
        });
      }
      throw dbErr;
    }

    req.setFlash(
      'success',
      subCourtCount > 1
        ? `Đã thêm ${createdNames.length} sân con thành công: ${createdNames[0]} … ${createdNames[createdNames.length - 1]}!`
        : `Đã thêm sân "${validation.values.name}" (${validation.values.code}) thành công!`
    );
    return res.redirect(303, '/quan-ly/san');
  } catch (error) {
    return next(error);
  }
}

// M-2.1.3: GET /quan-ly/san/:id/sua
async function editForm(req, res, next) {
  try {
    const courtId = Number(req.params.id);
    const court = await courtModel.findCourtById(courtId);
    if (!court) {
      return res.status(404).render('errors/404', {
        pageTitle: 'Không tìm thấy sân - N01SPORT',
        requestedUrl: req.originalUrl
      });
    }

    if (!facilityModel.canAccessFacility(req.user, court.facility_id)) {
      return res.status(403).render('errors/403', {
        pageTitle: 'Không có quyền quản lý sân này - N01SPORT',
        message: 'Sân thể thao này thuộc cơ sở ngoài phạm vi quản lý của bạn.'
      });
    }

    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const sportTypes = await courtModel.listSportTypes();
    const amenities = await courtModel.listAmenities();

    return res.render('management/courts/form', {
      pageTitle: `Chỉnh sửa ${court.name} - N01SPORT`,
      isEdit: true,
      court,
      facilities,
      sportTypes,
      amenities,
      weekdayLabels: courtModel.WEEKDAY_LABELS,
      todayStr: getVietnamTodayString(),
      errors: {},
      hourErrors: {},
      formData: {
        facility_id: court.facility_id,
        sport_type_id: court.sport_type_id,
        code: court.code,
        name: court.name,
        description: court.description || '',
        amenity_ids: court.amenityIds
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-2.1.3: POST /quan-ly/san/:id
async function update(req, res, next) {
  try {
    const courtId = Number(req.params.id);
    const court = await courtModel.findCourtById(courtId);
    if (!court) {
      return res.status(404).render('errors/404', {
        pageTitle: 'Không tìm thấy sân - N01SPORT',
        requestedUrl: req.originalUrl
      });
    }

    if (!facilityModel.canAccessFacility(req.user, court.facility_id)) {
      return res.status(403).render('errors/403', {
        pageTitle: 'Không có quyền quản lý sân này - N01SPORT',
        message: 'Sân thể thao này thuộc cơ sở ngoài phạm vi quản lý của bạn.'
      });
    }

    // Disallow changing facility_id to another facility
    if (req.body.facility_id && Number(req.body.facility_id) !== Number(court.facility_id)) {
      return res.status(403).render('errors/403', {
        pageTitle: 'Không được phép đổi cơ sở của sân - N01SPORT',
        message: 'Theo quy tắc toàn vẹn lịch sử giao dịch, sân đã tạo không được phép chuyển sang cơ sở khác.'
      });
    }

    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const sportTypes = await courtModel.listSportTypes();
    const amenities = await courtModel.listAmenities();
    const validation = validateCourtInput(req.body, { isCreate: false });

    const formData = {
      facility_id: court.facility_id,
      sport_type_id: req.body.sport_type_id || court.sport_type_id,
      code: req.body.code || court.code,
      name: req.body.name || court.name,
      description: req.body.description || '',
      amenity_ids: validation.values.amenityIds
    };

    if (!validation.isValid) {
      return res.status(422).render('management/courts/form', {
        pageTitle: `Chỉnh sửa ${court.name} - N01SPORT`,
        isEdit: true,
        court,
        facilities,
        sportTypes,
        amenities,
        weekdayLabels: courtModel.WEEKDAY_LABELS,
        todayStr: getVietnamTodayString(),
        errors: validation.errors,
        hourErrors: {},
        formData
      });
    }

    try {
      await courtModel.updateCourt({
        actorId: req.user.id,
        courtId,
        sportTypeId: validation.values.sportTypeId,
        code: validation.values.code,
        name: validation.values.name,
        description: validation.values.description,
        amenityIds: validation.values.amenityIds
      });
    } catch (dbErr) {
      if (dbErr.field === 'code') {
        return res.status(409).render('management/courts/form', {
          pageTitle: `Chỉnh sửa ${court.name} - N01SPORT`,
          isEdit: true,
          court,
          facilities,
          sportTypes,
          amenities,
          weekdayLabels: courtModel.WEEKDAY_LABELS,
          todayStr: getVietnamTodayString(),
          errors: { code: dbErr.message },
          hourErrors: {},
          formData
        });
      }
      throw dbErr;
    }

    req.setFlash('success', `Đã cập nhật thông tin sân "${validation.values.name}" thành công.`);
    return res.redirect(303, `/quan-ly/san/${courtId}/sua`);
  } catch (error) {
    return next(error);
  }
}

// M-2.2.2: POST /quan-ly/san/:id/gio-hoat-dong
async function updateOperatingHours(req, res, next) {
  try {
    const courtId = Number(req.params.id);
    const court = await courtModel.findCourtById(courtId);
    if (!court) {
      return res.status(404).render('errors/404', {
        pageTitle: 'Không tìm thấy sân - N01SPORT',
        requestedUrl: req.originalUrl
      });
    }

    if (!facilityModel.canAccessFacility(req.user, court.facility_id)) {
      return res.status(403).render('errors/403', {
        pageTitle: 'Không có quyền thiết lập giờ hoạt động - N01SPORT',
        message: 'Bạn không có quyền quản lý trên cơ sở của sân này.'
      });
    }

    const validation = validateOperatingHoursInput(req.body);
    if (!validation.isValid) {
      const firstErr = Object.values(validation.errors)[0];
      req.setFlash('error', firstErr || 'Dữ liệu giờ hoạt động không hợp lệ.');
      const redirectBack = req.body.return_to === 'calendar'
        ? `/quan-ly/lich-san?courtId=${courtId}`
        : `/quan-ly/san/${courtId}/sua`;
      return res.redirect(303, redirectBack);
    }

    await courtModel.configureCourtOperatingHours({
      actorId: req.user.id,
      courtId,
      facilityId: court.facility_id,
      weekdays: validation.values.weekdays,
      opensAt: validation.values.opensAt,
      closesAt: validation.values.closesAt,
      validFrom: validation.values.validFrom,
      validTo: validation.values.validTo
    });

    req.setFlash(
      'success',
      `Đã cập nhật giờ hoạt động (${validation.values.opensAt.slice(0, 5)} – ${validation.values.closesAt.slice(0, 5)}) cho sân ${court.name}.`
    );

    const redirectUrl = req.body.return_to === 'calendar'
      ? `/quan-ly/lich-san?courtId=${courtId}`
      : `/quan-ly/san/${courtId}/sua`;
    return res.redirect(303, redirectUrl);
  } catch (error) {
    return next(error);
  }
}

// M-2.2.1: GET /quan-ly/lich-san
async function calendar(req, res, next) {
  try {
    const facilities = await facilityModel.listAccessibleFacilities(req.user);
    const courts = await courtModel.listCourtsForUser(req.user, {
      facilityId: req.query.facilityId || ''
    });

    const selectedCourtId = Number(req.query.courtId) || (courts[0] ? Number(courts[0].id) : 0);
    let selectedCourt = null;
    if (selectedCourtId) {
      selectedCourt = await courtModel.findCourtById(selectedCourtId);
      if (selectedCourt && !facilityModel.canAccessFacility(req.user, selectedCourt.facility_id)) {
        selectedCourt = null;
      }
    }

    const baseDate = req.query.date || getVietnamTodayString();
    const weekRange = getMondayAndSunday(baseDate);

    let calendarData = { hours: [], bookings: [], blocks: [] };
    if (selectedCourt) {
      calendarData = await courtModel.getCourtCalendarData({
        courtId: selectedCourt.id,
        fromDate: weekRange.fromDate,
        toDate: weekRange.toDate
      });
    }

    return res.render('management/courts/calendar', {
      pageTitle: 'Lịch hoạt động sân - N01SPORT',
      facilities,
      courts,
      selectedCourt,
      selectedFacilityId: req.query.facilityId || (selectedCourt ? selectedCourt.facility_id : ''),
      baseDate,
      weekRange,
      clock,
      localInstant,
      calendarData,
      weekdayLabels: courtModel.WEEKDAY_LABELS,
      todayStr: getVietnamTodayString()
    });
  } catch (error) {
    return next(error);
  }
}

// Public: GET /san (Alobo-style court directory & search)
async function publicSearch(req, res) {
  const [sportTypes, areas] = await Promise.all([courtModel.listSportTypes(), courtModel.listAreas()]);
  const scalar = value => typeof value === 'string' ? value.trim() : '';
  const price = value => {
    const normalized = scalar(value);
    if (!normalized) return undefined;
    if (!/^\d{1,12}$/.test(normalized)) throw httpError(422, 'Giá lọc phải là số nguyên VND.');
    return Number(normalized);
  };
  const filters = {
    q: scalar(req.query.q).slice(0, 120),
    mon: scalar(req.query.mon),
    khuVuc: scalar(req.query.khuVuc),
    facilityId: req.query.facilityId ? id(req.query.facilityId) : undefined,
    minPrice: price(req.query.minPrice),
    maxPrice: price(req.query.maxPrice),
    day: dateKey(req.query.ngay),
    sort: scalar(req.query.sort),
    page: req.query.page ? Math.min(id(req.query.page), 100000) : 1
  };
  if (filters.khuVuc && !areas.some(area => area.code === filters.khuVuc)) {
    throw httpError(422, 'Mã phường không thuộc danh mục.');
  }
  if (filters.mon && !sportTypes.some(sport => String(sport.id) === filters.mon)) {
    throw httpError(422, 'Môn thể thao không hợp lệ.');
  }
  if (filters.minPrice !== undefined && filters.maxPrice !== undefined && filters.minPrice > filters.maxPrice) {
    throw httpError(422, 'Giá tối thiểu phải nhỏ hơn hoặc bằng giá tối đa.');
  }
  const { rows: courts, total, pages } = await courtModel.searchPublicCourts(filters);
  const pageUrl = page => {
    const params = new URLSearchParams(Object.entries({ ...filters, ngay: filters.day, page })
      .filter(([key,value]) => key !== 'day' && value !== '' && value !== undefined));
    return '/san?' + params.toString();
  };
  return res.render('public/courts/index', {
    pageTitle: 'Tìm kiếm và đặt sân thể thao Đà Nẵng - N01SPORT',
    courts, sportTypes, areas, filters, total, pages, pageUrl
  });
}

async function publicShow(req, res) {
  const courtId = id(req.params.id);
  const dailySchedule = await availability.daily(courtId, req.query.ngay);
  const [court, nearby, images] = await Promise.all([
    courtModel.findCourtById(courtId),
    courtModel.searchPublicCourts({ facilityId: dailySchedule.court.facility_id, day: dailySchedule.day }),
    courtModel.listImages(courtId)
  ]);
  if (!court) throw httpError(404, 'Không tìm thấy sân.');
  const rates = dailySchedule.prices.map(price => Number(price.hourly_rate));
  court.min_rate = rates.length ? Math.min(...rates) : null;
  court.max_rate = rates.length ? Math.max(...rates) : null;
  return res.render('public/courts/show', {
    pageTitle: `${court.name} - ${court.facility_name} | N01SPORT`,
    court, images, areaName: dailySchedule.court.area_name, selectedDate: dailySchedule.day,
    todayStr: getVietnamTodayString(), dailySchedule, siblingCourts: nearby.filter(item => Number(item.id) !== courtId),
    weekdayLabels: courtModel.WEEKDAY_LABELS,
    canManageThisCourt: facilityModel.getManagedFacilityIds(req.user).includes(Number(court.facility_id)),
    isOwner: facilityModel.hasGlobalOwnerAccess(req.user)
  });
}

module.exports = {
  dashboard,
  index,
  createForm,
  store,
  editForm,
  update,
  updateOperatingHours,
  calendar,
  publicSearch,
  publicShow
};
