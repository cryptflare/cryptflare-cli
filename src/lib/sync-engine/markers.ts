import { statSync } from 'node:fs'

import type { CryptFlare } from '@cryptflare/sdk'

import { scopeFor, type Scope } from '@/lib/sync-engine/plan'
import type { SyncProject } from '@/lib/sync-registry'

/** Most environments the API answers in one markers call. */
const MARKERS_PER_CALL = 100

/**
 * How often a pass ignores the markers and plans every binding anyway. A
 * marker misses one change in a rare case (a secret deleted and another
 * created in the same second, with the same version sum), so this bounds
 * how long such a change can wait.
 */
export const FULL_PASS_INTERVAL_MS = 15 * 60 * 1000

/** What a binding looked like the last time it was planned cleanly. */
type Seen = { marker: string; file: string }

const seen = new Map<string, Seen>()
let lastFullPassAt = 0

function scopeKey(scope: Scope): string {
  return `${scope.organisation ?? ''}\u0000${scope.workspace}\u0000${scope.environment}`
}

/** The local file's size and modification time, or `absent`. */
function fileSignature(filePath: string): string {
  try {
    const stat = statSync(filePath)
    return `${stat.size}:${stat.mtimeMs}`
  } catch {
    return 'absent'
  }
}

/** Every binding's scope; a binding without a workspace is left to fail in the pass. */
export function scopesOf(projects: readonly SyncProject[]): Scope[] {
  return projects.flatMap((project) =>
    project.bindings.flatMap((binding) => {
      try {
        return [scopeFor(project, binding)]
      } catch {
        return []
      }
    }),
  )
}

/**
 * The current marker of each scope's environment, keyed by `scopeKey`, in
 * one call per organisation per 100 environments. Null when the markers
 * cannot be read (an older API, a workspace-limited token, a network
 * error): the pass then plans every binding as before.
 */
export async function fetchMarkers(
  client: CryptFlare,
  scopes: readonly Scope[],
): Promise<Map<string, string | null> | null> {
  const byOrg = new Map<string, Scope[]>()
  for (const scope of scopes) {
    const org = scope.organisation ?? ''
    byOrg.set(org, [...(byOrg.get(org) ?? []), scope])
  }
  const out = new Map<string, string | null>()
  try {
    for (const [org, list] of byOrg) {
      const unique = [...new Map(list.map((scope) => [scopeKey(scope), scope])).values()]
      for (let i = 0; i < unique.length; i += MARKERS_PER_CALL) {
        const part = unique.slice(i, i + MARKERS_PER_CALL)
        const answer = await client.environments.markers({
          ...(org ? { organisation: org } : {}),
          environments: part.map((scope) => ({
            workspace: scope.workspace,
            environment: scope.environment,
          })),
        })
        part.forEach((scope, index) => out.set(scopeKey(scope), answer[index]?.marker ?? null))
      }
    }
  } catch {
    return null
  }
  return out
}

/**
 * Whether this pass plans every binding regardless of markers: the first
 * pass, then every `FULL_PASS_INTERVAL_MS`. Calling it starts the interval
 * again when it answers true.
 */
export function startFullPassIfDue(now = Date.now()): boolean {
  if (now - lastFullPassAt < FULL_PASS_INTERVAL_MS) return false
  lastFullPassAt = now
  return true
}

/**
 * Whether a binding can be skipped: its environment's marker and its local
 * file are both as they were when it was last planned cleanly.
 */
export function bindingUnchanged(
  label: string,
  scope: Scope,
  filePath: string,
  markers: Map<string, string | null> | null,
): boolean {
  const marker = markers?.get(scopeKey(scope))
  const prior = seen.get(label)
  if (!marker || !prior) return false
  return prior.marker === marker && prior.file === fileSignature(filePath)
}

/**
 * Records a binding planned and applied with no conflict or failure, so the
 * next pass can skip it while nothing changes. A pull rewrites the file and
 * a push moves the marker, so either way the next pass plans it once more
 * and then settles.
 */
export function rememberBinding(
  label: string,
  scope: Scope,
  filePath: string,
  markers: Map<string, string | null> | null,
): void {
  const marker = markers?.get(scopeKey(scope))
  if (!marker) {
    seen.delete(label)
    return
  }
  seen.set(label, { marker, file: fileSignature(filePath) })
}

/** Forgets a binding, so the next pass plans it. */
export function forgetBinding(label: string): void {
  seen.delete(label)
}

/** Test hook: clears what was seen and the full-pass clock. */
export function resetMarkerMemory(): void {
  seen.clear()
  lastFullPassAt = 0
}
