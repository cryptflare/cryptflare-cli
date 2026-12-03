import { describe, it, expect } from 'vitest'

import { renderUnit, syncCommand, watchSignature } from '@/commands/sync-service'

describe('cf sync command surface', () => {
  it('exposes the full lifecycle as subcommands', () => {
    expect(syncCommand.commands.map((c) => c.name()).sort()).toEqual([
      'add',
      'auto',
      'disable',
      'enable',
      'init',
      'install-service',
      'list',
      'remove',
      'run',
      'status',
      'uninstall-service',
      'watch',
    ])
  })
})

describe('renderUnit', () => {
  it('runs `sync watch` with the chosen interval under the calling user', () => {
    const unit = renderUnit({ interval: 90, pullOnly: false })
    expect(unit).toContain('sync watch --interval 90')
    // A user unit, never a system one - the service needs the caller's token
    // and writes into the caller's project directories.
    expect(unit).toContain('WantedBy=default.target')
    expect(unit).not.toContain('WantedBy=multi-user.target')
    expect(unit).not.toContain('User=')
  })

  it('threads --pull-only and --project through to ExecStart', () => {
    const unit = renderUnit({ interval: 60, pullOnly: true, project: 'app' })
    expect(unit).toContain('--pull-only')
    expect(unit).toContain('--project app')
  })

  it('restarts on failure, with the restart cap in [Unit] where systemd reads it', () => {
    const unit = renderUnit({ interval: 60, pullOnly: false })
    expect(unit).toContain('Restart=always')
    const [unitSection, serviceSection] = unit.split('[Service]')
    expect(unitSection).toMatch(/StartLimitBurst=\d+/)
    expect(unitSection).toMatch(/StartLimitIntervalSec=\d+/)
    expect(serviceSection).not.toContain('StartLimit')
  })

  it('uses only hardening an unprivileged user manager can apply', () => {
    const unit = renderUnit({ interval: 60, pullOnly: false })
    expect(unit).toContain('NoNewPrivileges=yes')
    // Each of these made a user unit fail to start on some machine
    // (218/CAPABILITIES on systemd 249 under WSL) or is not a valid value.
    for (const option of [
      'ProtectKernelModules',
      'ProtectKernelTunables',
      'ProtectControlGroups',
      'ProtectSystem',
      'ProtectHome',
      'PrivateTmp',
      'CapabilityBoundingSet',
    ]) {
      expect(unit).not.toContain(`${option}=`)
    }
    // V8 needs writable-executable pages; asserting it stays absent stops a
    // well-meaning hardening pass from adding it and breaking the service.
    expect(unit).not.toContain('MemoryDenyWriteExecute=yes')
  })

  it('waits for the network before starting', () => {
    expect(renderUnit({ interval: 60, pullOnly: false })).toContain('After=network-online.target')
  })

  it('sources an optional 0600 env file rather than inlining a token', () => {
    const unit = renderUnit({ interval: 60, pullOnly: false })
    expect(unit).toContain('EnvironmentFile=-%h/.config/cryptflare/service.env')
    expect(unit).not.toMatch(/Environment=CF_TOKEN/)
  })

  // resolve() is platform-specific by design: it turns a relative --exec-path
  // into the absolute path systemd requires. On Windows that makes
  // '/opt/cf/bin/cf' into 'D:\\opt\\cf\\bin\\cf', which is correct for
  // that platform and meaningless for a systemd unit. The command itself
  // refuses to run anywhere but Linux, so this assertion follows it.
  it.skipIf(process.platform === 'win32')('uses the given exec path verbatim', () => {
    expect(renderUnit({ interval: 60, pullOnly: false, execPath: '/opt/cf/bin/cf' })).toContain(
      '/opt/cf/bin/cf sync watch',
    )
  })
})

describe('watchSignature', () => {
  const project = (id: string, files: string[]) => ({
    id,
    path: `/code/${id}`,
    workspace: id,
    enabled: true,
    bindings: files.map((file) => ({ file, environment: 'dev' })),
  })

  it('is stable while the registry says the same thing', () => {
    expect(watchSignature([project('a', ['.env'])], ['/code'])).toBe(
      watchSignature([project('a', ['.env'])], ['/code']),
    )
  })

  it('changes when a directory is added or removed', () => {
    const base = watchSignature([project('a', ['.env'])], ['/code'])
    expect(watchSignature([project('a', ['.env'])], ['/code', '/work'])).not.toBe(base)
    expect(watchSignature([project('a', ['.env'])], [])).not.toBe(base)
  })

  it('changes when a repository is registered or unregistered', () => {
    const base = watchSignature([project('a', ['.env'])], [])
    expect(watchSignature([project('a', ['.env']), project('b', ['.env'])], [])).not.toBe(base)
    expect(watchSignature([], [])).not.toBe(base)
  })

  it('changes when a repository gains a bound file', () => {
    expect(watchSignature([project('a', ['.env', '.env.production'])], [])).not.toBe(
      watchSignature([project('a', ['.env'])], []),
    )
  })

  it('does not depend on the order the directories are listed in', () => {
    expect(watchSignature([], ['/work', '/code'])).toBe(watchSignature([], ['/code', '/work']))
  })
})
