const pool = require('../config/database');
const facility = require('./facility.model');
const { httpError } = require('../utils/booking-time');

function matchesServiceType(category, serviceType) {
  if (!serviceType) return true;
  if (serviceType === 'COURT') return category === 'COURT';
  if (serviceType === 'SALE') return category === 'SALE';
  if (serviceType === 'RENT') return category !== 'COURT' && category !== 'SALE';
  if (serviceType === 'SERVICE') return category !== 'COURT';
  return true;
}

async function revenue(user, { facilityId, cluster = '', from, to, groupBy = 'day', serviceType = '' }) {
  const normalizedServiceType = ['COURT', 'SERVICE', 'SALE', 'RENT'].includes(serviceType) ? serviceType : '';
  const facilities = await facility.listAccessibleFacilities(user);
  if (!facilities.length) throw httpError(403, 'Bạn không có quyền xem doanh thu.');
  if (facilityId && !facilities.some((f) => Number(f.id) === facilityId)) {
    throw httpError(403, 'Bạn không quản lý cơ sở này.');
  }
  const clusters = [...new Set(facilities.map((f) => String(f.district_label || f.ward_name || '').trim()).filter(Boolean))];
  const normalizedCluster = clusters.includes(cluster) ? cluster : '';
  const clusterFiltered = normalizedCluster
    ? facilities.filter((f) => String(f.district_label || f.ward_name || '').trim() === normalizedCluster)
    : facilities;
  const selected = facilityId
    ? facilities.filter((f) => Number(f.id) === facilityId)
    : (clusterFiltered.length ? clusterFiltered : facilities);
  const placeholders = selected.map(() => '?').join(',');
  const ids = selected.map((f) => f.id);
  const periodMode = groupBy === 'month' ? 'month' : 'day';
  const periodExpr = periodMode === 'month'
    ? "DATE_FORMAT(posting_date, '%Y-%m')"
    : "DATE_FORMAT(posting_date, '%Y-%m-%d')";

  // Aggregate the existing posting view once. Do not join payment rows to refund attempts.
  const [entries] = await pool.execute(
    `SELECT facility_id, category,
        SUM(CASE WHEN signed_amount > 0 THEN signed_amount ELSE 0 END) AS collected,
        -SUM(CASE WHEN signed_amount < 0 THEN signed_amount ELSE 0 END) AS refunded,
        SUM(signed_amount) AS net
      FROM vw_revenue
      WHERE facility_id IN (${placeholders}) AND posting_date BETWEEN ? AND ?
      GROUP BY facility_id, category
      ORDER BY facility_id, category`,
    [...ids, from, to]
  );

  const [pending] = await pool.execute(
    `SELECT c.facility_id, SUM(q.amount) AS amount
      FROM refund_requests q
      JOIN payments p ON p.id = q.payment_id
      JOIN bookings b ON b.id = p.booking_id
      JOIN courts c ON c.id = b.court_id
      JOIN refunds r ON r.id = (SELECT MAX(r2.id) FROM refunds r2 WHERE r2.request_id = q.id)
      WHERE q.status = 'APPROVED' AND r.status = 'PENDING'
        AND c.facility_id IN (${placeholders})
        AND DATE(q.decided_at + INTERVAL 7 HOUR) BETWEEN ? AND ?
      GROUP BY c.facility_id`,
    [...ids, from, to]
  );

  const [periodEntries] = await pool.execute(
    `SELECT ${periodExpr} AS period, category,
        SUM(CASE WHEN signed_amount > 0 THEN signed_amount ELSE 0 END) AS collected,
        -SUM(CASE WHEN signed_amount < 0 THEN signed_amount ELSE 0 END) AS refunded,
        SUM(signed_amount) AS net
      FROM vw_revenue
      WHERE facility_id IN (${placeholders}) AND posting_date BETWEEN ? AND ?
      GROUP BY period, category
      ORDER BY period DESC, category`,
    [...ids, from, to]
  );

  const totals = {
    collected: 0, refunded: 0, net: 0, pending: 0,
    courtCollected: 0, courtRefunded: 0, courtNet: 0,
    saleNet: 0, rentalNet: 0, serviceNet: 0
  };

  const includeCourtPending = !normalizedServiceType || normalizedServiceType === 'COURT';
  const filteredEntries = entries.filter((e) => matchesServiceType(e.category, normalizedServiceType));
  const filteredPeriods = periodEntries.filter((e) => matchesServiceType(e.category, normalizedServiceType));

  const rows = selected.map((f) => {
    const groups = filteredEntries.filter((e) => Number(e.facility_id) === Number(f.id));
    const row = {
      facilityId: Number(f.id),
      name: f.name,
      collected: 0,
      refunded: 0,
      net: 0,
      pending: includeCourtPending
        ? Number(pending.find((p) => Number(p.facility_id) === Number(f.id))?.amount || 0)
        : 0,
      courtCollected: 0,
      courtRefunded: 0,
      courtNet: 0,
      saleNet: 0,
      rentalNet: 0,
      serviceNet: 0,
      categories: groups
    };
    for (const e of groups) {
      const col = Number(e.collected || 0);
      const ref = Number(e.refunded || 0);
      const net = Number(e.net || 0);
      row.collected += col;
      row.refunded += ref;
      row.net += net;
      if (e.category === 'COURT') {
        row.courtCollected += col;
        row.courtRefunded += ref;
        row.courtNet += net;
      } else if (e.category === 'SALE') {
        row.saleNet += net;
        row.serviceNet += net;
      } else {
        row.rentalNet += net;
        row.serviceNet += net;
      }
    }
    for (const key of Object.keys(totals)) {
      totals[key] += row[key];
    }
    return row;
  });

  const periodMap = new Map();
  for (const e of filteredPeriods) {
    if (!e.period) continue;
    if (!periodMap.has(e.period)) {
      periodMap.set(e.period, {
        period: e.period,
        collected: 0,
        refunded: 0,
        courtNet: 0,
        saleNet: 0,
        serviceNet: 0,
        net: 0
      });
    }
    const bucket = periodMap.get(e.period);
    const col = Number(e.collected || 0);
    const ref = Number(e.refunded || 0);
    const net = Number(e.net || 0);
    bucket.collected += col;
    bucket.refunded += ref;
    bucket.net += net;
    if (e.category === 'COURT') bucket.courtNet += net;
    else {
      if (e.category === 'SALE') bucket.saleNet += net;
      bucket.serviceNet += net;
    }
  }

  return {
    facilities,
    clusters,
    cluster: normalizedCluster,
    facilityId: facilityId || '',
    from,
    to,
    groupBy: periodMode,
    serviceType: normalizedServiceType,
    rows,
    totals,
    periodSeries: Array.from(periodMap.values()),
    basis: 'Ngày thu và ngày hoàn thành công theo giờ Việt Nam (Asia/Ho_Chi_Minh)'
  };
}

module.exports = { revenue };
