import { describe, expect, it, vi } from 'vitest'

import type { CryptFlare } from '@cryptflare/sdk'

import {
  applyManifestGithub,
  createPushes,
  parseGithubRemote,
  planGithubPushes,
  repoFromGitRemote,
} from '@/lib/github-push'

type Fake = {
  integrations: Array<Record<string, unknown>>
  repos: string[]
  connections: Array<Record<string, unknown>>
}

/** The SDK surface the GitHub push code calls, over in-memory state. */
export function fakeClient(state: Partial<Fake> = {}) {
  const s: Fake = { integrations: [], repos: [], connections: [], ...state }
  const create = vi.fn(async (input: Record<string, unknown>) => {
    const id = `sc_${s.connections.length + 1}`
    s.connections.push({ ...input, id })
    return { data: { id, merged: false } }
  })
  const trigger = vi.fn(async () => ({}))
  const client = {
    workspaces: { list: async () => [{ id: 'ws_1', slug: 'api' }] },
    environments: {
      list: async () => [
        { id: 'env_dev', slug: 'dev' },
        { id: 'env_prod', slug: 'production' },
      ],
    },
    syncConnections: { list: async () => ({ data: s.connections }), create, trigger },
    integrations: {
      list: async () => ({ data: s.integrations }),
      listRepositories: async () => ({
        data: { repos: s.repos.map((full_name) => ({ full_name })) },
      }),
      githubInstallUrl: async () => ({
        data: { url: 'https://github.com/apps/cryptflare/install' },
      }),
    },
  }
  return { client: client as unknown as CryptFlare, create, trigger, state: s }
}

export const INSTALLED = {
  id: 'int_1',
  provider: 'github',
  externalOrgLogin: 'Acme',
  installationId: 7,
  accountType: 'Organization',
  repositorySelection: 'selected',
  status: 'active',
}

const repo = { owner: 'acme', name: 'api' }
const targets = [{ env: 'production', githubEnvironment: 'production' }]

describe('parseGithubRemote', () => {
  it.each([
    'git@github.com:acme/api.git',
    'https://github.com/acme/api.git',
    'https://github.com/acme/api',
    'https://token@github.com/acme/api.git',
    'ssh://git@github.com/acme/api.git',
  ])('reads %s', (url) => {
    expect(parseGithubRemote(url)).toEqual(repo)
  })

  it('refuses other hosts', () => {
    expect(parseGithubRemote('git@gitlab.com:acme/api.git')).toBeNull()
    expect(parseGithubRemote('https://github.com.evil.com/acme/api')).toBeNull()
  })

  it('reads origin through git', () => {
    expect(repoFromGitRemote('/r', () => 'git@github.com:acme/api.git\n')).toEqual(repo)
    expect(repoFromGitRemote('/r', () => null)).toBeNull()
  })
})

describe('planGithubPushes', () => {
  it('finds the installation, checks reach, and marks pushes that exist', async () => {
    const { client } = fakeClient({
      integrations: [INSTALLED],
      repos: ['acme/api'],
      connections: [
        {
          provider: 'github',
          environmentId: 'env_prod',
          providerConfig: { owner: 'acme', repo: 'api', environment: 'production' },
        },
      ],
    })
    const plan = await planGithubPushes(client, {
      organisation: 'org',
      workspace: 'api',
      targets: [...targets, { env: 'dev', githubEnvironment: null }],
      repo,
    })
    expect(plan.integration?.id).toBe('int_1')
    expect(plan.reachable).toBe(true)
    expect(plan.targets.map((t) => [t.environmentSlug, t.exists])).toEqual([
      ['production', true],
      ['dev', false],
    ])
  })

  it('reports an installation that was not given the repository', async () => {
    const { client } = fakeClient({ integrations: [INSTALLED], repos: ['acme/other'] })
    const plan = await planGithubPushes(client, {
      organisation: 'org',
      workspace: 'api',
      targets,
      repo,
    })
    expect(plan.reachable).toBe(false)
  })

  it('reports no installation on the owner', async () => {
    const { client } = fakeClient()
    const plan = await planGithubPushes(client, {
      organisation: 'org',
      workspace: 'api',
      targets,
      repo,
    })
    expect(plan.integration).toBeNull()
    expect(plan.reachable).toBeNull()
  })
})

