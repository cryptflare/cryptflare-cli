import { Command } from 'commander'
import { existsSync } from 'node:fs'

import { BRAND } from '../_vendored/brand'

import { getClient } from '@/lib/api'
import { getToken, getOrg, getDefault, getConfigPath } from '@/lib/config'
import * as progress from '@/lib/progress'
import { VERSION } from '@/version'
import * as output from '@/lib/output'
import { fetchLatestVersion } from '@/lib/npm-latest'
import { SYMBOL, brandLine, hintLine, terminalWidth, tone, wrapText } from '@/lib/ui'

/** Under the mark and its space, so a detail lines up with the check's name. */
const DETAIL_INDENT = '    '
const COLUMN_GAP = 2
/** The arrow and the space after it. */
const HINT_PREFIX_WIDTH = SYMBOL.arrow.length + 1

type CheckStatus = 'pass' | 'warn' | 'fail' | 'skip'

type Check = {
  name: string
  status: CheckStatus
  detail?: string
  hint?: string
}

export const doctorCommand = new Command('doctor')
  .description(
    'Diagnose auth, config, network, and version issues. Prints a checklist of pass / warn / fail.',
  )
  .option('--json', 'Output the check results as JSON')
  .action(async (opts) => {
    const checks: Check[] = []

    checks.push(checkNode())
    checks.push(checkConfig())
    checks.push(checkToken())
    checks.push(...(await checkApi()))
    checks.push(...checkContext())
    checks.push(await checkLatestVersion())

    if (opts.json) {
      output.print(JSON.stringify({ version: VERSION, checks }, null, 2))
      return
    }

    print(checks)

    const failed = checks.some((c) => c.status === 'fail')
    process.exit(failed ? 1 : 0)
  })

function checkNode(): Check {
  const major = Number(process.versions.node.split('.')[0])
  if (Number.isNaN(major)) {
    return { name: 'Node.js version', status: 'warn', detail: process.versions.node }
  }
  if (major < 20) {
    return {
      name: 'Node.js version',
      status: 'fail',
      detail: `Node ${process.versions.node} is below the supported minimum (20).`,
      hint: 'Upgrade Node: https://nodejs.org or use nvm.',
    }
  }
  return { name: 'Node.js version', status: 'pass', detail: `v${process.versions.node}` }
}

function checkConfig(): Check {
  const path = getConfigPath()
  if (!existsSync(path)) {
    return {
      name: 'Config file',
      status: 'warn',
      detail: `${path} does not exist yet`,
      hint: 'Run `cf auth login` followed by `cf init` to populate it.',
    }
  }
  return { name: 'Config file', status: 'pass', detail: path }
}

function checkToken(): Check {
  if (!getToken()) {
    return {
      name: 'Auth credential',
      status: 'fail',
      detail: 'No CF_TOKEN env var, no token in config file',
      hint: 'Run `cf auth login` (browser device flow) or set CF_TOKEN.',
    }
  }
  const source = process.env.CF_TOKEN ? 'CF_TOKEN env' : 'config file'
  return { name: 'Auth credential', status: 'pass', detail: `present (${source})` }
}

async function checkApi(): Promise<Check[]> {
  if (!getToken()) {
    return [{ name: 'API reachable', status: 'skip', detail: 'no credential' }]
  }
  const checks: Check[] = []
  try {
    const me = await getClient().me.get()
    progress.stop()
    checks.push({
      name: 'API reachable',
      status: 'pass',
      detail: BRAND.urls.api,
    })
    checks.push({
      name: 'Token introspects',
      status: 'pass',
      detail: `${me.tokenKind} token for ${me.organisation.name}`,
    })
  } catch (err) {
    progress.stop()
    const message = err instanceof Error ? err.message : String(err)
    checks.push({
      name: 'API reachable',
      status: 'fail',
      detail: message,
      hint: 'Check network / proxy / CF_API_URL override.',
    })
    checks.push({ name: 'Token introspects', status: 'skip', detail: 'API unreachable' })
  }
  return checks
}

