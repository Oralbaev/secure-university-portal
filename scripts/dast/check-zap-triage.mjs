#!/usr/bin/env node
/**
 * Fail when a ZAP report contains a High or Medium alert that has not been
 * explicitly triaged.
 *
 * Usage:
 *   node scripts/dast/check-zap-triage.mjs <zap-report.json> [triage.json]
 *
 * Triage entries live in scripts/dast/zap-triage.json. Every entry must state
 * a decision and a reason; there is no blanket risk-level suppression.
 */
import fs from 'node:fs'

const [reportPath, triagePath = 'scripts/dast/zap-triage.json'] =
  process.argv.slice(2)

if (!reportPath) {
  console.error('usage: check-zap-triage.mjs <zap-report.json> [triage.json]')
  process.exit(2)
}

const RISK = { 3: 'High', 2: 'Medium', 1: 'Low', 0: 'Informational' }

const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
const triage = JSON.parse(fs.readFileSync(triagePath, 'utf8'))
const triaged = new Map(
  (triage.findings || []).map((finding) => [String(finding.pluginid), finding])
)

const alerts = []
for (const site of report.site || []) {
  for (const alert of site.alerts || []) {
    alerts.push({
      pluginid: String(alert.pluginid),
      name: alert.alert,
      risk: Number(alert.riskcode)
    })
  }
}

const counts = { 3: 0, 2: 0, 1: 0, 0: 0 }
const highMedium = new Map()
for (const alert of alerts) {
  counts[alert.risk] = (counts[alert.risk] || 0) + 1
  if (alert.risk >= 2) {
    highMedium.set(alert.pluginid, alert)
  }
}

console.log(
  `ZAP alerts: High=${counts[3] || 0} Medium=${counts[2] || 0} ` +
    `Low=${counts[1] || 0} Info=${counts[0] || 0}`
)

const untriaged = []
for (const [pluginid, alert] of highMedium) {
  const entry = triaged.get(pluginid)
  if (!entry || !entry.decision || !entry.reason) {
    untriaged.push(alert)
  }
}

if (untriaged.length > 0) {
  console.error('\nUn-triaged High/Medium alerts:')
  for (const alert of untriaged) {
    console.error(
      `- [${RISK[alert.risk] || alert.risk}] ${alert.pluginid} ${alert.name}`
    )
  }
  console.error(
    `\nAdd a decision + reason to ${triagePath} or fix the finding.`
  )
  process.exit(1)
}

const triagedHighMedium = [...highMedium.values()].filter((alert) =>
  triaged.has(alert.pluginid)
)
if (triagedHighMedium.length > 0) {
  console.log('\nTriaged High/Medium alerts:')
  for (const alert of triagedHighMedium) {
    const entry = triaged.get(alert.pluginid)
    console.log(
      `- [${RISK[alert.risk]}] ${alert.pluginid} ${alert.name}: ` +
        `${entry.decision} — ${entry.reason}`
    )
  }
}

console.log('\nNo un-triaged High/Medium alerts.')
