require('dotenv').config();

const env = {
  port: Number(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  sessionSecret: process.env.SESSION_SECRET || 'n01sport-dev-secret-key',
  db: {
    host: process.env.DB_HOST || process.env.MYSQLHOST || '127.0.0.1',
    port: Number(process.env.DB_PORT || process.env.MYSQLPORT) || 3306,
    database: process.env.DB_NAME || process.env.MYSQLDATABASE || 'n01sport_dev',
    user: process.env.DB_USER || process.env.MYSQLUSER || 'root',
    password: process.env.DB_PASSWORD ?? process.env.MYSQLPASSWORD ?? '',
    ssl: process.env.DB_SSL === 'true'
  },
  google: {
    clientId: process.env.GOOGLE_CLIENT_ID || '',
    clientSecret: process.env.GOOGLE_CLIENT_SECRET || '',
    callbackUrl:
      process.env.GOOGLE_CALLBACK_URL || 'http://localhost:3000/auth/google/callback'
  },
  vietqr: {
    bank: (process.env.VIETQR_BANK || '').trim(),
    accountNo: (process.env.VIETQR_ACCOUNT_NO || '').trim(),
    accountName: (process.env.VIETQR_ACCOUNT_NAME || '').trim()
  },
  sepay: {
    webhookKey: (process.env.SEPAY_WEBHOOK_KEY || '').trim()
  }
};

module.exports = env;
