/**
 * `cf github` - push CryptFlare environments to GitHub Actions secrets.
 *
 * `cf github connect` sets up one push per environment: it finds the
 * repository from the current directory's git remote, uses the GitHub CLI
 * (`gh`) to check you administer it and to create any GitHub environment
 * that is missing, makes sure the CryptFlare GitHub App is installed on the
 * owner, and creates the push connections. `gh` is only used for setup and
 * always as its own process; the pushes run through the GitHub App, so no
 * personal token is stored.
 *
 * Short-lived GitHub tokens for your own code are a different feature:
 * `cf dynamic github connect`.
 */

import chalk from 'chalk'
import { Command } from 'commander'
import open from 'open'

import type { CryptFlare } from '@cryptflare/sdk'
import { BRAND } from '../_vendored/brand'

import { getClient } from '@/lib/api'
import {
  collect,
  createPushes,
  ensureGithubEnvironments,
  findOwnerIntegration,
  installationSettingsUrl,
  manifestPushTargets,
  parseKeyList,
  parsePushTargets,
  planGithubPushes,
  splitRepo,
  viewRepo,
  type GitHubIntegration,
  type GitHubRepo,
} from '@/lib/github-push'
import type { ManifestGithub } from '@/lib/manifest-github'
import * as output from '@/lib/output'
import { findManifestRoot } from '@/lib/project-context'
import { loadManifest } from '@/lib/project-manifest'
import * as progress from '@/lib/progress'
import { resolveContext, resolveOrg } from '@/lib/resolve'

const INSTALL_TIMEOUT_MS = 15 * 60 * 1000
const INSTALL_POLL_INTERVAL_MS = 3000

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type ConnectOptions = {
  repo?: string
  env: string[]
  workspace?: string
  org?: string
  repositorySecrets?: boolean
  prefix?: string
  only?: string
  exclude?: string
  auto?: boolean
  push?: boolean
  createEnvironments: boolean
  browser: boolean
  json?: boolean
}

/** The `github` section of the nearest `.cryptflare.json`, if it has one. */
function githubSectionHere(): ManifestGithub | undefined {
  const root = findManifestRoot(process.cwd())
  return root ? loadManifest(root).github : undefined
}

/** The repository through `gh`, or from `--repo` alone when `gh` is not there. */
function resolveRepo(repo: string | undefined): { repo: GitHubRepo; checked: boolean } {
  try {
    return { repo: viewRepo(repo), checked: true }
  } catch (err) {
    if (!repo) throw err
    output.warn(
      `${err instanceof Error ? err.message : String(err)} Going on without gh: GitHub environments are not checked or created.`,
    )
    return { repo: { ...splitRepo(repo), admin: false }, checked: false }
  }
}

/** Waits for the App to be installed on the owner, sending the browser to install it. */
async function waitForInstallation(
  client: CryptFlare,
  organisation: string,
  owner: string,
  browser: boolean,
): Promise<GitHubIntegration> {
  const list = async () => (await client.integrations.list({ organisation })).data
  const { data } = await client.integrations.githubInstallUrl({ organisation })
  output.print()
  output.print(`  ${chalk.bold(`Install the ${BRAND.name} GitHub App on ${owner}`)}`)
  output.print(
    chalk.dim(
      `  Pick the repositories it may push to. Use a browser signed in to the ${BRAND.name} dashboard: it records the install.`,
    ),
  )
  output.print(`  ${chalk.dim('Install:')} ${chalk.cyan(data.url)}`)
  if (browser) await open(data.url).catch(() => undefined)

  progress.start(`Waiting for the App to be installed on ${owner}...`)
  try {
    const deadline = Date.now() + INSTALL_TIMEOUT_MS
    while (Date.now() < deadline) {
      await sleep(INSTALL_POLL_INTERVAL_MS)
      const installed = findOwnerIntegration(await list(), owner)
      if (installed) {
        progress.succeed(`${BRAND.name} GitHub App installed on ${owner}`)
        return installed
      }
    }
  } finally {
    progress.stop()
  }
  throw new Error(`The App was not installed on ${owner} within 15 minutes. Run this again.`)
}

