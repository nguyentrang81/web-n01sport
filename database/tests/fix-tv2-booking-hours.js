/** Diagnose and repair the 22:00 boundary in the existing TV2 test schema.
 * Default/--check is read-only. --apply changes only hold_booking after reproducing
 * the boundary error. Never recreates a schema or deletes booking data.
 */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const mysql = require('mysql2/promise');

const oldBounds = /TIME\(p_start\s*\+\s*INTERVAL 7 HOUR\)\s*<\s*'04:00:00'\s+OR\s+TIME\(p_end\s*\+\s*INTERVAL 7 HOUR\)\s*>\s*'22:00:00'/g;

function repair(source) {
  const matches = source.match(oldBounds) || [];
  if (matches.length !== 1) throw new Error('Unexpected procedure definition; no changes made.');
  return source.replace(oldBounds,
    'TIME_TO_SEC(TIME(p_start+INTERVAL 7 HOUR))<14400\n' +
    '       OR TIME_TO_SEC(TIME(p_end+INTERVAL 7 HOUR))>79200');
}

async function diagnose(connection) {
  // DATETIME(6) matches the procedure parameters, including fractional precision.
  const [rows] = await connection.query(`SELECT
    TIME(p_start+INTERVAL 7 HOUR) AS local_start,
    TIME(p_end+INTERVAL 7 HOUR) AS local_end,
    (TIME(p_start+INTERVAL 7 HOUR)<'04:00:00'
      OR TIME(p_end+INTERVAL 7 HOUR)>'22:00:00') AS old_rejects,
    (TIME_TO_SEC(TIME(p_start+INTERVAL 7 HOUR))<14400
      OR TIME_TO_SEC(TIME(p_end+INTERVAL 7 HOUR))>79200) AS fixed_rejects
    FROM (SELECT CAST('2026-12-05 14:30:00' AS DATETIME(6)) AS p_start,
                 CAST('2026-12-05 15:00:00' AS DATETIME(6)) AS p_end) AS sample`);
  return rows[0];
}

async function main() {
  const mode = process.argv[2] || '--check';
  if (!['--check', '--apply'].includes(mode) || process.argv.length > 3) {
    throw new Error('Usage: node database/tests/fix-tv2-booking-hours.js [--check|--apply]');
  }
  const folder = path.resolve(__dirname, '../../outputs/n01sport-tv2-detail');
  const manifest = JSON.parse(fs.readFileSync(path.join(folder, 'db-manifest.json'), 'utf8'));
  if (!/^n01sport_test_[a-f0-9]{10}$/.test(manifest.database)) {
    throw new Error('A valid TV2 test manifest is required.');
  }
  // Use the existing fixture manifest rather than the default development schema.
  const env = require('../../src/config/env');
  const connection = await mysql.createConnection({
    ...env.db, database: manifest.database, timezone: 'Z', connectTimeout: 5000
  });
  try {
    const diagnostic = await diagnose(connection);
    console.log(JSON.stringify({ database: manifest.database, diagnostic }));
    const [[routine]] = await connection.query('SHOW CREATE PROCEDURE hold_booking');
    const original = routine['Create Procedure'];
    if (!original) throw new Error('Cannot read hold_booking definition; no changes made.');
    const hasOldBounds = (original.match(oldBounds) || []).length === 1;
    if (mode === '--check') {
      console.log(hasOldBounds ? 'Procedure uses the original bounds.' : 'Procedure does not use the original bounds.');
      return;
    }
    if (!hasOldBounds) {
      if (original.includes('TIME_TO_SEC(TIME(p_end+INTERVAL 7 HOUR))>79200')) {
        console.log('Already patched. No changes made.');
        return;
      }
      throw new Error('Unexpected procedure definition; no changes made.');
    }
    if (Number(diagnostic.old_rejects) !== 1 || Number(diagnostic.fixed_rejects) !== 0) {
      throw new Error('Boundary error not reproduced; no changes made.');
    }
    const patched = repair(original);
    // Keep a complete recovery copy before any DDL. No passwords are stored.
    const backup = path.join(folder, 'hold-booking-before-hours-fix-' + Date.now() + '.json');
    fs.writeFileSync(backup, JSON.stringify({ database: manifest.database, ...routine }, null, 2) + '\n', { flag: 'wx' });
    await connection.query('SET SESSION sql_mode = ?', [routine.sql_mode]);
    await connection.query('DROP PROCEDURE hold_booking');
    try {
      await connection.query(patched);
    } catch (error) {
      try {
        await connection.query(original);
        console.error('Patch failed; original procedure restored.');
      } catch {
        console.error('Restore failed. Recovery copy: ' + backup);
      }
      throw error;
    }
    const [[updated]] = await connection.query('SHOW CREATE PROCEDURE hold_booking');
    if (!updated['Create Procedure'].includes('TIME_TO_SEC(TIME(p_end+INTERVAL 7 HOUR))>79200')) {
      throw new Error('Procedure verification failed. Recovery copy: ' + backup);
    }
    console.log('Patched hold_booking. Existing bookings and payments were preserved.');
    console.log('Retry booking through the website; this script did not create a booking.');
  } finally {
    await connection.end();
  }
}

if (require.main === module) main().catch(error => {
  // Do not print the SQL statement, connection config, or credentials.
  console.error('Booking-hours repair: ' + (error.code || error.message));
  process.exitCode = 1;
});
module.exports = { repair, diagnose };
