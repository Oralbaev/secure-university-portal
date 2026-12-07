const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const path = require('node:path');
const test = require('node:test');
const { ESLint } = require('eslint');

test('backend modules use the shared configuration instead of process.env', async () => {
  const cwd = path.resolve(__dirname, '..');
  const fixture = await readFile(path.join(cwd, '../security/fixtures/eslint.js'), 'utf8');
  const eslint = new ESLint({ cwd });
  const [result] = await eslint.lintText(fixture, { filePath: 'modules/config-fixture.js' });

  assert.deepEqual(result.messages.map(({ ruleId, line }) => ({ ruleId, line })), [
    { ruleId: 'no-restricted-properties', line: 4 },
  ]);
});
