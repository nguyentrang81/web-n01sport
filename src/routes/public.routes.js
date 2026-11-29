const express = require('express');
const pool = require('../config/database');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    const [facilities] = await pool.execute(
      `SELECT f.id, f.code, f.name, f.address, f.ward_name, f.district_label,
              COUNT(c.id) AS court_count
       FROM facilities f
       LEFT JOIN courts c ON c.facility_id = f.id AND c.status = 'ACTIVE'
       WHERE f.status = 'ACTIVE'
       GROUP BY f.id
       ORDER BY f.id ASC
       LIMIT 6`
    );

    const [courts] = await pool.execute(
      `SELECT c.id, c.code, c.name, c.status,
              s.name AS sport_name,
              f.name AS facility_name, f.ward_name,
              (SELECT MIN(cp.hourly_rate)
               FROM court_prices cp
               WHERE cp.court_id = c.id AND cp.approval = 'APPROVED') AS min_rate
       FROM courts c
       JOIN facilities f ON f.id = c.facility_id
       JOIN sport_types s ON s.id = c.sport_type_id
       WHERE c.status = 'ACTIVE' AND f.status = 'ACTIVE'
       ORDER BY c.id ASC
       LIMIT 6`
    );

    return res.render('public/home', {
      pageTitle: 'N01SPORT - Hệ thống quản lý & đặt sân thể thao Đà Nẵng',
      facilities,
      courts
    });
  } catch (error) {
    return next(error);
  }
});

module.exports = router;
