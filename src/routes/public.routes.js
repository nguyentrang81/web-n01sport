const express = require('express');
const pool = require('../config/database');
const courtModel = require('../models/court.model');
const courtController = require('../controllers/court.controller');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const sportTypes = await courtModel.listSportTypes();
    const courts = await courtModel.searchPublicCourts({});

    const [facilities] = await pool.execute(
      `SELECT f.id, f.code, f.name, f.address, f.ward_name, f.district_label, f.contact_phone,
              COUNT(c.id) AS court_count
       FROM facilities f
       LEFT JOIN courts c ON c.facility_id = f.id AND c.status = 'ACTIVE'
       WHERE f.status = 'ACTIVE' AND f.code <> 'DEMO_DN'
       GROUP BY f.id
       ORDER BY f.id ASC
       LIMIT 6`
    );

    return res.render('public/home', {
      pageTitle: 'N01SPORT - Hệ thống đặt sân thể thao Đà Nẵng',
      facilities,
      courts: courts.filter((c) => c.facility_code !== 'DEMO_DN').slice(0, 6),
      sportTypes
    });
  } catch (error) {
    return next(error);
  }
});

router.get('/san', courtController.publicSearch);
router.get('/san/:id', courtController.publicShow);

module.exports = router;