async function connect(opts: ConnectOptions): Promise<void> {
  const firstEnv = opts.env[0]?.split(':')[0]
  const context = resolveContext({
    ...(opts.workspace ? { workspace: opts.workspace } : {}),
    ...(opts.org ? { org: opts.org } : {}),
    ...(firstEnv ? { env: firstEnv } : {}),
  })
  const organisation = context.org
  // With no --env, a `github` section in .cryptflare.json says what to push.
  const manifestGithub = opts.env.length === 0 ? githubSectionHere() : undefined
  const targets = manifestGithub
    ? manifestPushTargets(manifestGithub)
    : parsePushTargets(opts.env, context.env, opts.repositorySecrets === true)
  if (manifestGithub?.syncMode === 'auto' && opts.auto === undefined) opts.auto = true

  const { repo, checked } = resolveRepo(opts.repo)
  const where = `${repo.owner}/${repo.name}`
  if (checked) {
    const wanted = targets.flatMap((t) => (t.githubEnvironment ? [t.githubEnvironment] : []))
    for (const name of ensureGithubEnvironments(repo, wanted, opts.createEnvironments)) {
      output.success(`Created GitHub environment ${name} on ${where}`)
    }
  }

  const client = getClient()
  let plan = await planGithubPushes(client, {
    organisation,
    workspace: context.workspace,
    targets,
    repo,
  })
  if (!plan.integration) {
    await waitForInstallation(client, organisation, repo.owner, opts.browser)
    plan = await planGithubPushes(client, {
      organisation,
      workspace: context.workspace,
      targets,
      repo,
    })
  }
  if (plan.integration && plan.reachable === false) {
    throw new Error(
      `The CryptFlare GitHub App cannot reach ${where}. Add the repository to the installation at ${installationSettingsUrl(plan.integration)}, then run this again.`,
    )
  }

  const { created, merged, skipped } = await createPushes(client, organisation, plan, repo, {
    syncMode: opts.auto ? 'auto' : 'manual',
    keyPrefix: opts.prefix,
    keyFilter: parseKeyList(opts.only),
    excludeKeys: parseKeyList(opts.exclude),
    push: opts.push,
  })

  if (opts.json) return output.json({ repository: where, created, merged, skipped })
  for (const connection of created) {
    const destination = connection.githubEnvironment
      ? `environment ${connection.githubEnvironment}`
      : 'repository secrets'
    output.success(`${connection.env} -> ${where} ${destination} (${connection.id})`)
  }
  for (const connection of merged) {
    output.success(
      `${connection.env} -> ${where}: keys added to the existing push (${connection.id})`,
    )
  }
  for (const env of skipped) output.info(`${env} already pushes to ${where}; left as it is.`)
  if (created.length === 0) return
  output.print()
  output.print(
    opts.auto
      ? chalk.dim('  Pushes run on every change to these environments.')
      : chalk.dim(
          `  Push now with: cf github push ${created.map((c) => c.id).join(' ')}   (or pass --auto to push on every change)`,
        ),
  )
}

export const githubCommand = new Command('github').description(
  'Push environments to GitHub Actions secrets',
)

