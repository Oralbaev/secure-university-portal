const assert = require('node:assert/strict')
const test = require('node:test')

const {
  detectFileType,
  sanitizeFileName,
  contentDisposition
} = require('../modules/files/file-types')

const PDF = Buffer.from('%PDF-1.7\n%test\n')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0])

test('allowed files are recognised by extension and content together', () => {
  assert.deepEqual(detectFileType('transcript.pdf', PDF), {
    extension: 'pdf',
    mimeType: 'application/pdf'
  })
  assert.equal(detectFileType('photo.PNG', PNG).mimeType, 'image/png')
})

test('a renamed or disallowed file is rejected', () => {
  const html = Buffer.from('<html><script>alert(1)</script></html>')
  assert.equal(detectFileType('evil.pdf', html), null)
  assert.equal(detectFileType('evil.html', html), null)
  assert.equal(detectFileType('evil.exe', Buffer.from('MZ')), null)
  assert.equal(detectFileType('noextension', PDF), null)
  assert.equal(detectFileType('empty.pdf', Buffer.alloc(0)), null)
  // Prototype keys must not count as allowed extensions.
  assert.equal(detectFileType('x.constructor', PDF), null)
})

test('file names lose directories, control characters and quotes', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd')
  assert.equal(sanitizeFileName('C:\\Users\\me\\cv.pdf'), 'cv.pdf')
  assert.equal(sanitizeFileName('a"b\r\nc.pdf'), 'a_b__c.pdf')
  assert.equal(sanitizeFileName('...'), 'file')
  assert.equal(sanitizeFileName('x'.repeat(300) + '.pdf').length, 255)
  assert.ok(sanitizeFileName('x'.repeat(300) + '.pdf').endsWith('.pdf'))
})

test('downloads are always attachments with a safe encoded name', () => {
  const header = contentDisposition('Справка 2026.pdf')
  assert.match(header, /^attachment; /)
  assert.match(header, /filename="_+ 2026\.pdf"/)
  assert.match(header, /filename\*=UTF-8''%D0%A1/)
})
