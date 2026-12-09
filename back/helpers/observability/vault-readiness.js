const { statSync } = require('node:fs')

const MAX_AGE_MS = 10_000

function vaultReady(file) {
  if (!file) return true

  try {
    const stat = statSync(file)
    const age = Date.now() - Math.floor(stat.mtimeMs)
    return stat.isFile() && age >= 0 && age <= MAX_AGE_MS
  } catch {
    return false
  }
}

module.exports = vaultReady
