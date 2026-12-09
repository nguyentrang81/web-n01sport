const pool = require('../config/database');
const courts = require('../models/court.model');
const facilityModel = require('../models/facility.model');
const { id, httpError } = require('../utils/booking-time');
const {
  validateFacilityInput,
  validateManagerAppointmentInput
} = require('../middlewares/validate');

const areasUrl = '/chu-he-thong/dia-ban-co-so';

// Preserved TV2 actions (/chu-he-thong/dia-ban-co-so)
async function areas(req, res) {
  const [[facilities], options] = await Promise.all([
    pool.execute(
      `SELECT id,code,name,address,ward_name,area_code FROM facilities
       WHERE code<>'DEMO_DN' ORDER BY name`
    ),
    courts.listAreas()
  ]);
  return res.render('owner/facilities/areas', {
    pageTitle: 'Phường của cơ sở - N01SPORT',
    facilities,
    options
  });
}

async function assignArea(req, res) {
  const facilityId = id(req.params.id);
  const area = typeof req.body.area_code === 'string' ? req.body.area_code : '';
  const [result] = await pool.execute(
    `UPDATE facilities f JOIN facility_areas a ON a.code=?
     SET f.area_code=a.code WHERE f.id=? AND f.code<>'DEMO_DN'`,
    [area, facilityId]
  );
  if (!result.affectedRows) throw httpError(422, 'Cơ sở hoặc mã phường không hợp lệ.');
  req.setFlash('success', 'Đã cập nhật phường của cơ sở.');
  return res.redirect(303, areasUrl);
}

// M-10.1.1: GET /chu-he-thong/co-so
async function index(req, res, next) {
  try {
    const filters = {
      q: typeof req.query.q === 'string' ? req.query.q.trim() : '',
      areaCode: typeof req.query.areaCode === 'string' ? req.query.areaCode.trim() : '',
      status: typeof req.query.status === 'string' ? req.query.status.trim() : ''
    };

    const [facilities, areaOptions] = await Promise.all([
      facilityModel.listFacilitiesForOwner(filters),
      facilityModel.listAreas()
    ]);

    return res.render('owner/facilities/index', {
      pageTitle: 'Quản lý cơ sở thể thao - N01SPORT',
      facilities,
      areaOptions,
      filters
    });
  } catch (error) {
    return next(error);
  }
}

