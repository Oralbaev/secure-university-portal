const mongoose = require('mongoose')
const mongoosePaginate = require('mongoose-paginate-v2')

// Load only the application models that are part of this backend. Avoid
// building require() paths from directory entries at runtime.
const models = [
  require('../modules/products/products.model'),
  require('../modules/users/users.model'),
  require('../modules/courses/courses.model'),
  require('../modules/grades/grades.model'),
  require('../modules/enrollments/enrollments.model'),
  require('../modules/schedule/schedule.model'),
  require('../modules/attendance/attendance.model'),
  require('../modules/requests/requests.model'),
  require('../modules/messages/messages.model'),
  require('../modules/files/files.model'),
  require('../modules/audit/audit.model'),
  require('../modules/incidents/incidents.model')
]

models.forEach((model) => {
  if (model) {
    model.schema.plugin(mongoosePaginate)
    const Model = mongoose.model(model.name, model.schema)
    module.exports[model.name] = Model
  }
})
