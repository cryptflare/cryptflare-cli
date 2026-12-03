/**
 * A sync pass must not keep sending requests to an API that is refusing
 * them, nor keep asking for an environment that does not exist.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ planBinding: vi.fn(), applyPlan: vi.fn() }))

vi.mock('@/lib/api', () => ({ getClient: () => ({}) }))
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

import { OVERLOAD_LIMIT, OVERLOAD_TOTAL_LIMIT, runPass } from '@/commands/sync-service/pass'
import type { SyncProject } from '@/lib/sync-registry'

const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { status })

const BASE = { push: true, dryRun: false, verbose: false, quiet: true }

function project(id: string, files: number): SyncProject {
  return {
    id,
    path: `/code/${id}`,
    workspace: id,
    enabled: true,
    bindings: Array.from({ length: files }, (_, i) => ({
      file: `f${i}/.env`,
      environment: `e${i}`,
    })),
  }
}

beforeEach(() => {
  mocks.planBinding.mockReset()
  mocks.applyPlan.mockReset()
})

describe('runPass', () => {
  it('stops the whole pass after repeated 503s instead of trying every file', async () => {
    mocks.planBinding.mockRejectedValue(httpError(503))
    const summary = await runPass({ projects: [project('a', 10), project('b', 10)], ...BASE })
    expect(summary.overloaded).toBe(true)
    expect(mocks.planBinding).toHaveBeenCalledTimes(OVERLOAD_LIMIT)
  })

  it('stops after OVERLOAD_TOTAL_LIMIT 503s even when other answers come between them', async () => {
    let call = 0
    mocks.planBinding.mockImplementation(async () => {
      throw httpError(call++ % 2 === 0 ? 503 : 400)
    })
    const summary = await runPass({ projects: [project('m', 30)], ...BASE })
    expect(summary.overloaded).toBe(true)
    // 503, 400, 503, ... : the fifth 503 is the ninth call.
    expect(mocks.planBinding).toHaveBeenCalledTimes(OVERLOAD_TOTAL_LIMIT * 2 - 1)
  })

  it('does not count failures that are not overload towards stopping', async () => {
    mocks.planBinding.mockRejectedValue(httpError(400))
    const summary = await runPass({ projects: [project('c', 5)], ...BASE })
    expect(summary.overloaded).toBeUndefined()
    expect(mocks.planBinding).toHaveBeenCalledTimes(5)
  })

  it('skips a file whose environment is missing on the next unattended pass', async () => {
    mocks.planBinding.mockRejectedValue(httpError(404))
    const p = project('d', 1)
    await runPass({ projects: [p], ...BASE })
    await runPass({ projects: [p], ...BASE })
    expect(mocks.planBinding).toHaveBeenCalledTimes(1)
    // A person running `cf sync run` always gets a fresh look.
    await runPass({ projects: [p], ...BASE, interactive: true })
    expect(mocks.planBinding).toHaveBeenCalledTimes(2)
  })
})
