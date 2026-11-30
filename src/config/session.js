const session = require('express-session');
const env = require('./env');

function createSessionMiddleware() {
  return session({
    name: 'n01sport.sid',
    secret: env.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: env.nodeEnv === 'production',
      maxAge: 7 * 24 * 60 * 60 * 1000
    }
  });
}

module.exports = createSessionMiddleware;
