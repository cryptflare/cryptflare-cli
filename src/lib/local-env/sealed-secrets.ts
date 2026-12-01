/**
 * An environment's secrets as `cf:v1` ciphertext, straight from the API.
 *
 * `POST .../secrets/reveal-local` answers the batch reveal sealed under the
 * environment's local-file key, and `secrets:use` opens it as well as
 * `secrets:read`. A member who may run an app with the values but not reveal
 * them pulls through here: `cf pull` writes the ciphertext into an env file,
 * and `cf run` decrypts it in memory for the child. See
 * `docs/guides/encrypted-env-files.md` (Run without reveal).
 */

import type { CryptFlare } from '@cryptflare/sdk'

import { errorStatus, isRecord, readPath, readString } from '@/lib/guards'
import { LOCAL_ENV_ERROR_CODES, LocalEnvError } from '@/lib/local-env/errors'
import type { KeyScope, Keyring } from '@/lib/local-env/keyring'
import { decryptValue, keyRefOf } from '@/lib/local-env/value-crypto'

/** Every secret of one environment, sealed under one key ref. */
export type SealedSecrets = {
  environmentId: string
  keyRef: string
  /** Secret key to `cf:v1` value. */
  values: Map<string, string>
}

const HTTP_FORBIDDEN = 403
const enc = encodeURIComponent

/** True when the API refused a plaintext reveal for want of permission. */
export function isRevealForbidden(err: unknown): boolean {
  return errorStatus(err) === HTTP_FORBIDDEN
}

function readPage(body: unknown, expectedRef: string | null) {
  const environmentId = readString(body, 'data', 'environmentId')
  const keyRef = readString(body, 'data', 'keyRef')
  const secrets = readPath(body, 'data', 'secrets')
  const next = readPath(body, 'data', 'nextCursor')
  if (
    !environmentId ||
    !keyRef ||
    !Array.isArray(secrets) ||
    (expectedRef && keyRef !== expectedRef)
  ) {
    throw new LocalEnvError(
      LOCAL_ENV_ERROR_CODES.KEY_MISMATCH,
      'The API answered the encrypted pull with an unexpected shape.',
    )
  }
  const values: Array<[string, string]> = []
  for (const item of secrets) {
    const key = isRecord(item) ? readString(item, 'key') : undefined
    const value = isRecord(item) ? readString(item, 'value') : undefined
    // Checked per value: a plaintext value here would be written to disk.
    if (!key || !value || keyRefOf(value) !== keyRef) {
      throw new LocalEnvError(
        LOCAL_ENV_ERROR_CODES.MALFORMED,
        `${key ?? 'a secret'}: the API returned a value that is not cf:v1 ciphertext under ${keyRef}.`,
      )
    }
    values.push([key, value])
  }
  return { environmentId, keyRef, values, nextCursor: typeof next === 'string' ? next : null }
}

/**
 * Pulls every secret of an environment (or one pod) sealed at `version`.
 * Pages until the API says there is nothing more.
 */
export async function fetchSealedSecrets(
  client: CryptFlare,
  scope: KeyScope & { pod?: string | undefined },
  version: number,
): Promise<SealedSecrets> {
  const path = `/v1/organisations/${enc(scope.org)}/workspaces/${enc(scope.workspace)}/environments/${enc(scope.environment)}/secrets/reveal-local`
  const values = new Map<string, string>()
  let keyRef: string | null = null
  let environmentId = ''
  let cursor: string | null = null

  do {
    const body = await client.request<unknown>({
      method: 'POST',
      path,
      body: {
        version,
        ...(scope.pod ? { podId: scope.pod } : {}),
        ...(cursor ? { cursor } : {}),
      },
    })
    const page = readPage(body, keyRef)
    keyRef = page.keyRef
    environmentId = page.environmentId
    for (const [key, value] of page.values) values.set(key, value)
    cursor = page.nextCursor
  } while (cursor)

  return { environmentId, keyRef: keyRef ?? '', values }
}

/**
 * Decrypts sealed secrets in memory with a key from `keyring`.
 *
 * @throws LocalEnvError when the key does not match the values (another
 *   environment) or a value fails authentication.
 */
export async function openSealedSecrets(
  sealed: SealedSecrets,
  keyring: Keyring,
  scope: KeyScope,
): Promise<Record<string, string>> {
  if (sealed.values.size === 0) return {}
  const key = (await keyring.forRefs(scope, [sealed.keyRef])).get(sealed.keyRef)
  if (!key || key.environmentId !== sealed.environmentId) {
    throw new LocalEnvError(
      LOCAL_ENV_ERROR_CODES.WRONG_KEY,
      `the pulled values belong to another environment than ${scope.workspace}/${scope.environment}.`,
    )
  }
  const out: Record<string, string> = {}
  for (const [name, value] of sealed.values) out[name] = decryptValue(value, name, key)
  return out
}
