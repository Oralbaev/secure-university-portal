const assert = require('node:assert/strict')
const test = require('node:test')
const fc = require('fast-check')

const {
  FILE_TYPES,
  ALLOWED_EXTENSIONS,
  detectFileType,
  sanitizeFileName,
  contentDisposition
} = require('../modules/files/file-types')

const extensionArb = fc.constantFrom(...ALLOWED_EXTENSIONS)
const bytesArb = fc.uint8Array({ maxLength: 64 })
const fileNameCharArb = fc.constantFrom(
  ...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789 _-.()[]'
)
const printableFileNameArb = fc
  .array(fileNameCharArb, { maxLength: 40 })
  .map((characters) => characters.join(''))

test('detectFileType accepts only the matching extension and magic bytes', () => {
  fc.assert(
    fc.property(extensionArb, bytesArb, (extension, bytes) => {
      const magic = FILE_TYPES[extension].magic[0]
      const content = Buffer.concat([magic, Buffer.from(bytes)])
      const result = detectFileType(
        `upload.${extension.toUpperCase()}`,
        content
      )

      assert.deepEqual(result, {
        extension,
        mimeType: FILE_TYPES[extension].mimeType
      })
    })
  )

  fc.assert(
    fc.property(extensionArb, bytesArb, (extension, bytes) => {
      const content = Buffer.concat([Buffer.from('GIF89a'), Buffer.from(bytes)])
      assert.equal(detectFileType(`upload.${extension}`, content), null)
    })
  )

  fc.assert(
    fc.property(extensionArb, (extension) => {
      assert.equal(detectFileType(`upload.${extension}`, Buffer.alloc(0)), null)
    })
  )

  fc.assert(
    fc.property(
      fc.constantFrom(
        'html',
        'exe',
        'txt',
        'svg',
        'js',
        'constructor',
        '__proto__'
      ),
      (extension) => {
        assert.equal(
          detectFileType(`upload.${extension}`, Buffer.from('%PDF-1.7\n')),
          null
        )
      }
    )
  )
})

test('sanitizeFileName returns a safe, bounded single path segment', () => {
  fc.assert(
    fc.property(fc.string(), (input) => {
      const safe = sanitizeFileName(input)

      assert.ok(safe.length >= 1 && safe.length <= 255)
      // eslint-disable-next-line no-control-regex
      assert.ok(!/[/\\\u0000-\u001f\u007f"<>:|?*]/.test(safe))
      assert.ok(!safe.startsWith('.'))
      assert.equal(safe, safe.trim())
      assert.equal(sanitizeFileName(safe), safe)
    })
  )

  fc.assert(
    fc.property(printableFileNameArb, (input) => {
      const safe = sanitizeFileName(input)
      const header = contentDisposition(safe)

      assert.match(header, /^attachment; /)
      assert.ok(!/[\r\n]/.test(header))
      assert.match(header, /filename\*=UTF-8''/)
    })
  )
})

test('a sanitized filename can always be used in a download header', () => {
  fc.assert(
    fc.property(fc.string(), (input) => {
      const safe = sanitizeFileName(input)
      assert.doesNotThrow(() => contentDisposition(safe))
    })
  )
})

test('unpaired UTF-16 surrogates are replaced before header generation', () => {
  for (const name of ['\uD800', 'a\uD800b.pdf', '\uDC00', '\uD800\uDC00.pdf']) {
    const safe = sanitizeFileName(name)
    assert.doesNotThrow(() => contentDisposition(safe))
    // A well-formed pair (the last case) is preserved; lone units become "_".
    assert.ok(safe.length > 0)
  }
  assert.equal(sanitizeFileName('\uD800'), '_')
  assert.equal(sanitizeFileName('a\uD800b.pdf'), 'a_b.pdf')
})

test('filename normalization remains idempotent after trimming and truncation', () => {
  assert.equal(sanitizeFileName('. !'), '!')
  assert.equal(sanitizeFileName('. . !'), '!')
  assert.equal(sanitizeFileName('. . '), 'file')

  for (const input of [
    'a'.repeat(254) + ' b',
    'a'.repeat(254) + '😀',
    'a'.repeat(250) + '😀.pdf',
    'a'.repeat(250) + '.12345678😀'
  ]) {
    const safe = sanitizeFileName(input)

    assert.ok(safe.length <= 255)
    assert.equal(safe, safe.trim())
    assert.equal(sanitizeFileName(safe), safe)
    assert.doesNotThrow(() => contentDisposition(safe))
  }

  const stem = 'a'.repeat(249) + '😀'
  assert.equal(sanitizeFileName(stem + 'more.pdf'), stem + '.pdf')
})
