// Synchronize existing schedules without recreating the database or bookings.
// Default is read-only; --apply writes, --fixture targets the existing TV2 manifest.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const OPEN = '04:00:00';
const CLOSE = '22:00:00';

function gaps(rows, startKey, endKey) {
  let cursor = OPEN;
  const result = [];
  for (const row of [...rows].sort((a, b) => a[startKey].localeCompare(b[startKey]))) {
    const start = row[startKey] < OPEN ? OPEN : row[startKey];
    const end = row[endKey] > CLOSE ? CLOSE : row[endKey];
    if (end <= cursor || start >= CLOSE) continue;
    if (cursor < start) result.push([cursor, start]);
    if (end > cursor) cursor = end;
  }
  if (cursor < CLOSE) result.push([cursor, CLOSE]);
  return result;
}

function plan(courts, hours, prices, day) {
  const result = { trimHours: [], hours: [], prices: [], unpriced: [] };
  for (const row of hours) {
    if (row.valid_to && row.valid_to <= day) continue;
    const opens = row.opens_at < OPEN ? OPEN : row.opens_at;
    const closes = row.closes_at > CLOSE ? CLOSE : row.closes_at;
    if (opens >= closes) throw new Error('Opening rule entirely outside 04:00-22:00: ' + row.id);
    if (opens !== row.opens_at || closes !== row.closes_at) result.trimHours.push({ id: row.id, opens, closes });
  }
  for (const court of courts) for (let weekday = 1; weekday <= 7; weekday++) {
    const hs = hours.filter(row => Number(row.court_id) === Number(court.id) && Number(row.weekday) === weekday && (!row.valid_to || row.valid_to > day));
    const ps = prices.filter(row => Number(row.court_id) === Number(court.id) && Number(row.weekday) === weekday && (!row.valid_to || row.valid_to > day));
    const boundaries = [...new Set([day, ...[...hs, ...ps].flatMap(row => [row.valid_from, row.valid_to]).filter(value => value && value > day)])].sort();
    for (let index = 0; index < boundaries.length; index++) {
      const from = boundaries[index], to = boundaries[index + 1] || null;
      const applies = row => row.valid_from <= from && (!row.valid_to || from < row.valid_to);
      for (const [start, end] of gaps(hs.filter(applies), 'opens_at', 'closes_at')) {
        result.hours.push({ courtId: court.id, weekday, start, end, from, to });
      }
      const activePrices = ps.filter(applies).sort((a, b) => a.starts_time.localeCompare(b.starts_time));
      if (!activePrices.length) {
        // Do not invent a rate for intentionally unpriced fixture courts/dates.
        result.unpriced.push({ courtId: court.id, weekday, from, to });
        continue;
      }
      for (const [start, end] of gaps(activePrices, 'starts_time', 'ends_time')) {
        const source = activePrices.filter(row => row.ends_time <= start).at(-1) || activePrices[0];
        result.prices.push({ courtId: court.id, weekday, start, end, from, to, rate: source.hourly_rate, sourceId: source.id });
      }
    }
  }
  return result;
}

