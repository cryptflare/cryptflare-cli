/**
 * Planning and creating pushes to GitHub, shared by `cf github connect`, the
 * local MCP server's `github_connect` tool, and the `github` section of
 * `.cryptflare.json` that `cf sync init` applies.
 *
 * A plan is read-only: it resolves names to ids, finds the GitHub App
 * installation, checks the repository is reachable, and marks which pushes
 * exist already. Only `createPushes` writes.
 */

import type { CryptFlare } from '@cryptflare/sdk'

import { findOwnerIntegration, type GitHubIntegration } from '@/lib/github-push/install'
import { alreadyConnected, type PushTarget } from '@/lib/github-push/targets'

export type RepoRef = { owner: string; name: string }

export type ResolvedTarget = PushTarget & {
  environmentId: string
  environmentSlug: string
  /** A push for this environment, repository and GitHub environment exists already. */
  exists: boolean
}

export type GithubPushPlan = {
  repository: string
  workspace: { id: string; slug: string }
  targets: ResolvedTarget[]
  /** The installation on the repository owner, or null when the App is not installed there. */
  integration: GitHubIntegration | null
  /** False when the installation exists but was not given this repository. Null without one. */
  reachable: boolean | null
}

export type PushOptions = {
  syncMode: 'auto' | 'manual'
  keyPrefix?: string | undefined
  keyFilter?: string[] | undefined
  excludeKeys?: string[] | undefined
  /** Queue a push right after each connection is created. */
  push?: boolean | undefined
}

/** Whether the installation reaches the repository. One limited to chosen repositories may not. */
export async function repoReachable(
  client: CryptFlare,
  organisation: string,
  integration: GitHubIntegration,
  repo: RepoRef,
): Promise<boolean> {
  if (integration.repositorySelection !== 'selected') return true
  const { data } = await client.integrations.listRepositories({
    organisation,
    integrationId: integration.id,
    q: repo.name,
  })
  const full = `${repo.owner}/${repo.name}`.toLowerCase()
  return data.repos.some((r) => r.full_name.toLowerCase() === full)
}

/** Resolves names, finds the installation and the pushes that exist. Writes nothing. */
export async function planGithubPushes(
  client: CryptFlare,
  input: { organisation: string; workspace: string; targets: PushTarget[]; repo: RepoRef },
): Promise<GithubPushPlan> {
  const { organisation, repo } = input
  const workspaces = await client.workspaces.list({ organisation })
  const workspace = workspaces.find((w) => w.slug === input.workspace || w.id === input.workspace)
  if (!workspace) throw new Error(`No workspace ${input.workspace} in this organisation.`)

  const environments = await client.environments.list({ organisation, workspace: workspace.id })
  const existing = (await client.syncConnections.list({ organisation })).data
  const targets = input.targets.map((target): ResolvedTarget => {
    const environment = environments.find((e) => e.slug === target.env || e.id === target.env)
    if (!environment) throw new Error(`No environment ${target.env} in ${workspace.slug}.`)
    return {
      ...target,
      environmentId: environment.id,
      environmentSlug: environment.slug,
      exists: alreadyConnected(existing, environment.id, repo, target.githubEnvironment),
    }
  })

  const integrations = (await client.integrations.list({ organisation })).data
  const integration = findOwnerIntegration(integrations, repo.owner) ?? null
  const reachable = integration
    ? await repoReachable(client, organisation, integration, repo)
    : null

  return {
    repository: `${repo.owner}/${repo.name}`,
    workspace: { id: workspace.id, slug: workspace.slug },
    targets,
    integration,
    reachable,
  }
}

export type CreatedPush = { id: string; env: string; githubEnvironment: string | null }

/**
 * Creates the pushes the plan does not have yet. A push that exists is left
 * alone, unless keys were named: then they are added to it (the API merges a
 * create for the same environment and repository into the existing push), so
 * one repository is always one connection, never one per secret.
 */
export async function createPushes(
  client: CryptFlare,
  organisation: string,
  plan: GithubPushPlan,
  repo: RepoRef,
  options: PushOptions,
): Promise<{ created: CreatedPush[]; merged: CreatedPush[]; skipped: string[] }> {
  const created: CreatedPush[] = []
  const merged: CreatedPush[] = []
  const skipped: string[] = []
  const addsKeys = (options.keyFilter?.length ?? 0) > 0
  for (const target of plan.targets) {
    if (target.exists && !addsKeys) {
      skipped.push(target.environmentSlug)
      continue
    }
    const { data: connection } = await client.syncConnections.create({
      organisation,
      workspaceId: plan.workspace.id,
      environmentId: target.environmentId,
      provider: 'github',
      authMethod: 'github_app',
      // The API mints a GitHub App installation token in its place.
      credentials: 'github_app',
      providerConfig: {
        owner: repo.owner,
        repo: repo.name,
        secretType: 'actions',
        ...(target.githubEnvironment ? { environment: target.githubEnvironment } : {}),
      },
      syncMode: options.syncMode,
      ...(options.keyPrefix ? { keyPrefix: options.keyPrefix } : {}),
      ...(options.keyFilter ? { keyFilter: options.keyFilter } : {}),
      ...(options.excludeKeys ? { excludeKeys: options.excludeKeys } : {}),
    })
    const push = {
      id: connection.id,
      env: target.environmentSlug,
      githubEnvironment: target.githubEnvironment,
    }
    // A merged push already queued its sync when the keys were added.
    if (connection.merged) merged.push(push)
    else created.push(push)
  }
  if (options.push) {
    for (const connection of created) {
      await client.syncConnections.trigger({ organisation, connectionId: connection.id })
    }
  }
  return { created, merged, skipped }
}
