import { describe, expect, it } from 'vitest'

import { readManifestGithub } from '@/lib/manifest-github'
import { parseManifest, renderManifest } from '@/lib/project-manifest'

const base = { version: 1, workspace: 'api', bindings: [{ file: '.env', environment: 'dev' }] }

describe('readManifestGithub', () => {
  it('reads pushes, a repository and a sync mode', () => {
    expect(
      readManifestGithub({
        repo: 'acme/api',
        syncMode: 'auto',
        push: [
          { environment: 'production' },
          { environment: 'staging', githubEnvironment: 'preview' },
          { environment: 'ci', githubEnvironment: null },
        ],
      }),
    ).toEqual({
      repo: 'acme/api',
      syncMode: 'auto',
      push: [
        { environment: 'production' },
        { environment: 'staging', githubEnvironment: 'preview' },
        { environment: 'ci', githubEnvironment: null },
      ],
    })
  })

  it('is absent unless the manifest opts in', () => {
    expect(readManifestGithub(undefined)).toBeUndefined()
    expect(parseManifest(base).github).toBeUndefined()
  })

  it.each([
    [{ push: [] }, '"github.push" must be a non-empty array'],
    [{ repo: 'api', push: [{ environment: 'x' }] }, '"github.repo" must be owner/name'],
    [{ syncMode: 'always', push: [{ environment: 'x' }] }, '"github.syncMode"'],
    [{ push: [{}] }, '"github.push[0].environment" is required'],
    [{ push: [{ environment: 'x', githubEnvironment: '' }] }, 'githubEnvironment'],
    [{ push: [{ environment: 'x' }, { environment: 'x' }] }, 'listed twice'],
  ])('refuses %j', (raw, message) => {
    expect(() => readManifestGithub(raw)).toThrow(message)
  })

  it('survives a parse and render round trip', () => {
    const github = { push: [{ environment: 'production' }] }
    const parsed = parseManifest({ ...base, github })
    expect(parsed.github).toEqual(github)
    expect(JSON.parse(renderManifest({ ...parsed, bindings: base.bindings })).github).toEqual(
      github,
    )
  })

  it('names the manifest field when the section is wrong', () => {
    expect(() => parseManifest({ ...base, github: { push: 'production' } })).toThrow('github.push')
  })
})
