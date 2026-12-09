const path = require('path')

require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') })

const config = {
  SECRET_KEY: process.env.SECRET_KEY,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: process.env.ADMIN_PASSWORD,
  ADMIN_EMAIL: process.env.ADMIN_EMAIL,
  MONGO_DB_URL: process.env.MONGO_DB_URL,
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
  LOG_LEVEL: process.env.LOG_LEVEL,
  CORS_ORIGINS: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim()),
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
  PS_CLOUD_URL: process.env.PS_CLOUD_URL,
  PS_CLOUD_ACCESS_KEY: process.env.PS_CLOUD_ACCESS_KEY,
  PS_CLOUD_SECRET_KEY: process.env.PS_CLOUD_SECRET_KEY,
  TEMP_FILES_DIR: process.env.TEMP_FILES_DIR,
  // Private storage for student file uploads. Never served statically.
  UPLOAD_DIR: path.resolve(
    __dirname,
    '..',
    process.env.UPLOAD_DIR || 'upload/student-files'
  ),
  MAX_UPLOAD_BYTES: Number(process.env.MAX_UPLOAD_BYTES) || 10 * 1024 * 1024,
  JSON_BODY_LIMIT: process.env.JSON_BODY_LIMIT || '100kb',
  // Set to the number of trusted reverse proxies (e.g. 1) so rate limiting
  // sees the real client IP. Leave unset when the API is reached directly.
  TRUST_PROXY: Number(process.env.TRUST_PROXY) || 0
}

if (
  config.NODE_ENV === 'production' &&
  (!config.SECRET_KEY || Buffer.byteLength(config.SECRET_KEY) < 32)
) {
  throw new Error('SECRET_KEY must contain at least 32 bytes in production')
}

module.exports = config
