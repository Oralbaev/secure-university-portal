const { readFileSync } = require('node:fs')
const { MongoClient } = require('mongoose').mongo

function readVaultSecrets(file) {
  let secrets
  try {
    secrets = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new Error('Vault mode requires a readable JSON secret file.')
  }

  if (!secrets || typeof secrets !== 'object' || Array.isArray(secrets)) {
    throw new Error('Vault secret file must contain a JSON object.')
  }
  if (typeof secrets.SECRET_KEY !== 'string' || Buffer.byteLength(secrets.SECRET_KEY.trim()) < 32) {
    throw new Error('Vault SECRET_KEY must contain at least 32 bytes.')
  }

  try {
    const { dbName } = new MongoClient(secrets.MONGO_DB_URL).options
    if (!dbName) throw new Error('Missing MongoDB database name.')
  } catch {
    throw new Error('Vault MONGO_DB_URL must be a valid MongoDB connection URI.')
  }

  return secrets
}

module.exports = readVaultSecrets
