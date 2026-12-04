/**
 * The sync service asks once a pass which environments changed and plans
 * only bindings whose environment marker or local file moved, with a full
 * pass every 15 minutes. `cf sync run` always plans everything.
 */
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  planBinding: vi.fn(),
  applyPlan: vi.fn(),
  markers: vi.fn(),
}))

vi.mock('@/lib/api', () => ({ getClient: () => ({ environments: { markers: mocks.markers } }) }))
vi.mock('@/lib/output', () => ({ printError: vi.fn(), print: vi.fn() }))
vi.mock('@/lib/sync-state', () => ({ loadState: () => ({}), saveState: vi.fn() }))
vi.mock('@/lib/sync-capture', () => ({
  loadManifestCapture: () => undefined,
  resolveCapture: () => 'off',
}))
vi.mock('@/lib/sync-engine', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  planBinding: mocks.planBinding,
  applyPlan: mocks.applyPlan,
}))

import { runPass } from '@/commands/sync-service/pass'
import { resetMarkerMemory } from '@/lib/sync-engine'
import type { SyncProject } from '@/lib/sync-registry'

const BASE = { push: true, dryRun: false, verbose: false, quiet: true }
const CLEAN = {
  pulled: [],
  pushed: [],
  created: [],
  failed: [],
  conflicts: [],
  skipped: [],
  changed: false,
}

let dir: string
let marker: string

function project(): SyncProject {
  return {
    id: 'shop',
    path: dir,
    workspace: 'shop',
    enabled: true,
    bindings: [
      { file: '.env', environment: 'development' },
      { file: '.env.preview', environment: 'preview' },
    ],
  }
}

const pass = (extra: Record<string, unknown> = {}) =>
  runPass({ projects: [project()], ...BASE, ...extra })

beforeEach(() => {
  resetMarkerMemory()
  dir = mkdtempSync(join(tmpdir(), 'cf-markers-'))
  writeFileSync(join(dir, '.env'), 'A=1\n')
  marker = 'm1'
  mocks.planBinding.mockReset().mockResolvedValue({ actions: [] })
  mocks.applyPlan.mockReset().mockResolvedValue(CLEAN)
  mocks.markers
    .mockReset()
    .mockImplementation(async (input: { environments: unknown[] }) =>
      input.environments.map((one) => ({ ...(one as object), marker })),
    )
})

afterEach(() => {
  vi.useRealTimers()
})

describe('runPass with markers', () => {
  it('asks for every binding in one call and skips unchanged bindings next pass', async () => {
    await pass()
    expect(mocks.markers).toHaveBeenCalledTimes(1)
    expect(mocks.markers.mock.calls[0]?.[0]).toEqual({
      environments: [
        { workspace: 'shop', environment: 'development' },
        { workspace: 'shop', environment: 'preview' },
      ],
    })
    expect(mocks.planBinding).toHaveBeenCalledTimes(2)

    await pass()
    expect(mocks.planBinding).toHaveBeenCalledTimes(2)
  })

  it('plans again when the remote marker moves', async () => {
    await pass()
    marker = 'm2'
    await pass()
    expect(mocks.planBinding).toHaveBeenCalledTimes(4)
  })

  it('plans only the binding whose local file changed', async () => {
    await pass()
    writeFileSync(join(dir, '.env'), 'A=2\nB=3\n')
    await pass()
    expect(mocks.planBinding).toHaveBeenCalledTimes(3)
    expect(mocks.planBinding.mock.calls[2]?.[2]).toMatchObject({ file: '.env' })
  })

  it('plans again after a conflict, and every binding on a full pass', async () => {
    mocks.applyPlan.mockResolvedValueOnce({ ...CLEAN, conflicts: ['A'] })
    await pass()
    await pass()
    expect(mocks.planBinding).toHaveBeenCalledTimes(3)

    vi.useFakeTimers({ now: Date.now() + 16 * 60 * 1000 })
    await pass()
    expect(mocks.planBinding).toHaveBeenCalledTimes(5)
  })

  it('plans everything when markers cannot be read, and on cf sync run', async () => {
    mocks.markers.mockRejectedValue(new Error('404'))
    await pass()
    await pass()
    expect(mocks.planBinding).toHaveBeenCalledTimes(4)

    mocks.markers.mockReset()
    await pass({ interactive: true })
    expect(mocks.markers).not.toHaveBeenCalled()
    expect(mocks.planBinding).toHaveBeenCalledTimes(6)
  })
})
