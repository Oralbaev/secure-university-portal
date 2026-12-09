#!/usr/bin/env node
/**
 * Sanitize a ZAP report before it is committed.
 *
 * Usage:
 *   node scripts/dast/sanitize-report.mjs <input> <output>
 *
 * The raw report stays in the gitignored security-reports/ directory. This
 * script redacts bearer tokens, JWTs, cookies, passwords and common token
 * fields, then refuses to write the output if a likely secret still remains.
 */
import fs from 'node:fs'
import path from 'node:path'

const [input, output] = process.argv.slice(2)

if (!input || !output) {
  console.error('usage: sanitize-report.mjs <input> <output>')
  process.exit(2)
}

const REDACTIONS = [
  // JSON Web Tokens, including ones embedded in alert evidence.
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, '[REDACTED_JWT]'],
  // Authorization: Bearer <token>
  [
    /(\bAuthorization\b\s*[:=]\s*)(?:Bearer\s+)?[A-Za-z0-9._~+/=-]{8,}/gi,
    '$1[REDACTED]'
  ],
  // Cookie / Set-Cookie header values.
  [/(\b(?:Set-Cookie|Cookie)\b\s*[:=]\s*)[^\r\n<"']+/gi, '$1[REDACTED]'],
  // JSON fields that commonly carry credentials or tokens.
  [
    /(["'](?:password|currentPassword|newPassword|token|accessToken|refreshToken|secret|apiKey)["']\s*:\s*")[^"]*(")/gi,
    '$1[REDACTED]$2'
  ],
  // Form-encoded password fields.
  [/((?:password|currentPassword|newPassword)=)[^&\s"<]+/gi, '$1[REDACTED]'],
  // The documented demo password, in case it appears in a request body.
  [/DemoPass123!/g, '[REDACTED_PASSWORD]']
]

const FORBIDDEN_OUTPUT = [
  ['JWT', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./],
  ['demo password', /DemoPass123!/],
  ['bearer token', /Bearer\s+(?!\[REDACTED\])[A-Za-z0-9._~+/=-]{10,}/i],
  ['cookie header', /(?:Set-Cookie|Cookie)\s*:\s*(?!\[REDACTED\])[^\s<]/i]
]

let sanitized = fs.readFileSync(input, 'utf8')

for (const [pattern, replacement] of REDACTIONS) {
  sanitized = sanitized.replace(pattern, replacement)
}

// Keep generated evidence free of trailing whitespace (ZAP templates emit
// indentation after separators) and end the file with one newline.
sanitized = sanitized.replace(/[ \t]+$/gm, '').replace(/\n+$/, '\n')

const leaks = FORBIDDEN_OUTPUT.filter(([, pattern]) => pattern.test(sanitized)).map(
  ([name]) => name
)

if (leaks.length > 0) {
  console.error(
    `Refusing to write ${output}: possible secret remains (${leaks.join(', ')})`
  )
  process.exit(1)
}

fs.mkdirSync(path.dirname(output), { recursive: true })
fs.writeFileSync(output, sanitized)
console.log(`Sanitized ${input} -> ${output}`)
