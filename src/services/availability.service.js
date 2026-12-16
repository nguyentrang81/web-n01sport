const pool = require('../config/database');
const { httpError, dateKey, seconds, clock, localInstant } = require('../utils/booking-time');
const { resolveClubName } = require('../utils/club-name');

const labels = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];
const states = { AVAILABLE: 'Còn trống', CLOSED: 'Ngoài giờ mở cửa', BLOCKED: 'Tạm ngừng', BOOKED: 'Đã đặt', PAST: 'Đã qua', UNPRICED: 'Chưa có giá' };
const blockLabels = { INCIDENT: 'Bảo trì', MAINTENANCE: 'Bảo trì / Chặn theo lịch', SUSPENSION: 'Cơ sở tạm ngừng' };

async function publicCourt(courtId) {
  const [[court]] = await pool.execute(
    `SELECT c.id, c.name, c.code, c.facility_id, c.sport_type_id, st.name AS sport_name,
            f.code AS facility_code, f.name AS facility_name, a.name AS area_name
     FROM courts c
     JOIN facilities f ON f.id=c.facility_id
     JOIN facility_areas a ON a.code=f.area_code
     LEFT JOIN sport_types st ON st.id=c.sport_type_id
     WHERE c.id=? AND c.status='ACTIVE' AND f.status='ACTIVE' AND f.code<>'DEMO_DN'`,
    [courtId]
  );
  if (!court) throw httpError(404, 'Không tìm thấy sân đang hoạt động.');
  court.club_name = resolveClubName(court.facility_code, court.sport_name, court.facility_name);
  return court;
}

function overlaps(start, end, interval) {
  return interval.starts_at < end && start < interval.ends_at;
}

function priceSegments(hours, prices, start, end) {
  let cursor = start;
  let amount = 0;
  while (cursor < end) {
    const openUntil = Math.max(0, ...hours.filter(item => seconds(item.opens_at) <= cursor && cursor < seconds(item.closes_at))
      .map(item => seconds(item.closes_at)));
    if (!openUntil) return { state: 'CLOSED' };

    const rate = prices.find(item => seconds(item.starts_time) <= cursor && cursor < seconds(item.ends_time));
    if (!rate) return { state: 'UNPRICED' };

    const until = Math.min(end, openUntil, seconds(rate.ends_time));
    amount += Number((BigInt(rate.hourly_rate) * BigInt(until - cursor) + 1800n) / 3600n);
    cursor = until;
  }
  return { state: 'AVAILABLE', amount };
}

async function daily(courtId, rawDay) {
  const day = dateKey(rawDay);
  const court = await publicCourt(courtId);
  const weekday = localInstant(day, '12:00').getUTCDay();
  const isoWeekday = weekday || 7;
  const start = localInstant(day, '00:00');
  const end = new Date(+start + 86400000);
  const [[hours], [prices], [booked], [blocked]] = await Promise.all([
    pool.execute(`SELECT opens_at,closes_at FROM court_hours
      WHERE court_id=? AND weekday=? AND valid_from<=? AND (valid_to IS NULL OR ?<valid_to)
      ORDER BY opens_at`, [courtId, isoWeekday, day, day]),
    pool.execute(`SELECT starts_time,ends_time,hourly_rate,decision_note FROM court_prices
      WHERE court_id=? AND weekday=? AND valid_from<=? AND (valid_to IS NULL OR ?<valid_to) AND approval='APPROVED'
      ORDER BY id`, [courtId, isoWeekday, day, day]),
    pool.execute(`SELECT start_at AS starts_at,end_at AS ends_at FROM bookings
      WHERE court_id=? AND start_at<? AND end_at>?
      AND (status IN ('CONFIRMED','CHECKED_IN','COMPLETED') OR (status='PENDING_PAYMENT' AND expires_at>UTC_TIMESTAMP(6)))`,
    [courtId, end, start]),
    pool.execute(`SELECT starts_at,LEAST(ends_at,COALESCE(released_at,ends_at)) AS ends_at,
      IF(incident_id IS NOT NULL,'INCIDENT','MAINTENANCE') AS block_kind FROM court_blocks
      WHERE court_id=? AND starts_at<? AND LEAST(ends_at,COALESCE(released_at,ends_at))>?
      UNION ALL
      SELECT starts_at,COALESCE(ends_at,?),'SUSPENSION' AS block_kind FROM facility_suspensions
      WHERE facility_id=? AND starts_at<? AND (ends_at IS NULL OR ends_at>?)`,
    [courtId, end, start, end, court.facility_id, end, start])
  ]);
  const slots = [];
  const now = new Date();
  for (let opening = 4 * 3600; opening < 22 * 3600; opening += 1800) {
    const startHm = clock(opening);
    const endHm = clock(opening + 1800);
    const startsAt = localInstant(day, startHm);
    const endsAt = localInstant(day, endHm);
    const price = priceSegments(hours, prices, opening, opening + 1800);
    let state = price.state;
    let blockKind = null;
    if (state !== 'CLOSED') {
      if (startsAt <= now) state = 'PAST';
      else {
        const overlapping = blocked.filter(item => overlaps(startsAt, endsAt, item));
        if (overlapping.length) {
          state = 'BLOCKED';
          blockKind = ['INCIDENT','SUSPENSION','MAINTENANCE'].find(kind => overlapping.some(item => item.block_kind === kind)) || null;
        } else if (booked.some(item => overlaps(startsAt, endsAt, item))) state = 'BOOKED';
      }
    }
    slots.push({ startHm, endHm, label: `${startHm} – ${endHm}`, state, blockKind,
      stateLabel: blockLabels[blockKind] || states[state], amount: price.amount ?? null });
  }

  const result = { court, day, isoWeekday, weekdayLabel: labels[weekday], slots, hours, prices };
  return result;
}

async function quote(courtId, interval) {
  const schedule = await daily(courtId, interval.day);
  const slots = schedule.slots.filter(slot => slot.startHm >= interval.start && slot.endHm <= interval.end);
  if (!slots.length || slots.some(slot => slot.state !== 'AVAILABLE')) {
    throw httpError(409, 'Khung giờ đã qua, không còn trống hoặc chưa có giá hợp lệ.');
  }
  const { amount } = priceSegments(schedule.hours, schedule.prices, seconds(interval.start), seconds(interval.end));
  return { court: schedule.court, amount };
}

async function facilityDaily(facilityId, sportTypeId, rawDay) {
  const params = [facilityId];
  let sportClause = '';
  if (sportTypeId) {
    sportClause = ' AND c.sport_type_id=?';
    params.push(sportTypeId);
  }
  const [courts] = await pool.execute(
    `SELECT c.id FROM courts c JOIN facilities f ON f.id=c.facility_id
     WHERE c.facility_id=?${sportClause} AND c.status='ACTIVE' AND f.status='ACTIVE' AND f.code<>'DEMO_DN'
     ORDER BY c.id`,
    params
  );
  return Promise.all(courts.map(row => daily(row.id, rawDay)));
}

module.exports = { publicCourt, daily, facilityDaily, quote, priceSegments };
