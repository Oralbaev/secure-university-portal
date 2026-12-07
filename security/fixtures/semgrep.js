// Synthetic examples for Semgrep's annotation-based tests.
function signing(jwt, payload, config) {
  // ruleid: uninet-jwt-literal-key
  jwt.sign(payload, 'fixture-only');
  // ok: uninet-jwt-literal-key
  jwt.sign(payload, config.SECRET_KEY, { expiresIn: '1h' });
}

function logging(user, token) {
  // ruleid: uninet-sensitive-console-argument
  console.warn('Password', user.password);
  // ruleid: uninet-sensitive-console-argument
  console.log(token);
  // ok: uninet-sensitive-console-argument
  console.info('Login succeeded', user.id);
}

function lookup(req, Users, usersService, validatedUsername) {
  // ruleid: uninet-raw-request-filter
  Users.findOne(req.query);
  // ruleid: uninet-raw-request-filter
  usersService.find({ filter: req.body, limit: 10 });
  // ok: uninet-raw-request-filter
  Users.findOne({ username: validatedUsername });
  // ok: uninet-raw-request-filter
  usersService.find({ filter: { username: validatedUsername } });
}
