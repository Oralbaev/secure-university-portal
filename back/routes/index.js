// Keep route modules explicit so request data or filesystem entries can never
// influence which server code is loaded.
const routeModules = [
  require('../modules/products/products.routes'),
  require('../modules/users/users.routes'),
  require('../modules/courses/courses.routes'),
  require('../modules/grades/grades.routes'),
  require('../modules/enrollments/enrollments.routes'),
  require('../modules/schedule/schedule.routes'),
  require('../modules/attendance/attendance.routes'),
  require('../modules/requests/requests.routes'),
  require('../modules/messages/messages.routes'),
  require('../modules/files/files.routes'),
  require('../modules/audit/audit.routes'),
  require('../modules/incidents/incidents.routes')
]

module.exports = (app) => {
  routeModules.forEach((routes) => {
    if (routes) {
      app.use(`/api/${routes.name}`, routes.router)
    }
  })
}