describe('createPushes', () => {
  it('creates only what is missing and queues a push when asked', async () => {
    const { client, create, trigger } = fakeClient({
      integrations: [INSTALLED],
      repos: ['acme/api'],
    })
    const plan = await planGithubPushes(client, {
      organisation: 'org',
      workspace: 'api',
      targets,
      repo,
    })
    const result = await createPushes(client, 'org', plan, repo, { syncMode: 'auto', push: true })
    expect(result.created).toEqual([
      { id: 'sc_1', env: 'production', githubEnvironment: 'production' },
    ])
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        environmentId: 'env_prod',
        authMethod: 'github_app',
        syncMode: 'auto',
        providerConfig: {
          owner: 'acme',
          repo: 'api',
          secretType: 'actions',
          environment: 'production',
        },
      }),
    )
    expect(trigger).toHaveBeenCalledOnce()
  })

  it('adds named keys to an existing push instead of skipping it', async () => {
    const { client, create, trigger } = fakeClient({
      integrations: [INSTALLED],
      repos: ['acme/api'],
      connections: [
        {
          provider: 'github',
          environmentId: 'env_prod',
          providerConfig: { owner: 'acme', repo: 'api', environment: 'production' },
        },
      ],
    })
    create.mockResolvedValueOnce({ data: { id: 'sc_old', merged: true } })
    const plan = await planGithubPushes(client, {
      organisation: 'org',
      workspace: 'api',
      targets,
      repo,
    })
    const result = await createPushes(client, 'org', plan, repo, {
      syncMode: 'manual',
      keyFilter: ['STRIPE_SECRET_KEY'],
      push: true,
    })
    expect(result).toMatchObject({ created: [], skipped: [] })
    expect(result.merged).toEqual([
      { id: 'sc_old', env: 'production', githubEnvironment: 'production' },
    ])
    expect(trigger).not.toHaveBeenCalled()
  })

  it('leaves an existing push alone when no keys are named', async () => {
    const { client, create } = fakeClient({
      integrations: [INSTALLED],
      repos: ['acme/api'],
      connections: [
        {
          provider: 'github',
          environmentId: 'env_prod',
          providerConfig: { owner: 'acme', repo: 'api', environment: 'production' },
        },
      ],
    })
    const plan = await planGithubPushes(client, {
      organisation: 'org',
      workspace: 'api',
      targets,
      repo,
    })
    const result = await createPushes(client, 'org', plan, repo, { syncMode: 'manual' })
    expect(result.skipped).toEqual(['production'])
    expect(create).not.toHaveBeenCalled()
  })
})

describe('applyManifestGithub', () => {
  const log = () => ({ success: vi.fn(), info: vi.fn(), warn: vi.fn() })
  const git = () => 'git@github.com:acme/api.git'
  const noGh = () => ({ ok: false as const, message: 'gh missing' })
  const github = { push: [{ environment: 'production' }] }

  it('creates the pushes the section names, once', async () => {
    const fake = fakeClient({ integrations: [INSTALLED], repos: ['acme/api'] })
    const input = {
      organisation: 'org',
      workspace: 'api',
      root: '/r',
      github,
      log: log(),
      git,
      gh: noGh,
    }
    expect(await applyManifestGithub(fake.client, input)).toEqual({
      status: 'created',
      created: ['production'],
      skipped: [],
    })
    expect(await applyManifestGithub(fake.client, input)).toEqual({
      status: 'created',
      created: [],
      skipped: ['production'],
    })
    expect(fake.create).toHaveBeenCalledOnce()
  })

  it('creates nothing and says what to do when the App is not installed', async () => {
    const fake = fakeClient()
    const l = log()
    const outcome = await applyManifestGithub(fake.client, {
      organisation: 'org',
      workspace: 'api',
      root: '/r',
      github,
      log: l,
      git,
      gh: noGh,
    })
    expect(outcome.status).toBe('not-installed')
    expect(l.warn).toHaveBeenCalledWith(expect.stringContaining('cf github connect'))
    expect(fake.create).not.toHaveBeenCalled()
  })

  it('never throws, so it cannot fail the setup around it', async () => {
    const fake = fakeClient()
    fake.client.workspaces.list = async () => {
      throw new Error('network down')
    }
    const outcome = await applyManifestGithub(fake.client, {
      organisation: 'org',
      workspace: 'api',
      root: '/r',
      github,
      log: log(),
      git,
      gh: noGh,
    })
    expect(outcome).toEqual({ status: 'failed', message: 'GitHub pushes not set up: network down' })
  })
})
