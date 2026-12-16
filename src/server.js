const fs = require('node:fs');
const path = require('node:path');
const app = require('./app');
const env = require('./config/env');
const pool = require('./config/database');
const logger = require('./utils/logger');
const { startExpiryJob } = require('./jobs/expire-bookings.job');
const { ensureOpsDemoData } = require('./utils/ensure-ops-demo');

async function ensureHoldBookingProcedure() {
  try {
    const [[row]] = await pool.execute(
      `SELECT ROUTINE_DEFINITION AS def
       FROM information_schema.ROUTINES
       WHERE ROUTINE_SCHEMA = DATABASE() AND ROUTINE_NAME = 'hold_booking'`
    );
    if (!row || !row.def || !row.def.includes("TIME(p_end+INTERVAL 7 HOUR)>'22:00:00'")) {
      return;
    }
    const sqlPath = path.join(__dirname, '..', 'database', 'migrations', '17_tv2_workflows.sql');
    const sqlText = fs.readFileSync(sqlPath, 'utf8');
    const startIdx = sqlText.indexOf('CREATE PROCEDURE hold_booking(');
    const endIdx = sqlText.indexOf('\nEND$$', startIdx);
    if (startIdx < 0 || endIdx < 0) return;
    const createSql = sqlText.slice(startIdx, endIdx + 4);
    await pool.query('DROP PROCEDURE IF EXISTS hold_booking');
    await pool.query(createSql);
    logger.info('Updated hold_booking stored procedure to fix 22:00 TIME(6) boundary check');
  } catch (err) {
    logger.warn('Could not auto-patch hold_booking procedure:', err.message);
  }
}

async function startServer() {
  try {
    const connection = await pool.getConnection();
    await connection.ping();
    connection.release();
    logger.info(`Connected to MySQL database "${env.db.database}" at ${env.db.host}:${env.db.port}`);
    await ensureHoldBookingProcedure();
    await ensureOpsDemoData();

    app.listen(env.port, () => {
      startExpiryJob();
      logger.info(`N01SPORT server running at http://localhost:${env.port}`);
    });
  } catch (error) {
    logger.error('Failed to connect to MySQL database on startup:', error.message);
    process.exit(1);
  }
}

startServer();
