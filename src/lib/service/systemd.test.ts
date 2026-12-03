import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

import {
  renderUnitFor,
  repairInstalledUnit,
  repairedUnit,
  UNIT_REVISION,
} from '@/lib/service/systemd'

const EXEC = '/usr/bin/node /opt/cf/bin/cf sync watch --interval 60 --pull-only'

/** The unit CLI versions before revision 2 wrote; it never starts on WSL. */
const REVISION_1_UNIT = `[Unit]
Description=CryptFlare secret sync
After=network-online.target

[Service]
Type=simple
ExecStart=${EXEC}
Restart=always
StartLimitIntervalSec=300
StartLimitBurst=5
NoNewPrivileges=yes
ProtectHome=read-write
ProtectKernelModules=yes

[Install]
WantedBy=default.target
`

function tempUnit(text: string): string {
  const path = join(mkdtempSync(join(tmpdir(), 'cf-unit-')), 'cryptflare-sync.service')
  writeFileSync(path, text)
  return path
}

describe('repairedUnit', () => {
  it('rewrites an older unit and keeps its ExecStart exactly', () => {
    const next = repairedUnit(REVISION_1_UNIT)
    expect(next).toBe(renderUnitFor(EXEC))
    expect(next).toContain(`# cf-unit-revision: ${UNIT_REVISION}`)
    expect(next).not.toContain('ProtectKernelModules')
  })

  it('leaves a current unit alone', () => {
    expect(repairedUnit(renderUnitFor(EXEC))).toBeNull()
  })

  it('never touches a unit it did not write', () => {
    expect(
      repairedUnit('[Unit]\nDescription=Something else\n[Service]\nExecStart=/bin/x\n'),
    ).toBeNull()
  })
})

describe('repairInstalledUnit', () => {
  it('writes the new unit, reloads, and restarts an enabled service', () => {
    const path = tempUnit(REVISION_1_UNIT)
    const run = vi.fn((args: string[]) => (args[0] === 'is-enabled' ? 'enabled\n' : ''))
    const warn = vi.fn()

    expect(repairInstalledUnit({ path, run, warn })).toBe(true)

    expect(readFileSync(path, 'utf-8')).toBe(renderUnitFor(EXEC))
    expect(run.mock.calls.map(([args]) => args[0])).toEqual([
      'daemon-reload',
      'is-enabled',
      'reset-failed',
      'restart',
    ])
    expect(warn).toHaveBeenCalledOnce()
  })

  it('does not start a service the owner left disabled', () => {
    const path = tempUnit(REVISION_1_UNIT)
    const run = vi.fn((args: string[]) => (args[0] === 'is-enabled' ? 'disabled\n' : ''))
    repairInstalledUnit({ path, run })
    expect(run.mock.calls.map(([args]) => args[0])).not.toContain('restart')
  })

  it('does nothing, and runs nothing, when the unit is current or absent', () => {
    const run = vi.fn(() => '')
    expect(repairInstalledUnit({ path: tempUnit(renderUnitFor(EXEC)), run })).toBe(false)
    expect(repairInstalledUnit({ path: '/nonexistent/cryptflare-sync.service', run })).toBe(false)
    expect(run).not.toHaveBeenCalled()
  })

  it('never throws when systemctl is missing', () => {
    const run = vi.fn(() => {
      throw new Error('spawn systemctl ENOENT')
    })
    expect(repairInstalledUnit({ path: tempUnit(REVISION_1_UNIT), run })).toBe(true)
  })
})
