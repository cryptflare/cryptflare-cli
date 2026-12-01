/**
 * `revealSecrets` for a role with `secrets:use` but not `secrets:read`: the
 * plaintext reveal is refused, and the values come back through
 * `reveal-local` as ciphertext, opened in memory.
 */
import { describe, expect, it } from 'vitest'

import type { CryptFlare } from '@cryptflare/sdk'

import { fetchLocalKey } from '@/lib/local-env/keyring'
import { fakeKeyApi } from '@/lib/local-env/testing/fake-key-api'
import { encryptValue } from '@/lib/local-env/value-crypto'
import { isRevealRestricted, revealSecrets } from '@/lib/reveal'

const forbidden = () => Object.assign(new Error('HTTP 403'), { status: 403 })

/** A client that refuses every plaintext reveal and seals `values` on reveal-local. */
async function restrictedClient(environment: string, values: Record<string, string>) {
  const keys = fakeKeyApi('reveal-fallback-root')
  const key = await fetchLocalKey(keys.client, { org: 'org_1', workspace: 'app', environment }, 1)
  const request = async (descriptor: { path: string }) => {
    if (!descriptor.path.endsWith('/secrets/reveal-local')) {
      return keys.client.request(descriptor as never)
    }
    return {
      data: {
        environmentId: key.environmentId,
        keyRef: key.keyRef,
        secrets: Object.entries(values).map(([name, value]) => ({
          key: name,
          value: encryptValue(value, name, key),
          version: 1,
        })),
        missing: [],
        nextCursor: null,
      },
    }
  }
  const reject = async () => {
    throw forbidden()
  }
  return {
    request,
    secrets: { revealAll: reject, revealMany: reject, reveal: reject, list: reject },
  } as unknown as CryptFlare
}

describe('revealSecrets() without secrets:read', () => {
  it('returns the values opened in memory and marks the scope restricted', async () => {
    const scope = { organisation: 'org_1', workspace: 'app', environment: 'dev' }
    const client = await restrictedClient('dev', { DB_URL: 'postgres://dev', API_KEY: 'k' })

    const values = await revealSecrets(client, scope)

    expect(Object.fromEntries(values)).toEqual({ DB_URL: 'postgres://dev', API_KEY: 'k' })
    expect(isRevealRestricted(scope)).toBe(true)
  })

  it('returns only the named keys', async () => {
    const scope = { organisation: 'org_1', workspace: 'app', environment: 'staging' }
    const client = await restrictedClient('staging', { DB_URL: 'x', API_KEY: 'k' })

    const values = await revealSecrets(client, scope, ['API_KEY'])

    expect([...values.keys()]).toEqual(['API_KEY'])
  })

  it('rethrows the 403 when the caller turns the fallback off', async () => {
    const scope = { organisation: 'org_1', workspace: 'app', environment: 'qa' }
    const client = await restrictedClient('qa', { DB_URL: 'x' })

    await expect(
      revealSecrets(client, scope, undefined, { sealedFallback: false }),
    ).rejects.toMatchObject({ status: 403 })
    expect(isRevealRestricted(scope)).toBe(false)
  })
})
