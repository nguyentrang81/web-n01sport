const express = require('express');
const pool = require('../config/database');
const courtModel = require('../models/court.model');
const courtController = require('../controllers/court.controller');

const bookingController = require('../controllers/booking.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');

const router = express.Router();
const customerAccess = [requireAuth, requireRole(ROLES.CUSTOMER, ROLES.COACH)];

router.get('/', async (req, res, next) => {
  try {
    const sportTypes = await courtModel.listSportTypes();
    const courts = await courtModel.searchPublicCourts({});
    const areas = await courtModel.listAreas();

    const [facilities] = await pool.execute(
      `SELECT f.id, f.code, f.name, f.address, a.name AS ward_name, f.contact_phone,
              COUNT(c.id) AS court_count
       FROM facilities f
       JOIN facility_areas a ON a.code=f.area_code
       LEFT JOIN courts c ON c.facility_id = f.id AND c.status = 'ACTIVE'
       WHERE f.status = 'ACTIVE' AND f.code <> 'DEMO_DN'
       GROUP BY f.id,a.code
       ORDER BY f.id ASC
       LIMIT 6`
    );

    return res.render('public/home', {
      pageTitle: 'N01SPORT - Hệ thống đặt sân thể thao Đà Nẵng',
      facilities,
      courts: courts.filter((c) => c.facility_code !== 'DEMO_DN').slice(0, 6),
      sportTypes,
      areas
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/san', courtController.publicSearch);
router.get('/san/:id', courtController.publicShow);
router.get('/san/:id/dat-san', ...customerAccess, bookingController.showCreate);
router.post('/dat-san/bao-gia', ...customerAccess, bookingController.showQuote);
router.post('/dat-san', ...customerAccess, bookingController.store);

module.exports = router;
