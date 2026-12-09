const app = require('./app');
const env = require('./config/env');
const pool = require('./config/database');
const logger = require('./utils/logger');
const { startExpiryJob } = require('./jobs/expire-bookings.job');

async function startServer() {
  try {
    const connection = await pool.getConnection();
    await connection.ping();
    connection.release();
    logger.info(`Connected to MySQL database "${env.db.database}" at ${env.db.host}:${env.db.port}`);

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