githubCommand
  .command('connect')
  .description('Push environments to a GitHub repository, set up through the GitHub CLI')
  .option('--repo <owner/name>', 'GitHub repository (default: this directory’s git remote)')
  .option(
    '-e, --env <env[:github-environment]>',
    'Environment to push, and the GitHub environment it goes to (repeatable)',
    collect,
    [],
  )
  .option('-w, --workspace <slug>', 'Workspace ID or slug')
  .option('--repository-secrets', 'Push to repository secrets instead of a GitHub environment')
  .option('--prefix <PREFIX>', 'Prefix for secret names on GitHub')
  .option('--only <keys>', 'Push only these keys, comma separated')
  .option('--exclude <keys>', 'Never push these keys, comma separated')
  .option('--auto', 'Push on every change instead of on demand')
  .option('--push', 'Push once right after connecting')
  .option('--no-create-environments', 'Refuse instead of creating a missing GitHub environment')
  .option('--no-browser', 'Print the install URL instead of opening it')
  .option('-o, --org <id>', 'CryptFlare organisation ID')
  .option('--json', 'Output as JSON')
  .addHelpText(
    'after',
    `
Examples:
  cf github connect --env staging --env production --auto
      push staging and production to the GitHub environments of the same names
  cf github connect --repo acme/api --env prod:production --only STRIPE_SECRET_KEY,DATABASE_URL
  cf github connect --env ci --repository-secrets --push
  cf github connect
      with no --env, set up what the "github" section of .cryptflare.json names

Needs the GitHub CLI signed in (gh auth login) to read the repository and
create GitHub environments. Its token stays with gh: pushes run through the
CryptFlare GitHub App on the repository owner, installed once in the browser.`,
  )
  .action(async (opts: ConnectOptions) => {
    try {
      await connect(opts)
    } catch (err) {
      progress.stop()
      output.handleError(err)
    }
  })

githubCommand
  .command('list')
  .description('List the pushes to GitHub')
  .option('-o, --org <id>', 'CryptFlare organisation ID')
  .option('--json', 'Output as JSON')
  .action(async (opts: { org?: string; json?: boolean }) => {
    try {
      const organisation = resolveOrg(opts)
      const connections = (await getClient().syncConnections.list({ organisation })).data.filter(
        (c) => c.provider === 'github',
      )
      if (opts.json) return output.json(connections)
      output.table(
        connections.map((c) => ({
          id: c.id,
          repository: `${String(c.providerConfig['owner'] ?? '')}/${String(c.providerConfig['repo'] ?? '')}`,
          'github environment': String(c.providerConfig['environment'] ?? '(repository)'),
          mode: c.syncMode,
          'last push': c.lastSyncStatus ?? 'never',
        })),
      )
    } catch (err) {
      output.handleError(err)
    }
  })

githubCommand
  .command('tidy')
  .description('Merge pushes split per secret into one per environment and repository')
  .option('--yes', 'Merge them; without it, only list what would merge')
  .option('-o, --org <id>', 'CryptFlare organisation ID')
  .option('--json', 'Output as JSON')
  .addHelpText(
    'after',
    `
Each environment and repository needs one push: it pushes every secret, or the
keys it names. Older setups made one push per secret, which spends a sync
connection each. tidy folds them into the oldest one, which then pushes and owns
every key they did. Nothing on GitHub is overwritten or deleted.`,
  )
  .action(async (opts: { yes?: boolean; org?: string; json?: boolean }) => {
    try {
      const organisation = resolveOrg(opts)
      const { data } = await getClient().syncConnections.consolidate({
        organisation,
        dryRun: opts.yes !== true,
      })
      if (opts.json) return output.json(data)
      if (data.groups.length === 0) return output.info('No duplicate pushes. Nothing to merge.')
      for (const group of data.groups) {
        const config = group.providerConfig
        const where = `${String(config['owner'] ?? '')}/${String(config['repo'] ?? '')}`
        const label = group.provider === 'github' ? where : group.provider
        const keys = group.keyFilter ? group.keyFilter.join(', ') : 'every secret'
        output.print(`  ${label}: ${group.mergedIds.length + 1} pushes -> 1 (${keys})`)
      }
      if (data.dryRun) {
        output.print()
        output.print(chalk.dim(`  Run cf github tidy --yes to merge ${data.removed} of them.`))
      } else output.success(`Merged ${data.removed} duplicate pushes.`)
    } catch (err) {
      output.handleError(err)
    }
  })

githubCommand
  .command('push <connectionIds...>')
  .description('Push now')
  .option('-o, --org <id>', 'CryptFlare organisation ID')
  .action(async (connectionIds: string[], opts: { org?: string }) => {
    try {
      const organisation = resolveOrg(opts)
      const client = getClient()
      for (const connectionId of connectionIds) {
        await client.syncConnections.trigger({ organisation, connectionId })
        output.success(`Push queued for ${connectionId}`)
      }
    } catch (err) {
      output.handleError(err)
    }
  })
