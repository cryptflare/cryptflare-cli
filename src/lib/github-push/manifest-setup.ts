/**
 * Applies the `github` section of `.cryptflare.json`: creates the pushes it
 * names that do not exist yet. Run by `cf sync init`, so a fresh clone or a
 * repository the sync service sets up gets its GitHub pushes too.
 *
 * Idempotent, and never fails the setup it runs inside: a missing App
 * installation, an unreachable repository or a refused request is reported
 * in one line with what to do, and the rest of `cf sync init` carries on.
 */

import type { CryptFlare } from '@cryptflare/sdk'

import { errorMessage } from '@/lib/guards'
import { createPushes, planGithubPushes } from '@/lib/github-push/connect'
import { ensureGithubEnvironments, type GhRunner } from '@/lib/github-push/gh-repo'
import { installationSettingsUrl } from '@/lib/github-push/install'
import { localRepo } from '@/lib/github-push/local-repo'
import type { GitRunner } from '@/lib/github-push/remote'
import type { PushTarget } from '@/lib/github-push/targets'
import type { ManifestGithub } from '@/lib/manifest-github'

export type ManifestGithubLog = {
  success: (message: string) => void
  info: (message: string) => void
  warn: (message: string) => void
}

/** The push targets the section names. */
export function manifestPushTargets(github: ManifestGithub): PushTarget[] {
  return github.push.map((entry) => ({
    env: entry.environment,
    githubEnvironment:
      entry.githubEnvironment === undefined ? entry.environment : entry.githubEnvironment,
  }))
}

/** What happened, for callers that report it themselves (the local MCP tool, tests). */
export type ManifestGithubOutcome =
  | { status: 'created'; created: string[]; skipped: string[] }
  | { status: 'not-github' | 'not-installed' | 'unreachable' | 'failed'; message: string }

export async function applyManifestGithub(
  client: CryptFlare,
  input: {
    organisation: string
    workspace: string
    root: string
    github: ManifestGithub
    log: ManifestGithubLog
    gh?: GhRunner
    git?: GitRunner
  },
): Promise<ManifestGithubOutcome> {
  const { organisation, github, log } = input
  try {
    const local = localRepo(input.root, github.repo, {
      ...(input.gh ? { gh: input.gh } : {}),
      ...(input.git ? { git: input.git } : {}),
    })
    if (!local) {
      const message =
        'GitHub pushes skipped: this repository has no GitHub remote. Set "github.repo".'
      log.warn(message)
      return { status: 'not-github', message }
    }
    const { repo, checked } = local
    const where = `${repo.owner}/${repo.name}`
    const targets = manifestPushTargets(github)
    const plan = await planGithubPushes(client, {
      organisation,
      workspace: input.workspace,
      targets,
      repo,
    })

    if (!plan.integration) {
      const message = `GitHub pushes to ${where} not set up: the CryptFlare GitHub App is not installed on ${repo.owner}. Run \`cf github connect\` in this repository to install it.`
      log.warn(message)
      return { status: 'not-installed', message }
    }
    if (plan.reachable === false) {
      const message = `GitHub pushes to ${where} not set up: the CryptFlare GitHub App cannot reach it. Add it at ${installationSettingsUrl(plan.integration)}.`
      log.warn(message)
      return { status: 'unreachable', message }
    }

    const fresh = plan.targets.filter((target) => !target.exists)
    const wanted = fresh.flatMap((t) => (t.githubEnvironment ? [t.githubEnvironment] : []))
    if (checked) {
      for (const name of ensureGithubEnvironments(repo, wanted, true, input.gh)) {
        log.success(`Created GitHub environment ${name} on ${where}`)
      }
    } else if (wanted.length > 0) {
      log.info(
        `gh is not available, so GitHub environments ${wanted.join(', ')} on ${where} are not checked. Pushes to one that does not exist fail until it is created.`,
      )
    }

    const { created, skipped } = await createPushes(client, organisation, plan, repo, {
      syncMode: github.syncMode ?? 'manual',
    })
    for (const push of created) {
      const destination = push.githubEnvironment
        ? `environment ${push.githubEnvironment}`
        : 'repository secrets'
      log.success(`${push.env} -> ${where} ${destination}`)
    }
    return {
      status: 'created',
      created: created.map((push) => push.env),
      skipped,
    }
  } catch (err) {
    const message = `GitHub pushes not set up: ${errorMessage(err)}`
    log.warn(message)
    return { status: 'failed', message }
  }
}
