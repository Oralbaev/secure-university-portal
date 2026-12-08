const { readFileSync } = require('node:fs')

db.getSiblingDB('uninet_demo').createUser({
  user: 'portal',
  pwd: readFileSync('/demo-auth/backend', 'utf8').trim(),
  roles: [{ role: 'readWrite', db: 'uninet_demo' }]
})
