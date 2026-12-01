import { describe, expect, it } from 'vitest'

import type { CryptFlare } from '@cryptflare/sdk'

import { LOCAL_ENV_ERROR_CODES } from '@/lib/local-env/errors'
import { fetchLocalKey, Keyring, type KeyScope } from '@/lib/local-env/keyring'
import {
  fetchSealedSecrets,
  isRevealForbidden,
  openSealedSecrets,
} from '@/lib/local-env/sealed-secrets'
import { fakeKeyApi, type FakeKeyApi } from '@/lib/local-env/testing/fake-key-api'
import { encryptValue } from '@/lib/local-env/value-crypto'

const SCOPE: KeyScope = { org: 'org_1', workspace: 'app', environment: 'dev' }

type Page = {
  keyRef: string
  environmentId: string
  secrets: Array<{ key: string; value: string }>
}

/**
 * A client whose `reveal-local` answers with `pages` in order, each pointing
 * at the next by cursor, and whose `local-key` is the fake key API.
 */
function clientWith(keys: FakeKeyApi, pages: Page[]) {
  const bodies: unknown[] = []
  const request = async (descriptor: { path: string; body?: unknown }) => {
    if (!descriptor.path.endsWith('/secrets/reveal-local')) {
      return keys.client.request(descriptor as never)
    }
    bodies.push(descriptor.body)
    const index = bodies.length - 1
    return {
      data: {
        ...pages[index],
        missing: [],
        nextCursor: index < pages.length - 1 ? `cursor_${index}` : null,
      },
    }
  }
  return { client: { request } as unknown as CryptFlare, bodies }
}

async function sealedPage(keys: FakeKeyApi, values: Record<string, string>, scope = SCOPE) {
  const key = await fetchLocalKey(keys.client, scope, 1)
  return {
    keyRef: key.keyRef,
    environmentId: key.environmentId,
    secrets: Object.entries(values).map(([name, value]) => ({
      key: name,
      value: encryptValue(value, name, key),
    })),
  }
}

describe('fetchSealedSecrets()', () => {
  it('follows nextCursor until the last page and keeps every value as cf:v1', async () => {
    const keys = fakeKeyApi('sealed-root')
    const pages = [
      await sealedPage(keys, { DB_URL: 'postgres://dev' }),
      await sealedPage(keys, { STRIPE_SECRET_KEY: 'sk_test_1' }),
    ]
    const { client, bodies } = clientWith(keys, pages)

    const sealed = await fetchSealedSecrets(client, SCOPE, 1)

    expect(bodies).toEqual([{ version: 1 }, { version: 1, cursor: 'cursor_0' }])
    expect([...sealed.values.keys()]).toEqual(['DB_URL', 'STRIPE_SECRET_KEY'])
    expect([...sealed.values.values()].every((value) => value.startsWith('cf:v1:'))).toBe(true)
  })

  it('refuses a plaintext value rather than hand it on to be written to disk', async () => {
    const keys = fakeKeyApi('sealed-root')
    const page = await sealedPage(keys, { DB_URL: 'x' })
    page.secrets[0] = { key: 'DB_URL', value: 'postgres://plaintext' }
    const { client } = clientWith(keys, [page])

    await expect(fetchSealedSecrets(client, SCOPE, 1)).rejects.toMatchObject({
      code: LOCAL_ENV_ERROR_CODES.MALFORMED,
    })
  })
})

describe('openSealedSecrets()', () => {
  it('decrypts every value with the environment key, in memory', async () => {
    const keys = fakeKeyApi('sealed-root')
    const { client } = clientWith(keys, [
      await sealedPage(keys, { DB_URL: 'postgres://dev', STRIPE_SECRET_KEY: 'sk_test_1' }),
    ])
    const sealed = await fetchSealedSecrets(client, SCOPE, 1)

    expect(await openSealedSecrets(sealed, new Keyring(client), SCOPE)).toEqual({
      DB_URL: 'postgres://dev',
      STRIPE_SECRET_KEY: 'sk_test_1',
    })
  })

  it('refuses values sealed for another environment', async () => {
    const keys = fakeKeyApi('sealed-root')
    const prod = { ...SCOPE, environment: 'prod' }
    const { client } = clientWith(keys, [await sealedPage(keys, { DB_URL: 'prod-db' }, prod)])
    const sealed = await fetchSealedSecrets(client, SCOPE, 1)

    await expect(openSealedSecrets(sealed, new Keyring(client), SCOPE)).rejects.toMatchObject({
      code: LOCAL_ENV_ERROR_CODES.WRONG_KEY,
    })
  })
})

describe('isRevealForbidden()', () => {
  it('returns true for a 403', () => {
    expect(isRevealForbidden(Object.assign(new Error('forbidden'), { status: 403 }))).toBe(true)
  })

  it('returns false for any other status or a network error', () => {
    expect(isRevealForbidden(Object.assign(new Error('gone'), { status: 404 }))).toBe(false)
    expect(isRevealForbidden(new Error('fetch failed'))).toBe(false)
  })
})
