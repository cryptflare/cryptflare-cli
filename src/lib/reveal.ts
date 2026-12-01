import type { CryptFlare } from '@cryptflare/sdk'

import { getOrg } from '@/lib/config'
import { errorStatus } from '@/lib/guards'
import { Keyring } from '@/lib/local-env/keyring'
import {
  fetchSealedSecrets,
  isRevealForbidden,
  openSealedSecrets,
} from '@/lib/local-env/sealed-secrets'
import { MAX_BATCH_SIZE, chunk } from '@/lib/secret-validation'

type Scope = {
  organisation?: string
  workspace: string
  environment: string
  podId?: string
}

type RevealOptions = {
  /**
   * `false` rethrows the 403 a role without `secrets:read` gets, instead of
   * falling back to sealed values. For callers that write what they reveal
   * to disk and must choose ciphertext themselves (`cf pull`).
   */
  sealedFallback?: boolean
}

/** Scopes this process learnt it may run with but not reveal (`secrets:use`). */
const restrictedScopes = new Set<string>()

function scopeId(scope: Scope): string {
  return `${scope.organisation ?? getOrg() ?? ''}/${scope.workspace}/${scope.environment}`
}

/**
 * Whether a reveal in this scope fell back to sealed values: the member may
 * run with the values but not reveal them. Anything that writes values to
 * disk for this scope writes ciphertext (`cf sync` treats the binding as
 * encrypted).
 */
export function isRevealRestricted(scope: Scope): boolean {
  return restrictedScopes.has(scopeId(scope))
}

/**
 * The same values, for a role with `secrets:use` but not `secrets:read`:
 * pulled as `cf:v1` ciphertext and opened in memory, never on disk here.
 */
async function revealSealed(
  client: CryptFlare,
  scope: Scope,
  keys?: string[],
): Promise<Map<string, string>> {
  const org = scope.organisation ?? getOrg() ?? ''
  const keyScope = { org, workspace: scope.workspace, environment: scope.environment }
  const sealed = await fetchSealedSecrets(client, { ...keyScope, pod: scope.podId }, 1)
  const opened = await openSealedSecrets(sealed, new Keyring(client), keyScope)
  restrictedScopes.add(scopeId(scope))
  const wanted = keys ? new Set(keys) : null
  return new Map(Object.entries(opened).filter(([key]) => !wanted || wanted.has(key)))
}

/**
 * Decrypts secrets in as few requests as possible.
 *
 * Every caller here used to loop `secrets.reveal()` once per key. That is one
 * full request per secret to move one value, so bootstrapping a ten-file
 * repository cost 69 requests. `secrets.revealMany` does the same work in
 * one request per 100 keys, and `secrets.revealAll` walks a whole
 * environment page by page.
 *
 * The server counts the reveal budget in secrets per minute. When it is
 * exhausted the SDK waits out `Retry-After` and continues, so a large
 * bootstrap slows down instead of failing.
 *
 * @param keys Keys to fetch. Omit to fetch every secret in the environment.
 */
export async function revealSecrets(
  client: CryptFlare,
  scope: Scope,
  keys?: string[],
  options: RevealOptions = {},
): Promise<Map<string, string>> {
  try {
    return await revealPlain(client, scope, keys)
  } catch (err) {
    if (!isRevealForbidden(err) || options.sealedFallback === false) throw err
    return revealSealed(client, scope, keys)
  }
}

async function revealPlain(
  client: CryptFlare,
  scope: Scope,
  keys?: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()

  if (keys && keys.length === 0) return out

  try {
    if (!keys) {
      for (const secret of await client.secrets.revealAll(scope)) out.set(secret.key, secret.value)
      return out
    }

    // Chunked because the endpoint caps named keys at MAX_BATCH_SIZE, the
    // same ceiling the create/update batches use.
    for (const batch of chunk(keys)) {
      const res = await client.secrets.revealMany({ ...scope, keys: batch })
      for (const secret of res.secrets) out.set(secret.key, secret.value)
    }
    return out
  } catch (err) {
    // An API deployed before this endpoint existed answers 404. Falling back
    // keeps a newer CLI working against an older server instead of failing
    // outright; everything else is a real error and propagates.
    if (errorStatus(err) !== 404) throw err
    return revealOneByOne(client, scope, keys)
  }
}

/** Pre-batch behaviour, kept only as the compatibility path. */
async function revealOneByOne(
  client: CryptFlare,
  scope: Scope,
  keys?: string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  let wanted = keys

  if (!wanted) {
    wanted = []
    for await (const secret of await client.secrets.list(scope)) wanted.push(secret.key)
  }

  for (const key of wanted) {
    const revealed = await client.secrets.reveal({ ...scope, key })
    out.set(revealed.key, revealed.value)
  }
  return out
}

export { MAX_BATCH_SIZE }
