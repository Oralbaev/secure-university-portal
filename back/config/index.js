const path = require('path')

const readVaultSecrets = require('./vault-secrets')

if (process.env.SECRETS_PROVIDER !== 'vault') {
  require('dotenv').config({ path: path.resolve(__dirname, '..', '.env') })
}

const SECRETS_PROVIDER = process.env.SECRETS_PROVIDER || 'env'
if (SECRETS_PROVIDER !== 'env' && SECRETS_PROVIDER !== 'vault') {
  throw new Error('SECRETS_PROVIDER must be env or vault.')
}

const secrets = SECRETS_PROVIDER === 'vault'
  ? readVaultSecrets(process.env.VAULT_SECRETS_FILE || '/run/vault/backend.json')
  : process.env

const config = {
  SECRETS_PROVIDER,
  VAULT_READY_FILE: SECRETS_PROVIDER === 'vault' ? process.env.VAULT_READY_FILE : undefined,
  SECRET_KEY: secrets.SECRET_KEY,
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',
  ADMIN_USERNAME: process.env.ADMIN_USERNAME,
  ADMIN_PASSWORD: secrets.ADMIN_PASSWORD,
  ADMIN_EMAIL: process.env.ADMIN_EMAIL,
  MONGO_DB_URL: secrets.MONGO_DB_URL,
  NODE_ENV: process.env.NODE_ENV,
  PORT: process.env.PORT,
  LOG_LEVEL: process.env.LOG_LEVEL,
  CORS_ORIGINS: (process.env.CORS_ORIGIN || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim()),
  TELEGRAM_BOT_TOKEN: secrets.TELEGRAM_BOT_TOKEN,
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
  PS_CLOUD_URL: process.env.PS_CLOUD_URL,
  PS_CLOUD_ACCESS_KEY: secrets.PS_CLOUD_ACCESS_KEY,
  PS_CLOUD_SECRET_KEY: secrets.PS_CLOUD_SECRET_KEY,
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
