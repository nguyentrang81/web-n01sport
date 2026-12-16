const express = require('express');
const pool = require('../config/database');
const courtModel = require('../models/court.model');
const courtController = require('../controllers/court.controller');

const bookingController = require('../controllers/booking.controller');
const { requireAuth } = require('../middlewares/require-auth');
const { requireRole } = require('../middlewares/require-role');
const { ROLES } = require('../constants/roles');
const { resolveClubName } = require('../utils/club-name');

const router = express.Router();
const customerAccess = [requireAuth];

router.get('/', async (req, res, next) => {
  try {
    const [sportTypes, courts, areas, [facilities]] = await Promise.all([
      courtModel.listSportTypes(),
      courtModel.searchPublicCourts({}),
      courtModel.listAreas(),
      pool.execute(
        `SELECT f.id, f.code, f.name, f.address, a.name AS ward_name, f.contact_phone,
                COUNT(c.id) AS court_count
         FROM facilities f
         JOIN facility_areas a ON a.code=f.area_code
         LEFT JOIN courts c ON c.facility_id = f.id AND c.status = 'ACTIVE'
         WHERE f.status = 'ACTIVE' AND f.code <> 'DEMO_DN'
         GROUP BY f.id,a.code
         ORDER BY f.id ASC
         LIMIT 6`
      )
    ]);

    const visibleCourts = courts.filter((c) => c.facility_code !== 'DEMO_DN');
    const groupedMap = new Map();
    for (const c of visibleCourts) {
      const key = `${c.facility_id}:${c.sport_type_id || c.sport_name}`;
      if (!groupedMap.has(key)) {
        groupedMap.set(key, {
          ...c,
          cluster_name: resolveClubName(c.facility_code, c.sport_name, c.name),
          sub_court_count: 1
        });
      } else {
        const entry = groupedMap.get(key);
        entry.sub_court_count += 1;
        if (c.min_rate !== null && (entry.min_rate === null || Number(c.min_rate) < Number(entry.min_rate))) {
          entry.min_rate = c.min_rate;
        }
        if (c.max_rate !== null && (entry.max_rate === null || Number(c.max_rate) > Number(entry.max_rate))) {
          entry.max_rate = c.max_rate;
        }
      }
    }

    return res.render('public/home', {
      pageTitle: 'N01SPORT - Hệ thống đặt sân thể thao Đà Nẵng',
      facilities,
      courts: Array.from(groupedMap.values()).slice(0, 6),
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