function checkContext(): Check[] {
  const out: Check[] = []
  const org = getOrg()
  out.push(
    org
      ? { name: 'Active organisation', status: 'pass', detail: org }
      : {
          name: 'Active organisation',
          status: 'warn',
          detail: 'no default org',
          hint: 'Run `cf init` or `cf org select <id>`.',
        },
  )
  const ws = getDefault('workspace')
  out.push(
    ws
      ? { name: 'Default workspace', status: 'pass', detail: ws }
      : {
          name: 'Default workspace',
          status: 'warn',
          detail: 'not set',
          hint: 'Run `cf config set defaults.workspace <slug>`.',
        },
  )
  const env = getDefault('environment')
  out.push(
    env
      ? { name: 'Default environment', status: 'pass', detail: env }
      : {
          name: 'Default environment',
          status: 'warn',
          detail: 'not set',
          hint: 'Run `cf config set defaults.environment <slug>`.',
        },
  )
  return out
}

async function checkLatestVersion(): Promise<Check> {
  try {
    const answer = await fetchLatestVersion()
    if (!answer.ok) return { name: 'CLI version', status: 'warn', detail: answer.reason }
    const latest = answer.version
    if (latest === VERSION) {
      return { name: 'CLI version', status: 'pass', detail: `${VERSION} (latest)` }
    }
    return {
      name: 'CLI version',
      status: 'warn',
      detail: `installed ${VERSION}, npm latest ${latest}`,
      hint: 'Run `cf update` to upgrade.',
    }
  } catch (err) {
    return {
      name: 'CLI version',
      status: 'warn',
      detail: err instanceof Error ? err.message : String(err),
    }
  }
}

function print(checks: Check[]) {
  const nameWidth = Math.max(...checks.map((c) => c.name.length))
  output.print()
  output.print(`  ${brandLine(VERSION)}  ${tone.muted('doctor')}`)
  output.print()
  // On a narrow terminal (a phone, a split pane) the detail goes under the
  // name and long text is wrapped here, so a wrapped line keeps its indent.
  const room = terminalWidth() - DETAIL_INDENT.length
  const longest = Math.max(...checks.map((c) => (c.detail ?? '').length))
  const isStacked = nameWidth + COLUMN_GAP + longest > room
  for (const c of checks) {
    const paint = c.status === 'skip' ? tone.muted : (text: string) => text
    if (isStacked) {
      output.print(`  ${symbolFor(c.status)} ${c.name}`)
      wrapText(c.detail ?? '', room).forEach((line) => output.print(DETAIL_INDENT + paint(line)))
    } else {
      output.print(`  ${symbolFor(c.status)} ${c.name.padEnd(nameWidth)}  ${paint(c.detail ?? '')}`)
    }
    const [first = '', ...rest] = c.hint ? wrapText(c.hint, room - HINT_PREFIX_WIDTH) : []
    if (first) output.print(DETAIL_INDENT + hintLine(tone.muted(first)))
    rest.forEach((line) =>
      output.print(DETAIL_INDENT + ' '.repeat(HINT_PREFIX_WIDTH) + tone.muted(line)),
    )
  }
  output.print()
  const fail = checks.filter((c) => c.status === 'fail').length
  const warn = checks.filter((c) => c.status === 'warn').length
  const warnings = `${warn} warning${warn === 1 ? '' : 's'}`
  if (fail > 0) {
    output.print(`  ${tone.danger(`${fail} failed`)}${warn ? tone.muted(`, ${warnings}`) : ''}`)
  } else if (warn > 0) {
    output.print(`  ${tone.warn(warnings)}${tone.muted(', nothing failed')}`)
  } else {
    output.print(`  ${tone.ok(`${SYMBOL.ok} All checks passed`)}`)
  }
  output.print()
}

function symbolFor(status: CheckStatus): string {
  switch (status) {
    case 'pass':
      return tone.ok(SYMBOL.ok)
    case 'warn':
      return tone.warn(SYMBOL.warn)
    case 'fail':
      return tone.danger(SYMBOL.fail)
    case 'skip':
      return tone.muted('-')
  }
}
