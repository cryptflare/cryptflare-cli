import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { fakeClient, INSTALLED } from '@/lib/github-push/connect.test'
import { githubTools } from '@/lib/mcp/github-tool'
import type { McpTool } from '@/lib/mcp/protocol'
import { MANIFEST_FILENAME } from '@/lib/project-manifest'
import { emptyRegistry } from '@/lib/sync-registry'

let root: string

function writeManifest(extra: Record<string, unknown> = {}) {
  writeFileSync(
    join(root, MANIFEST_FILENAME),
    JSON.stringify({
      version: 1,
      org: 'org_1',
      workspace: 'api',
      bindings: [{ file: '.env', environment: 'production' }],
      ...extra,
    }),
  )
}

function tools(fake: ReturnType<typeof fakeClient>): Record<string, McpTool> {
  const list = githubTools({
    client: fake.client,
    cwd: root,
    loadRegistry: emptyRegistry,
    git: () => 'git@github.com:acme/api.git',
    gh: () => ({ ok: false, message: 'gh missing' }),
  })
  return Object.fromEntries(list.map((tool) => [tool.name, tool]))
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'cf-gh-tool-'))
  writeManifest()
})
afterEach(() => rmSync(root, { recursive: true, force: true }))

describe('github_status', () => {
  it('reads the repository from the remote and the environment from the binding', async () => {
    const fake = fakeClient({ integrations: [INSTALLED], repos: ['acme/api'] })
    const result = await tools(fake)['github_status']!.run({})
    expect(result).toMatchObject({
      repository: 'acme/api',
      workspace: 'api',
      reachable: true,
      pushes: [{ environment: 'production', githubEnvironment: 'production', exists: false }],
      next: 'github_connect would create 1 push(es).',
    })
    expect(fake.create).not.toHaveBeenCalled()
  })

  it('hands back the install link when the App is not on the owner', async () => {
    const result = (await tools(fakeClient())['github_status']!.run({})) as { next: string }
    expect(result.next).toContain('https://github.com/apps/cryptflare/install')
  })

  it('uses the manifest github section when there is one', async () => {
    writeManifest({ github: { push: [{ environment: 'dev', githubEnvironment: null }] } })
    const fake = fakeClient({ integrations: [INSTALLED], repos: ['acme/api'] })
    const result = await tools(fake)['github_status']!.run({})
    expect(result).toMatchObject({
      pushes: [{ environment: 'dev', githubEnvironment: '(repository secrets)' }],
    })
  })
})

describe('github_connect', () => {
  it('creates the push, then skips it the next time', async () => {
    const fake = fakeClient({ integrations: [INSTALLED], repos: ['acme/api'] })
    const connect = tools(fake)['github_connect']!
    expect(await connect.run({ syncMode: 'auto' })).toMatchObject({
      created: [{ env: 'production', githubEnvironment: 'production' }],
    })
    expect(await connect.run({})).toMatchObject({ created: [], skipped: ['production'] })
    expect(fake.create).toHaveBeenCalledOnce()
    expect(fake.create).toHaveBeenCalledWith(expect.objectContaining({ syncMode: 'auto' }))
  })

  it('refuses until the App reaches the repository', async () => {
    const fake = fakeClient({ integrations: [INSTALLED], repos: ['acme/other'] })
    await expect(tools(fake)['github_connect']!.run({})).rejects.toThrow('not given acme/api')
    expect(fake.create).not.toHaveBeenCalled()
  })

  it('refuses a malformed repository', async () => {
    const fake = fakeClient({ integrations: [INSTALLED] })
    await expect(tools(fake)['github_connect']!.run({ repo: 'not a repo' })).rejects.toThrow(
      'owner/name',
    )
  })
})
