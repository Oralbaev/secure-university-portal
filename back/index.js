const mongoose = require('mongoose')

const config = require('./config')
const app = require('./app')

mongoose.connect(config.MONGO_DB_URL).catch((err) => {
  console.error('MongoDB connection failed:', err.message)
  process.exit(1)
})

const host = config.NODE_ENV === 'development' ? '127.0.0.1' : '0.0.0.0'

app.listen(config.PORT, host, () => {
  console.log(
    `App listening on ${host}:${config.PORT} on ${config.NODE_ENV} environment`
  )
})
