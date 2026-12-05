const express = require('express');
const availability = require('../services/availability.service');
const { id } = require('../utils/booking-time');

const router = express.Router();

router.get('/san/:id/lich-trong', async (req,res) => {
  const schedule = await availability.daily(id(req.params.id), req.query.ngay);
  return res.json({ courtId:schedule.court.id, date:schedule.day, timeZone:'Asia/Ho_Chi_Minh', slots:schedule.slots });
});

module.exports = router;
