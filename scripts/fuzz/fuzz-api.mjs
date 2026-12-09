#!/usr/bin/env node
/**
 * Small HTTP fuzzer for the local UNINET stack.
 *
 * It sends malformed, oversized and injection-shaped requests through the WAF
 * edge and treats any 5xx (or transport failure) as a finding. WAF 403/413 and
 * application 4xx responses are expected.
 *
 * Usage:
 *   node scripts/fuzz/fuzz-api.mjs --base-url https://localhost \
 *     --require-auth --report security-reports/fuzz/fuzz-report.json
 *
 * The report contains only scenario names, methods, paths, status codes and
 * timings. It never includes Authorization headers, cookies, passwords or
 * response bodies.
 */
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'

const options = parseArgs(process.argv.slice(2))
const baseUrl = (options['base-url'] || 'https://localhost').replace(/\/+$/, '')
const timeoutMs = Number(options.timeout || 15000)
const requireAuth = Boolean(options['require-auth'])
const username = options.username || process.env.FUZZ_USERNAME || 'demo-student01'
const password = options.password || process.env.FUZZ_PASSWORD || 'DemoPass123!'
const reportPath = options.report || ''
const evidencePath = options.evidence || ''

const allowedHosts = new Set(['localhost', '127.0.0.1', '::1', '[::1]', 'waf'])
let target
try {
  target = new URL(baseUrl)
} catch {
  fail(`Invalid --base-url: ${baseUrl}`)
}
if (
  !['https:', 'http:'].includes(target.protocol) ||
  !allowedHosts.has(target.hostname)
) {
  fail(`Refusing to fuzz ${baseUrl}; only local WAF/loopback targets are allowed.`)
}
if (target.username || target.password) {
  fail('Refusing to fuzz a URL containing credentials.')
}

// The local edge uses a self-signed certificate. This is safe because the
// target host was restricted to the local stack above.
// nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
if (target.protocol === 'https:') {
  process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'
}

const results = []
let authState = 'not-required'

function fail(message) {
  console.error(message)
  process.exit(2)
}

function parseArgs(argv) {
  const parsed = {}
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg.startsWith('--')) continue
    const key = arg.slice(2)
    const next = argv[index + 1]
    if (!next || next.startsWith('--')) {
      parsed[key] = true
    } else {
      parsed[key] = next
      index += 1
    }
  }
  return parsed
}

