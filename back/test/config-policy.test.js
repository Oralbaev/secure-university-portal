const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const { ESLint } = require('eslint');

test('backend modules use the shared configuration instead of process.env', async () => {
  const cwd = path.resolve(__dirname, '..');
  const fixture = `const config = require('../../config');
exports.configuredKey = config.SECRET_KEY;
exports.directKey = process.env.SECRET_KEY;`;
  const eslint = new ESLint({ cwd });
  const [result] = await eslint.lintText(fixture, { filePath: 'modules/config-fixture.js' });

  assert.deepEqual(result.messages.map(({ ruleId, line }) => ({ ruleId, line })), [
    { ruleId: 'no-restricted-properties', line: 3 },
  ]);
});
