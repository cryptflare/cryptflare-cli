/**
 * Linux: the systemd **user** unit that runs `cf sync watch`, and the repair
 * that brings an older unit up to date on any machine that runs the CLI.
 *
 * A user unit, not a system unit: the service needs the caller's saved login
 * and writes into the caller's project directories, so running it as root
 * would mean copying the token somewhere more privileged or writing files as
 * the wrong owner.
 */

import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { BRAND } from '../../_vendored/brand'

import { EXIT_CODES } from '@/lib/exit-codes'
import { SYSTEMD_SERVICE_NAME, systemdUnitPath } from '@/lib/service/spec'

/**
 * Bumped whenever the rendered unit changes in a way installed units need.
 * A unit without this exact marker is rewritten by {@link repairInstalledUnit}.
 */
export const UNIT_REVISION = 2

const REVISION_MARKER = `# cf-unit-revision: ${UNIT_REVISION}`
const DESCRIPTION = 'Description=CryptFlare secret sync'

/**
 * The unit text for a given `ExecStart` command line.
 *
 * Hardening is limited to options an unprivileged user manager can always
 * apply. `ProtectKernelModules=` and the other capability and mount-namespace
 * options need privileges a user manager does not have (systemd 249 on WSL
 * fails every start with 218/CAPABILITIES), and newer managers only honour
 * them alongside `PrivateUsers=`, which itself fails where user namespaces
 * are off. A service that never starts protects nothing.
 */
export function renderUnitFor(execStart: string): string {
  return `${REVISION_MARKER}
[Unit]
${DESCRIPTION}
Documentation=${BRAND.urls.docs}/cli
After=network-online.target
Wants=network-online.target
# Cap restart storms: if the loop cannot stay up, stop rather than hammer the
# API for a fortnight while nobody is watching. These belong in this section;
# in the service section systemd ignores them and restarts forever.
StartLimitIntervalSec=300
StartLimitBurst=5

[Service]
Type=simple
ExecStart=${execStart}
Restart=always
RestartSec=15
# 78 is "login required": the saved token was refused. Restarting cannot fix
# that, so stay stopped until someone logs in again.
RestartPreventExitStatus=${EXIT_CODES.NEEDS_LOGIN}
# Optional 0600 file holding CF_TOKEN, so a dedicated scoped token for the
# service never has to live in this world-readable unit. The leading dash makes
# it optional - without it the service falls back to the CLI's saved login.
EnvironmentFile=-%h/.config/cryptflare/service.env
Environment=NODE_ENV=production

# Hardening an unprivileged user manager can apply everywhere. No
# MemoryDenyWriteExecute, because V8 JITs.
NoNewPrivileges=yes
RestrictSUIDSGID=yes
RestrictRealtime=yes
LockPersonality=yes

[Install]
WantedBy=default.target
`
}

/**
 * The current unit text for an installed one, or null when it needs nothing
 * or is not a unit `cf sync install-service` wrote. Keeps its `ExecStart`
 * exactly, so the Node path, entry point and flags the owner chose survive.
 */
export function repairedUnit(text: string): string | null {
  if (!text.includes(DESCRIPTION)) return null
  if (text.split('\n').includes(REVISION_MARKER)) return null
  const execStart = /^ExecStart=(.+)$/m.exec(text)?.[1]?.trim()
  if (!execStart) return null
  return renderUnitFor(execStart)
}

type RepairDeps = {
  path?: string
  run?: (args: string[]) => string
  warn?: (message: string) => void
}

function systemctl(args: string[]): string {
  return execFileSync('systemctl', ['--user', ...args], {
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })
}

function quietly(run: (args: string[]) => string, args: string[]): string {
  try {
    return run(args).trim()
  } catch {
    return ''
  }
}

/**
 * Rewrites an installed unit from an older revision, reloads systemd, and
 * restarts the service if it was enabled. Runs before every command on Linux,
 * so a machine with a broken unit heals the next time anyone uses `cf`.
 * Never throws: a failed repair must not stop the command that was asked for.
 */
export function repairInstalledUnit(deps: RepairDeps = {}): boolean {
  const path = deps.path ?? systemdUnitPath()
  const run = deps.run ?? systemctl
  try {
    if (!existsSync(path)) return false
    const next = repairedUnit(readFileSync(path, 'utf-8'))
    if (!next) return false
    writeFileSync(path, next, { encoding: 'utf-8', mode: 0o644 })
    quietly(run, ['daemon-reload'])
    if (quietly(run, ['is-enabled', SYSTEMD_SERVICE_NAME]) === 'enabled') {
      quietly(run, ['reset-failed', SYSTEMD_SERVICE_NAME])
      quietly(run, ['restart', SYSTEMD_SERVICE_NAME])
    }
    deps.warn?.(`Updated the background sync service (${path}) and restarted it.`)
    return true
  } catch {
    return false
  }
}

/** The service's state a few seconds after a start: `active`, `failed`, ... */
export function unitState(run: (args: string[]) => string = systemctl): string {
  return quietly(run, ['is-active', SYSTEMD_SERVICE_NAME]) || 'unknown'
}
