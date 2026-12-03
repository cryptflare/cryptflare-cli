/**
 * `github_status` and `github_connect`: let an agent push this repository's
 * CryptFlare environments to its GitHub Actions secrets.
 *
 * The agent names nothing it cannot see: the repository comes from the git
 * remote, the organisation and workspace from `.cryptflare.json`, and the
 * environments from the manifest's `github` section or the bound file.
 * `github_status` only reads; `github_connect` creates, and refuses until the
 * CryptFlare GitHub App is installed on the owner and reaches the repository.
 * No secret value is read or returned by either.
 */

import type { CryptFlare } from '@cryptflare/sdk'

import {
  createPushes,
  ensureGithubEnvironments,
  installationSettingsUrl,
  localRepo,
  manifestPushTargets,
  parsePushTargets,
  planGithubPushes,
  type GhRunner,
  type GithubPushPlan,
  type GitHubRepo,
  type GitRunner,
} from '@/lib/github-push'
import { isStringArray } from '@/lib/guards'
import type { ManifestGithub } from '@/lib/manifest-github'
import { findManifestRoot } from '@/lib/project-context'
import { loadManifest } from '@/lib/project-manifest'
import { scopeFor } from '@/lib/sync-engine'
import type { SyncRegistry } from '@/lib/sync-registry'

import { resolveLocalProject, selectBinding } from '@/lib/mcp/project'
import type { McpTool } from '@/lib/mcp/protocol'

export type GithubToolDeps = {
  client: CryptFlare
  cwd: string
  loadRegistry: () => SyncRegistry
  gh?: GhRunner
  git?: GitRunner
}

const MAX_ENVIRONMENTS = 20

type Args = Record<string, unknown>
type Parsed = { repo?: string; environments?: string[]; repositorySecrets: boolean }

function readArgs(args: Args): Parsed {
  const repo = args['repo']
  if (repo !== undefined && (typeof repo !== 'string' || !/^[\w.-]+\/[\w.-]+$/.test(repo))) {
    throw new Error('`repo` must be owner/name')
  }
  const environments = args['environments']
  if (
    environments !== undefined &&
    (!isStringArray(environments) ||
      environments.length === 0 ||
      environments.length > MAX_ENVIRONMENTS)
  ) {
    throw new Error(`\`environments\` must be 1 to ${MAX_ENVIRONMENTS} strings`)
  }
  return {
    ...(typeof repo === 'string' ? { repo } : {}),
    ...(environments ? { environments } : {}),
    repositorySecrets: args['repositorySecrets'] === true,
  }
}

const TARGET_PROPERTIES = {
  repo: {
    type: 'string',
    maxLength: 140,
    description: 'owner/name. Defaults to the repository the git remote `origin` points at.',
  },
  environments: {
    type: 'array',
    items: { type: 'string', maxLength: 300 },
    maxItems: MAX_ENVIRONMENTS,
    description:
      'Environments to push, each `env` or `env:github-environment`. Defaults to the manifest\'s "github" section, then the bound file\'s environment.',
  },
  repositorySecrets: {
    type: 'boolean',
    description:
      'Push one environment to repository-level secrets instead of a GitHub environment.',
  },
} as const

type Planned = {
  organisation: string
  repo: GitHubRepo
  checked: boolean
  section: ManifestGithub | undefined
  plan: GithubPushPlan
}

async function planFor(deps: GithubToolDeps, args: Parsed): Promise<Planned> {
  const project = resolveLocalProject(deps.cwd, deps.loadRegistry())
  const scope = scopeFor(project, selectBinding(project, deps.cwd, undefined))
  if (!scope.organisation) {
    throw new Error('The project names no organisation. Add "org" to .cryptflare.json.')
  }
  const root = findManifestRoot(deps.cwd)
  const section = root && !args.environments ? loadManifest(root).github : undefined
  const local = localRepo(project.path, args.repo ?? section?.repo, {
    ...(deps.gh ? { gh: deps.gh } : {}),
    ...(deps.git ? { git: deps.git } : {}),
  })
  if (!local) throw new Error('This repository has no GitHub remote. Pass `repo` as owner/name.')

  const targets = section
    ? manifestPushTargets(section)
    : parsePushTargets(args.environments ?? [], scope.environment, args.repositorySecrets)
  const plan = await planGithubPushes(deps.client, {
    organisation: scope.organisation,
    workspace: scope.workspace,
    targets,
    repo: local.repo,
  })
  return { organisation: scope.organisation, ...local, section, plan }
}