// M-10.1.2: GET /chu-he-thong/co-so/them
async function createForm(req, res, next) {
  try {
    const areaOptions = await facilityModel.listAreas();
    return res.render('owner/facilities/form', {
      pageTitle: 'Thêm cơ sở thể thao mới - N01SPORT',
      isEdit: false,
      facility: null,
      areaOptions,
      districtOptions: facilityModel.CENTRAL_DISTRICTS,
      errors: {},
      formData: {
        code: '',
        name: '',
        address: '',
        area_code: areaOptions[0]?.code || '',
        district_label: 'Hải Châu',
        ward_name: '',
        latitude: '',
        longitude: '',
        contact_phone: ''
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-10.1.2: POST /chu-he-thong/co-so
async function store(req, res, next) {
  try {
    const areaOptions = await facilityModel.listAreas();
    const allowedAreaCodes = areaOptions.map((a) => a.code);
    const validation = validateFacilityInput(req.body, { allowedAreaCodes });

    const formData = {
      code: req.body.code || '',
      name: req.body.name || '',
      address: req.body.address || '',
      area_code: req.body.area_code || '',
      district_label: req.body.district_label || '',
      ward_name: req.body.ward_name || '',
      latitude: req.body.latitude || '',
      longitude: req.body.longitude || '',
      contact_phone: req.body.contact_phone || ''
    };

    if (!validation.isValid) {
      return res.status(422).render('owner/facilities/form', {
        pageTitle: 'Thêm cơ sở thể thao mới - N01SPORT',
        isEdit: false,
        facility: null,
        areaOptions,
        districtOptions: facilityModel.CENTRAL_DISTRICTS,
        errors: validation.errors,
        formData
      });
    }

    try {
      await facilityModel.createFacility({
        actorId: req.user.id,
        ...validation.values
      });
    } catch (dbErr) {
      if (dbErr.field) {
        return res.status(dbErr.status || 409).render('owner/facilities/form', {
          pageTitle: 'Thêm cơ sở thể thao mới - N01SPORT',
          isEdit: false,
          facility: null,
          areaOptions,
          districtOptions: facilityModel.CENTRAL_DISTRICTS,
          errors: { [dbErr.field]: dbErr.message },
          formData
        });
      }
      throw dbErr;
    }

    req.setFlash('success', `Đã thêm cơ sở "${validation.values.name}" (${validation.values.code}) thành công!`);
    return res.redirect(303, '/chu-he-thong/co-so');
  } catch (error) {
    return next(error);
  }
}

// M-10.1.3: GET /chu-he-thong/co-so/:id/sua
async function editForm(req, res, next) {
  try {
    const facilityId = id(req.params.id);
    const [facility, areaOptions] = await Promise.all([
      facilityModel.findById(facilityId),
      facilityModel.listAreas()
    ]);

    if (!facility) {
      throw httpError(404, 'Không tìm thấy cơ sở thể thao.');
    }

    return res.render('owner/facilities/form', {
      pageTitle: `Cập nhật ${facility.name} - N01SPORT`,
      isEdit: true,
      facility,
      areaOptions,
      districtOptions: facilityModel.CENTRAL_DISTRICTS,
      errors: {},
      formData: {
        code: facility.code,
        name: facility.name,
        address: facility.address,
        area_code: facility.area_code || '',
        district_label: facility.district_label || '',
        ward_name: facility.ward_name || '',
        latitude: facility.latitude !== null && facility.latitude !== undefined ? String(facility.latitude) : '',
        longitude: facility.longitude !== null && facility.longitude !== undefined ? String(facility.longitude) : '',
        contact_phone: facility.contact_phone || ''
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-10.1.3: POST /chu-he-thong/co-so/:id
async function update(req, res, next) {
  try {
    const facilityId = id(req.params.id);
    const [facility, areaOptions] = await Promise.all([
      facilityModel.findById(facilityId),
      facilityModel.listAreas()
    ]);

    if (!facility) {
      throw httpError(404, 'Không tìm thấy cơ sở thể thao.');
    }

    const allowedAreaCodes = areaOptions.map((a) => a.code);
    const validation = validateFacilityInput(req.body, { allowedAreaCodes });
    const formData = {
      code: req.body.code || facility.code,
      name: req.body.name || facility.name,
      address: req.body.address || facility.address,
      area_code: req.body.area_code || '',
      district_label: req.body.district_label || '',
      ward_name: req.body.ward_name || '',
      latitude: req.body.latitude ?? '',
      longitude: req.body.longitude ?? '',
      contact_phone: req.body.contact_phone || ''
    };

    if (!validation.isValid) {
      return res.status(422).render('owner/facilities/form', {
        pageTitle: `Cập nhật ${facility.name} - N01SPORT`,
        isEdit: true,
        facility,
        areaOptions,
        districtOptions: facilityModel.CENTRAL_DISTRICTS,
        errors: validation.errors,
        formData
      });
    }

    try {
      await facilityModel.updateFacility({
        actorId: req.user.id,
        facilityId,
        ...validation.values
      });
    } catch (dbErr) {
      if (dbErr.field) {
        return res.status(dbErr.status || 409).render('owner/facilities/form', {
          pageTitle: `Cập nhật ${facility.name} - N01SPORT`,
          isEdit: true,
          facility,
          areaOptions,
          districtOptions: facilityModel.CENTRAL_DISTRICTS,
          errors: { [dbErr.field]: dbErr.message },
          formData
        });
      }
      throw dbErr;
    }

    req.setFlash('success', `Đã cập nhật thông tin cơ sở "${validation.values.name}" thành công.`);
    return res.redirect(303, '/chu-he-thong/co-so');
  } catch (error) {
    return next(error);
  }
}

// M-10.2.1: GET /chu-he-thong/co-so/:id/bo-nhiem
async function assignmentForm(req, res, next) {
  try {
    const facilityId = id(req.params.id);
    const context = await facilityModel.getManagerAppointmentContext(facilityId);
    if (!context) {
      throw httpError(404, 'Không tìm thấy cơ sở thể thao.');
    }

    return res.render('owner/facilities/assignment', {
      pageTitle: `Bổ nhiệm Quản lý — ${context.facility.name} | N01SPORT`,
      ...context,
      errors: {},
      formData: {
        employee_id: '',
        decision_ref: '',
        starts_at: '',
        ends_at: ''
      }
    });
  } catch (error) {
    return next(error);
  }
}

// M-10.2.1: POST /chu-he-thong/co-so/:id/bo-nhiem
async function appointManager(req, res, next) {
  try {
    const facilityId = id(req.params.id);
    const context = await facilityModel.getManagerAppointmentContext(facilityId);
    if (!context) {
      throw httpError(404, 'Không tìm thấy cơ sở thể thao.');
    }

    const validation = validateManagerAppointmentInput(req.body);
    const formData = {
      employee_id: req.body.employee_id || '',
      decision_ref: req.body.decision_ref || '',
      starts_at: req.body.starts_at || '',
      ends_at: req.body.ends_at || ''
    };

    if (!validation.isValid) {
      return res.status(422).render('owner/facilities/assignment', {
        pageTitle: `Bổ nhiệm Quản lý — ${context.facility.name} | N01SPORT`,
        ...context,
        errors: validation.errors,
        formData
      });
    }

    try {
      const result = await facilityModel.appointFacilityManager({
        actorId: req.user.id,
        facilityId,
        ...validation.values
      });

      const prevNote =
        result.endedPreviousCount > 0
          ? ' Nhiệm kỳ quản lý trước đó đã được kết thúc tự động.'
          : '';
      req.setFlash(
        'success',
        `Đã ghi nhận quyết định bổ nhiệm "${result.employee.full_name}" (${result.employee.employee_code}) làm quản lý chính.${prevNote} Quản trị viên hệ thống có thể cấp quyền Quản lý cơ sở theo quyết định này.`
      );
      return res.redirect(303, `/chu-he-thong/co-so/${facilityId}/bo-nhiem`);
    } catch (dbErr) {
      return res.status(dbErr.status || 409).render('owner/facilities/assignment', {
        pageTitle: `Bổ nhiệm Quản lý — ${context.facility.name} | N01SPORT`,
        ...context,
        errors: dbErr.field ? { [dbErr.field]: dbErr.message } : { general: dbErr.message },
        formData
      });
    }
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  areas,
  assignArea,
  index,
  createForm,
  store,
  editForm,
  update,
  assignmentForm,
  appointManager
};