async function send({ method = 'GET', requestPath, headers = {}, body }) {
  // Node's fetch rejects TRACE before sending; use the core HTTP client for
  // methods that fetch forbids so the server still sees the request.
  if (method === 'TRACE') {
    return rawSend({ method, requestPath, headers })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const started = Date.now()

  try {
    const response = await fetch(`${baseUrl}${requestPath}`, {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: controller.signal
    })
    // Consume the body so the connection can be reused, but do not retain it.
    await response.arrayBuffer().catch(() => undefined)
    return {
      status: response.status,
      durationMs: Date.now() - started,
      headers: response.headers
    }
  } catch (error) {
    return {
      status: 0,
      durationMs: Date.now() - started,
      error: error.name || 'Error'
    }
  } finally {
    clearTimeout(timer)
  }
}

function rawSend({ method, requestPath, headers }) {
  return new Promise((resolve) => {
    const started = Date.now()
    const transport = target.protocol === 'https:' ? https : http
    // Local-only fuzzer: the target host is restricted above and the edge uses
    // a self-signed certificate.
    // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
    const request = transport.request(
      // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
      {
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port || undefined,
        path: requestPath,
        method,
        headers,
        // Local-only fuzzer: the target host is restricted above and the edge
        // uses a self-signed certificate.
        // nosemgrep: problem-based-packs.insecure-transport.js-node.bypass-tls-verification.bypass-tls-verification
        rejectUnauthorized: false,
        timeout: timeoutMs
      },
      (response) => {
        response.resume()
        response.on('end', () => {
          resolve({
            status: response.statusCode,
            durationMs: Date.now() - started
          })
        })
      }
    )

    request.on('timeout', () => request.destroy(new Error('timeout')))
    request.on('error', (error) => {
      resolve({
        status: 0,
        durationMs: Date.now() - started,
        error: error.name || 'Error'
      })
    })
    request.end()
  })
}

async function login() {
  const response = await send({
    method: 'POST',
    requestPath: '/api/users/login',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password })
  })

  if (response.status !== 200) {
    return { ok: false, status: response.status, error: response.error }
  }

  // The request above consumed the body; make a second request only when the
  // status is successful so the token can be extracted.
  const tokenResponse = await fetch(`${baseUrl}/api/users/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
    redirect: 'manual'
  })
  if (tokenResponse.status !== 200) {
    return { ok: false, status: tokenResponse.status }
  }
  const data = await tokenResponse.json().catch(() => ({}))
  if (!data.token) return { ok: false, status: 200, error: 'missing token' }
  return { ok: true, token: data.token }
}

function withAuth(token) {
  return { Authorization: `Bearer ${token}` }
}

const jsonHeaders = { 'Content-Type': 'application/json' }

function publicScenarios() {
  const deepJson = `${'['.repeat(200)}"x"${']'.repeat(200)}`
  // Build a structurally valid-looking but tampered JWT at runtime so the
  // repository does not contain a literal token-shaped string for secret
  // scanners to flag.
  const tamperedJwt = [
    Buffer.from('{"alg":"HS256"}').toString('base64url'),
    Buffer.from('{"id":"000000000000000000000000"}').toString('base64url'),
    'invalid'
  ].join('.')
  return [
    {
      name: 'control: healthz',
      method: 'GET',
      requestPath: '/healthz'
    },
    {
      name: 'auth: me without token',
      method: 'GET',
      requestPath: '/api/users/me'
    },
    {
      name: 'login: malformed json',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: '{"username":'
    },
    {
      name: 'login: empty body',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: ''
    },
    {
      name: 'login: json null',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: 'null'
    },
    {
      name: 'login: json array',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: '[]'
    },
    {
      name: 'login: deep json',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: deepJson
    },
    {
      name: 'login: wrong content type',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: { 'Content-Type': 'text/plain' },
      body: '{"username":"demo-student01","password":"DemoPass123!"}'
    },
    {
      name: 'login: prototype pollution keys',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: '{"__proto__":{"admin":true},"username":"x","password":"y"}'
    },
    {
      name: 'login: nosql injection',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: '{"username":{"$ne":null},"password":{"$gt":""}}'
    },
    {
      name: 'login: sqli username',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: JSON.stringify({
        username: "' OR '1'='1",
        password: 'not-the-right-password'
      })
    },
    {
      name: 'login: xss username',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: JSON.stringify({
        username: '<script>alert(1)</script>',
        password: 'not-the-right-password'
      })
    },
    {
      name: 'login: oversized username',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: JSON.stringify({ username: 'x'.repeat(20000), password: 'y' })
    },
    {
      name: 'login: oversized json body',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: jsonHeaders,
      body: JSON.stringify({ username: 'x', password: 'y'.repeat(150 * 1024) })
    },
    {
      name: 'login: form-urlencoded sqli',
      method: 'POST',
      requestPath: '/api/users/login',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: "username=%27%20OR%20%271%27%3D%271&password=not-the-right-password"
    },
    {
      name: 'sqli in query string',
      method: 'GET',
      requestPath: '/api/users/login?username=%27%20OR%20%271%27%3D%271'
    },
    {
      name: 'traversal in query string',
      method: 'GET',
      requestPath: '/api/files/..%2f..%2fetc%2fpasswd/download'
    },
    {
      name: 'null byte in path',
      method: 'GET',
      requestPath: '/api/files/%00/download'
    },
    {
      name: 'malformed percent encoding in path',
      method: 'GET',
      requestPath: '/api/files/%E0%A4%A/download'
    },
    {
      name: 'emoji object id',
      method: 'GET',
      requestPath: '/api/grades/%F0%9F%92%A5'
    },
    {
      name: 'malformed query encoding',
      method: 'GET',
      requestPath: '/api/users/me?x=%FF%FE'
    },
    {
      name: 'long query string',
      method: 'GET',
      requestPath: `/api/courses?search=${'A'.repeat(8000)}`
    },
    {
      name: 'unknown route',
      method: 'GET',
      requestPath: '/api/unknown'
    },
    {
      name: 'options login',
      method: 'OPTIONS',
      requestPath: '/api/users/login'
    },
    {
      name: 'trace login',
      method: 'TRACE',
      requestPath: '/api/users/login'
    },
    {
      name: 'delete me without token',
      method: 'DELETE',
      requestPath: '/api/users/me'
    },
    {
      name: 'huge bearer token',
      method: 'GET',
      requestPath: '/api/users/me',
      headers: { Authorization: `Bearer ${'a'.repeat(8000)}` }
    },
    {
      name: 'tampered jwt',
      method: 'GET',
      requestPath: '/api/users/me',
      headers: {
        Authorization: `Bearer ${tamperedJwt}`
      }
    }
  ]
}

function authScenarios(token) {
  const auth = withAuth(token)
  const uploadForm = new FormData()
  uploadForm.append(
    'file',
    new Blob([Buffer.from('<html><script>alert(1)</script></html>')], {
      type: 'application/pdf'
    }),
    'evil.pdf'
  )

  const malformedMultipart = new FormData()
  malformedMultipart.append('description', 'x')
  const bigForm = new FormData()
  const bigPdf = Buffer.alloc(10.5 * 1024 * 1024)
  Buffer.from('%PDF-1.7\n').copy(bigPdf)
  bigForm.append('file', new Blob([bigPdf], { type: 'application/pdf' }), 'big.pdf')

  return [
    {
      name: 'control: authenticated me',
      method: 'GET',
      requestPath: '/api/users/me',
      headers: auth
    },
    {
      name: 'authenticated courses',
      method: 'GET',
      requestPath: '/api/courses',
      headers: auth
    },
    {
      name: 'authenticated transcript',
      method: 'GET',
      requestPath: '/api/grades/me',
      headers: auth
    },
    {
      name: 'authenticated file list',
      method: 'GET',
      requestPath: '/api/files/me',
      headers: auth
    },
    {
      name: 'authenticated inbox',
      method: 'GET',
      requestPath: '/api/messages/inbox',
      headers: auth
    },
    {
      name: 'authenticated null byte file id',
      method: 'GET',
      requestPath: '/api/files/%00/download',
      headers: auth
    },
    {
      name: 'authenticated invalid file id',
      method: 'GET',
      requestPath: '/api/files/not-an-object-id/download',
      headers: auth
    },
    {
      name: 'authenticated invalid grade id',
      method: 'GET',
      requestPath: '/api/grades/not-an-object-id',
      headers: auth
    },
    {
      name: 'authenticated invalid pagination',
      method: 'GET',
      requestPath: '/api/courses?page=0&limit=101',
      headers: auth
    },
    {
      name: 'authenticated xss search',
      method: 'GET',
      requestPath: '/api/users/students?search=%3Cscript%3Ealert(1)%3C%2Fscript%3E',
      headers: auth
    },
    {
      name: 'authenticated malformed change-password json',
      method: 'POST',
      requestPath: '/api/users/change-password',
      headers: { ...auth, ...jsonHeaders },
      body: '{"currentPassword":'
    },
    {
      name: 'authenticated short new password',
      method: 'POST',
      requestPath: '/api/users/change-password',
      headers: { ...auth, ...jsonHeaders },
      body: JSON.stringify({
        currentPassword: 'wrong-current-password',
        newPassword: 'short'
      })
    },
    {
      name: 'authenticated invalid message',
      method: 'POST',
      requestPath: '/api/messages',
      headers: { ...auth, ...jsonHeaders },
      body: JSON.stringify({ recipientUsername: '<script>', subject: '', body: '' })
    },
    {
      name: 'authenticated invalid request',
      method: 'POST',
      requestPath: '/api/requests',
      headers: { ...auth, ...jsonHeaders },
      body: JSON.stringify({ type: 'not-a-request-type', description: 'short' })
    },
    {
      name: 'authenticated invalid upload content',
      method: 'POST',
      requestPath: '/api/files',
      headers: auth,
      body: uploadForm
    },
    {
      name: 'authenticated upload without file',
      method: 'POST',
      requestPath: '/api/files',
      headers: auth,
      body: malformedMultipart
    },
    {
      name: 'authenticated oversized upload',
      method: 'POST',
      requestPath: '/api/files',
      headers: auth,
      body: bigForm
    },
    {
      name: 'authenticated null byte message id',
      method: 'GET',
      requestPath: '/api/messages/%00',
      headers: auth
    },
    {
      name: 'authenticated malformed schedule query',
      method: 'GET',
      requestPath: '/api/schedule/me?week=%00',
      headers: auth
    }
  ]
}

function outcomeFor(result) {
  if (result.status === 0) return 'network-error'
  if (result.status >= 500) return 'server-error'
  return 'pass'
}

async function runScenario(scenario) {
  const result = await send({
    method: scenario.method,
    requestPath: scenario.requestPath,
    headers: scenario.headers,
    body: scenario.body
  })
  const entry = {
    name: scenario.name,
    method: scenario.method || 'GET',
    requestPath: scenario.requestPath,
    status: result.status,
    durationMs: result.durationMs,
    outcome: outcomeFor(result)
  }
  if (result.error) entry.error = result.error
  results.push(entry)
  const label = result.status === 0 ? result.error : result.status
  console.log(`[${entry.outcome}] ${entry.name} -> ${label}`)
}

async function main() {
  console.log(`Fuzzing ${baseUrl} through the WAF edge`)

  let token = null
  if (requireAuth) {
    const auth = await login()
    if (!auth.ok) {
      fail(
        `Login failed (status ${auth.status || 'n/a'}). Seed demo data with ` +
          '`docker compose run --rm -e NODE_ENV=development -e SEED_ALLOW_REMOTE=1 ' +
          'api node scripts/seed-demo.js` or omit --require-auth.'
      )
    }
    token = auth.token
    authState = 'ok'
    console.log('Authenticated with the demo account')
  } else {
    const auth = await login()
    if (auth.ok) {
      token = auth.token
      authState = 'ok'
      console.log('Authenticated with the demo account')
    } else {
      authState = 'skipped'
      console.log(`Authenticated scenarios skipped (login status ${auth.status || 'n/a'})`)
    }
  }

  if (token) {
    for (const scenario of authScenarios(token)) {
      await runScenario(scenario)
    }
  }
  for (const scenario of publicScenarios()) {
    await runScenario(scenario)
  }

  const serverErrors = results.filter((result) => result.outcome === 'server-error')
  const networkErrors = results.filter((result) => result.outcome === 'network-error')
  const statuses = {}
  for (const result of results) {
    const key = result.status === 0 ? 'network-error' : String(result.status)
    statuses[key] = (statuses[key] || 0) + 1
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    baseUrl,
    auth: authState,
    total: results.length,
    passed: results.filter((result) => result.outcome === 'pass').length,
    serverErrors: serverErrors.length,
    networkErrors: networkErrors.length,
    statuses,
    scenarios: results.map((result) => ({
      name: result.name,
      method: result.method,
      status: result.status,
      outcome: result.outcome
    }))
  }

  if (reportPath) {
    writeJson(reportPath, { ...summary, results })
  }
  if (evidencePath) {
    writeJson(evidencePath, summary)
  }

  console.log(
    `\n${summary.total} scenarios: ${summary.passed} pass, ` +
      `${summary.serverErrors} server-error, ${summary.networkErrors} network-error`
  )
  console.log(`Status distribution: ${JSON.stringify(statuses)}`)

  if (serverErrors.length > 0 || networkErrors.length > 0) {
    console.error('\nFailures:')
    for (const failure of [...serverErrors, ...networkErrors]) {
      console.error(
        `- ${failure.name}: ${failure.status || failure.error} ` +
          `(${failure.method} ${failure.requestPath})`
      )
    }
    process.exit(1)
  }

  console.log('\nNo 5xx responses and no transport failures.')
}

function writeJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`)
}

main().catch((error) => {
  console.error(error)
  process.exit(2)
})
