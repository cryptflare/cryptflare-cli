/**
 * The optional `github` section of `.cryptflare.json`: which environments of
 * this repository are pushed to its GitHub Actions secrets.
 *
 * ```json
 * "github": {
 *   "syncMode": "auto",
 *   "push": [
 *     { "environment": "production" },
 *     { "environment": "staging", "githubEnvironment": "preview" },
 *     { "environment": "ci", "githubEnvironment": null }
 *   ]
 * }
 * ```
 *
 * `githubEnvironment` defaults to the environment's own name; `null` pushes
 * to repository-level secrets. `repo` defaults to the `origin` remote.
 * Pushing secrets into GitHub is never inferred: a repository opts in by
 * carrying this section, and `cf sync init` sets up what it names.
 */

import { isRecord } from '@/lib/guards'

/** GitHub caps an environment name at 255 characters. */
const MAX_GITHUB_ENV_LENGTH = 255

export type ManifestGithubPush = {
  environment: string
  /** GitHub environment, or null for repository secrets. Omitted means the same name. */
  githubEnvironment?: string | null
}

export type ManifestGithub = {
  /** `owner/name`. Defaults to the repository `origin` points at. */
  repo?: string
  syncMode?: 'auto' | 'manual'
  push: ManifestGithubPush[]
}

function fail(message: string): never {
  throw new Error(message)
}

/** Reads the section, or undefined when absent. Throws with the offending path on a bad value. */
export function readManifestGithub(raw: unknown): ManifestGithub | undefined {
  if (raw === undefined) return undefined
  if (!isRecord(raw)) fail('"github" must be an object when present')

  const repo = raw['repo']
  if (repo !== undefined && (typeof repo !== 'string' || !/^[^/\s]+\/[^/\s]+$/.test(repo))) {
    fail('"github.repo" must be owner/name')
  }
  const syncMode = raw['syncMode']
  if (syncMode !== undefined && syncMode !== 'auto' && syncMode !== 'manual') {
    fail('"github.syncMode" must be "auto" or "manual"')
  }
  const pushRaw = raw['push']
  if (!Array.isArray(pushRaw) || pushRaw.length === 0) {
    fail('"github.push" must be a non-empty array')
  }

  const seen = new Set<string>()
  const push = pushRaw.map((entry, i): ManifestGithubPush => {
    const at = `github.push[${i}]`
    if (!isRecord(entry)) fail(`"${at}" must be an object`)
    const environment = entry['environment']
    if (typeof environment !== 'string' || environment.trim() === '') {
      fail(`"${at}.environment" is required`)
    }
    const githubEnvironment = entry['githubEnvironment']
    if (
      githubEnvironment !== undefined &&
      githubEnvironment !== null &&
      (typeof githubEnvironment !== 'string' ||
        githubEnvironment.trim() === '' ||
        githubEnvironment.length > MAX_GITHUB_ENV_LENGTH)
    ) {
      fail(`"${at}.githubEnvironment" must be a GitHub environment name or null`)
    }
    if (seen.has(environment)) fail(`"${at}.environment" ${environment} is listed twice`)
    seen.add(environment)
    return {
      environment,
      ...(githubEnvironment !== undefined ? { githubEnvironment } : {}),
    }
  })

  return {
    ...(typeof repo === 'string' ? { repo } : {}),
    ...(syncMode === 'auto' || syncMode === 'manual' ? { syncMode } : {}),
    push,
  }
}
