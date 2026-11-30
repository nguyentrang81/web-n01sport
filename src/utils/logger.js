const logger = {
  info(message, meta) {
    if (meta !== undefined) {
      console.log(`[INFO] ${message}`, meta);
    } else {
      console.log(`[INFO] ${message}`);
    }
  },
  warn(message, meta) {
    if (meta !== undefined) {
      console.warn(`[WARN] ${message}`, meta);
    } else {
      console.warn(`[WARN] ${message}`);
    }
  },
  error(message, meta) {
    if (meta !== undefined) {
      console.error(`[ERROR] ${message}`, meta);
    } else {
      console.error(`[ERROR] ${message}`);
    }
  }
};

module.exports = logger;