async function synchronize(connection, apply, options = {}) {
  let stage = 'read schedules';
  await connection.beginTransaction();
  try {
    // Match booking workflow lock order; concurrent writes wait until the sync completes.
    const [courts] = await connection.query('SELECT id,facility_id FROM courts ORDER BY id FOR UPDATE');
    const [[{ day }]] = await connection.query("SELECT DATE_FORMAT(UTC_TIMESTAMP()+INTERVAL 7 HOUR,'%Y-%m-%d') AS day");
    const [hours] = await connection.query("SELECT *,DATE_FORMAT(valid_from,'%Y-%m-%d') AS valid_from,DATE_FORMAT(valid_to,'%Y-%m-%d') AS valid_to FROM court_hours ORDER BY id FOR UPDATE");
    const [prices] = await connection.query("SELECT *,DATE_FORMAT(valid_from,'%Y-%m-%d') AS valid_from,DATE_FORMAT(valid_to,'%Y-%m-%d') AS valid_to FROM court_prices WHERE approval='APPROVED' ORDER BY id FOR UPDATE");
    const changes = plan(courts, hours, prices, day);
    console.log(JSON.stringify({ courts: courts.length, trimHours: changes.trimHours.length, addHours: changes.hours.length, addPrices: changes.prices.length, unpricedPeriods: changes.unpriced.length }));
    if (!apply) { await connection.rollback(); return; }
    let owner;
    if (changes.prices.length) {
      stage = 'find approving owner';
      const [[row]] = await connection.query("SELECT id FROM users WHERE status='ACTIVE' AND has_effective_role(id,'OWNER',NULL,UTC_TIMESTAMP(6)) ORDER BY id LIMIT 1");
      if (!row) throw new Error('An active OWNER is required to approve supplemental prices.');
      owner = row.id;
    }
    stage = 'prepare backup';
    const folder = options.backupDirectory || path.resolve(__dirname, '../outputs/service-hours');
    fs.mkdirSync(folder, { recursive: true });
    const [[{ db_name: database }]] = await connection.query('SELECT DATABASE() AS db_name');
    const backup = path.join(folder, 'before-sync-' + Date.now() + '.json');
    fs.writeFileSync(backup, JSON.stringify({ database, day, hours, prices, changes }, null, 2), { flag: 'wx' });
    stage = 'update opening hours';
    for (const row of changes.trimHours) await connection.execute('UPDATE court_hours SET opens_at=?,closes_at=? WHERE id=?', [row.opens, row.closes, row.id]);
    for (const row of changes.hours) await connection.execute(
      'INSERT INTO court_hours(court_id,weekday,opens_at,closes_at,valid_from,valid_to) VALUES(?,?,?,?,?,?)',
      [row.courtId,row.weekday,row.start,row.end,row.from,row.to]);
    stage = 'add supplemental prices';
    for (const row of changes.prices) await connection.execute(
      `INSERT INTO court_prices(court_id,proposed_by,decided_by,weekday,starts_time,ends_time,hourly_rate,valid_from,valid_to,approval,decided_at,decision_note)
       VALUES(?,?,?,?,?,?,?,?,?,'APPROVED',UTC_TIMESTAMP(6),?)`,
      [row.courtId,owner,owner,row.weekday,row.start,row.end,row.rate,row.from,row.to,'Đồng bộ giờ phục vụ 04:00-22:00; giữ đơn giá từ bản ' + row.sourceId]);
    stage = 'verify schedules';
    const [updatedHours] = await connection.query("SELECT *,DATE_FORMAT(valid_from,'%Y-%m-%d') AS valid_from,DATE_FORMAT(valid_to,'%Y-%m-%d') AS valid_to FROM court_hours");
    const [updatedPrices] = await connection.query("SELECT *,DATE_FORMAT(valid_from,'%Y-%m-%d') AS valid_from,DATE_FORMAT(valid_to,'%Y-%m-%d') AS valid_to FROM court_prices WHERE approval='APPROVED'");
    const remaining = plan(courts, updatedHours, updatedPrices, day);
    if (remaining.hours.length || remaining.trimHours.length || remaining.prices.length) throw new Error('Post-sync verification failed; rolling back.');
    stage = 'commit';
    await connection.commit();
    console.log('Applied 04:00-22:00. Bookings, payments and incident blocks preserved. Backup: ' + backup);
    if (changes.unpriced.length) console.log('Some periods have no source price; configure their rates through the owner pricing page.');
  } catch (error) {
    error.syncStage = stage;
    await connection.rollback();
    throw error;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.some(arg => !['--apply','--check','--fixture'].includes(arg)) || (args.includes('--apply') && args.includes('--check'))) throw new Error('Usage: node database/sync-service-hours.js [--check|--apply] [--fixture]');
  const env = require('../src/config/env');
  let database = env.db.database;
  if (args.includes('--fixture')) {
    const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../outputs/n01sport-tv2-detail/db-manifest.json'), 'utf8'));
    if (!/^n01sport_test_[a-f0-9]{10}$/.test(manifest.database)) throw new Error('Invalid TV2 manifest.');
    database = manifest.database;
  }
  console.log('Target database: ' + database);
  const connection = await require('mysql2/promise').createConnection({ ...env.db, database, timezone: 'Z', connectTimeout: 3000 });
  try { await synchronize(connection, args.includes('--apply')); }
  finally { await connection.end(); }
}
if (require.main === module) main().catch(error => {
  console.error('Service-hours sync: ' + (error.code || error.message) + (error.syncStage ? ' [step: ' + error.syncStage + ']' : ''));
  process.exitCode = 1;
});
module.exports = { plan, gaps, synchronize };