function describe(planned: Planned) {
  const { plan } = planned
  return {
    repository: plan.repository,
    workspace: plan.workspace.slug,
    installation: plan.integration
      ? {
          owner: plan.integration.externalOrgLogin,
          repositories: plan.integration.repositorySelection,
        }
      : null,
    reachable: plan.reachable,
    pushes: plan.targets.map((t) => ({
      environment: t.environmentSlug,
      githubEnvironment: t.githubEnvironment ?? '(repository secrets)',
      exists: t.exists,
    })),
    githubEnvironmentsChecked: planned.checked,
  }
}

/** What stands in the way of creating, as an instruction for the user, or null. */
async function blocker(deps: GithubToolDeps, planned: Planned): Promise<string | null> {
  const { plan, repo } = planned
  if (!plan.integration) {
    let url: string | null = null
    try {
      url = (
        await deps.client.integrations.githubInstallUrl({
          organisation: planned.organisation,
        })
      ).data.url
    } catch {
      // This login may not request an install link; the CLI can.
    }
    return `The CryptFlare GitHub App is not installed on ${repo.owner}. Ask the user to open ${url ?? 'the link `cf github connect` prints'} in a browser signed in to CryptFlare and pick the repository.`
  }
  if (plan.reachable === false) {
    return `The App is installed on ${repo.owner} but not given ${plan.repository}. Ask the user to add it at ${installationSettingsUrl(plan.integration)}.`
  }
  return null
}

export function githubTools(deps: GithubToolDeps): McpTool[] {
  return [
    {
      name: 'github_status',
      description:
        "Read-only. Reports whether this repository's CryptFlare environments push to its GitHub Actions secrets: the repository (from the git remote), whether the CryptFlare GitHub App is installed on the owner and reaches it, and which pushes exist. Changes nothing; call github_connect to create.",
      inputSchema: {
        type: 'object',
        properties: TARGET_PROPERTIES,
        additionalProperties: false,
      },
      run: async (raw) => {
        const planned = await planFor(deps, readArgs(raw))
        const stop = await blocker(deps, planned)
        const missing = planned.plan.targets.filter((t) => !t.exists).length
        return {
          ...describe(planned),
          next:
            stop ??
            (missing > 0
              ? `github_connect would create ${missing} push(es).`
              : 'Every push exists already.'),
        }
      },
    },
    {
      name: 'github_connect',
      description:
        "Creates pushes of this repository's CryptFlare environments to its GitHub Actions secrets through the CryptFlare GitHub App, and any missing GitHub environment when gh is signed in as an admin. Skips pushes that exist. Refuses until the App is installed and reaches the repository. Never returns secret values.",
      inputSchema: {
        type: 'object',
        properties: {
          ...TARGET_PROPERTIES,
          syncMode: {
            type: 'string',
            enum: ['auto', 'manual'],
            description: 'auto pushes on every change; manual (the default) pushes on demand.',
          },
        },
        additionalProperties: false,
      },
      run: async (raw) => {
        const syncMode = raw['syncMode']
        if (syncMode !== undefined && syncMode !== 'auto' && syncMode !== 'manual') {
          throw new Error('`syncMode` must be "auto" or "manual"')
        }
        const planned = await planFor(deps, readArgs(raw))
        const stop = await blocker(deps, planned)
        if (stop) throw new Error(stop)

        const { plan, repo } = planned
        const wanted = plan.targets.flatMap((t) =>
          !t.exists && t.githubEnvironment ? [t.githubEnvironment] : [],
        )
        const createdGithubEnvironments = planned.checked
          ? ensureGithubEnvironments(repo, wanted, true, deps.gh)
          : []
        const { created, skipped } = await createPushes(
          deps.client,
          planned.organisation,
          plan,
          repo,
          { syncMode: syncMode ?? planned.section?.syncMode ?? 'manual' },
        )
        return { ...describe(planned), created, skipped, createdGithubEnvironments }
      },
    },
  ]
}
