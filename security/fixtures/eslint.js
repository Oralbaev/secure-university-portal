const config = require('../../config');

exports.configuredKey = config.SECRET_KEY;
exports.directKey = process.env.SECRET_KEY;
