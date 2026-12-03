import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), pending: vi.fn() }))

vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
vi.mock('@/lib/auto-onboard', () => ({
  MAX_AUTO_ENV_FILES: 12,
  pendingRepositories: mocks.pending,
}))
vi.mock('@/lib/sync-registry', () => ({
  loadRegistry: () => ({ projects: [], roots: ['/code'] }),
  saveRegistry: vi.fn(),
}))
vi.mock('@/lib/output', () => ({ printError: vi.fn() }))

import { onboardPending } from '@/commands/sync-service/auto'

/** A child that exits with `status` on the next tick. */
function fakeChild(status: number) {
  const child = Object.assign(new EventEmitter(), {
    stdout: new PassThrough(),
    stderr: new PassThrough(),
  })
  setImmediate(() => {
    child.stdout.end('done\n')
    child.emit('close', status)
  })
  return child
}

const repos = ['/code/a', '/code/b', '/code/c'].map((path) => ({ path, action: 'pull' }))

beforeEach(() => {
  mocks.spawn.mockReset().mockImplementation(() => fakeChild(0))
  mocks.pending.mockReset().mockReturnValue(repos)
})

describe('onboardPending', () => {
  it('sets up every pending repository without blocking the event loop', async () => {
    let ticked = false
    setImmediate(() => (ticked = true))
    await expect(onboardPending()).resolves.toBe(3)
    expect(ticked).toBe(true)
    expect(mocks.spawn).toHaveBeenCalledTimes(3)
  })

  it('stops between repositories once a stop is requested', async () => {
    let stop = false
    mocks.spawn.mockImplementation(() => {
      stop = true
      return fakeChild(0)
    })
    await expect(onboardPending(() => stop)).resolves.toBe(1)
    expect(mocks.spawn).toHaveBeenCalledTimes(1)
  })

  it('never runs setup for a repository with too many env files', async () => {
    mocks.pending.mockReturnValue([{ path: '/code/big', action: 'too-many', files: 40 }])
    await expect(onboardPending()).resolves.toBe(0)
    expect(mocks.spawn).not.toHaveBeenCalled()
  })
})
