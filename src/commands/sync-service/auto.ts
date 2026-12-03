/** `cf sync auto` - automatic setup of repositories under the named roots. */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Command } from 'commander'
import chalk from 'chalk'
import * as output from '@/lib/output'
import { confirmDestructive } from '@/lib/confirm'
import { MAX_AUTO_ENV_FILES, pendingRepositories, type PendingRepository } from '@/lib/auto-onboard'
import { loadRegistry, saveRegistry } from '@/lib/sync-registry'
import { MANIFEST_FILENAME } from '@/lib/project-manifest'
import { ONBOARD_RETRY_MS } from '@/commands/sync-service/options'

const PENDING_LABEL: Record<PendingRepository['action'], string> = {
  create: '(new: env files will be uploaded)',
  adopt: '(has a manifest: files will be pulled)',
  'too-many': `(more than ${MAX_AUTO_ENV_FILES} env files: skipped, set it up with cf sync init)`,
}

/** Most repositories the preview lists by name before it counts the rest. */
const PREVIEW_LIMIT = 20

/** Repositories that failed to set up, and when each may be tried again. */
const onboardRetryAt = new Map<string, number>()
/** The last reason logged per repository, so an hourly retry that fails the same way stays quiet. */
const onboardReasonLogged = new Map<string, string>()

/**
 * Sets up every repository under the auto roots that is not registered yet.
 *
 * Each one is set up by running this CLI's own `sync init`, in a child
 * process: the exact path a person would take by hand, with its own exit
 * code, so one repository that cannot be set up (a plan limit, a bad file)
 * cannot take the others or the sync loop down with it.
 *
 * @returns how many repositories were set up.
 */
function isRegisteredPath(path: string): boolean {
  try {
    return loadRegistry().projects.some((project) => resolve(project.path) === resolve(path))
  } catch {
    return false
  }
}

type ChildResult = { status: number | null; stdout: string; stderr: string }

/**
 * Runs one child to completion without blocking the event loop. With
 * `spawnSync` a first pass over dozens of repositories held the loop for
 * minutes, so the SIGTERM handler never ran and systemd had to SIGKILL the
 * service, possibly in the middle of writing an env file.
 */
function runChild(args: string[]): Promise<ChildResult> {
  return new Promise((resolveChild) => {
    const child = spawn(process.execPath, [process.argv[1] ?? 'cf', ...args], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf-8').on('data', (chunk: string) => (stdout += chunk))
    child.stderr.setEncoding('utf-8').on('data', (chunk: string) => (stderr += chunk))
    child.on('error', (err) => resolveChild({ status: null, stdout, stderr: err.message }))
    child.on('close', (status) => resolveChild({ status, stdout, stderr }))
  })
}

/**
 * @param shouldStop checked before each repository, so a stop request waits
 *   for at most the one setup already running.
 */
export async function onboardPending(shouldStop: () => boolean = () => false): Promise<number> {
  const pending = pendingRepositories(loadRegistry()).filter(
    (repo) => (onboardRetryAt.get(repo.path) ?? 0) <= Date.now(),
  )
  let done = 0

  for (const repo of pending) {
    if (shouldStop()) break
    if (repo.action === 'too-many') {
      const reason = `${repo.files ?? 0} env files, more than ${MAX_AUTO_ENV_FILES} set up without a person. Run cf sync init there to see and choose them.`
      if (onboardReasonLogged.get(repo.path) !== reason) {
        onboardReasonLogged.set(repo.path, reason)
        output.printError(chalk.yellow(`[auto] not setting up ${repo.path}: ${reason}`))
      }
      continue
    }
    const args = [
      'sync',
      'init',
      repo.path,
      '--yes',
      ...(repo.action === 'create' ? ['--create'] : []),
    ]
    const result = await runChild(args)

    // The last line the child printed is its summary or its error. Its
    // output never holds a secret value, but only that one line is repeated.
    const lastLine = (text: string | null | undefined) =>
      (text ?? '')
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
        .pop()
    // Errors and the plan-limit summary go to stderr, so that is read first.
    const reason = (
      lastLine(result.stderr) ??
      lastLine(result.stdout) ??
      `exit ${result.status}`
    ).slice(0, 400)

    if (result.status === 0) {
      done += 1
      onboardRetryAt.delete(repo.path)
      onboardReasonLogged.delete(repo.path)
      output.printError(
        chalk.green(
          `[auto] set up ${repo.path}${repo.action === 'create' ? ' (new: manifest written, files uploaded)' : ' (files pulled)'}`,
        ),
      )
    } else if (isRegisteredPath(repo.path)) {
      // Part of it was set up: a plan limit or one bad file kept some files
      // out. It is registered, so it is not looked at here again, and the
      // files left out are picked up by the sync pass when they can be.
      done += 1
      onboardRetryAt.delete(repo.path)
      output.printError(chalk.yellow(`[auto] set up ${repo.path}, but not all of it. ${reason}`))
    } else {
      onboardRetryAt.set(repo.path, Date.now() + ONBOARD_RETRY_MS)
      // Said once per repository, not once an hour for as long as a plan
      // limit stands.
      if (onboardReasonLogged.get(repo.path) !== reason) {
        onboardReasonLogged.set(repo.path, reason)
        output.printError(
          chalk.yellow(`[auto] could not set up ${repo.path}: ${reason} - trying again every hour`),
        )
      }
    }
  }
  return done
}

export const autoCommand = new Command('auto')
  .description(
    'Set up every repository under a directory automatically, now and as new ones appear',
  )
  .argument('[directory]', 'Directory that holds your repositories, e.g. ~/code')
  .option(
    '--remove',
    'Stop setting up repositories under this directory (already set up projects are kept)',
  )
  .option('-y, --yes', 'Upload without asking, after the preview (needed without a terminal)')
  .addHelpText(
    'after',
    `
Run once per machine:

  cf sync auto ~/code
  cf sync install-service --enable

After that there is nothing to run per project. Any git repository under
~/code that has a .env, .dev.vars or .envrc gets a ${MANIFEST_FILENAME}, its own
workspace, and its files uploaded and kept in sync. A fresh clone that already
has a ${MANIFEST_FILENAME} gets its env files pulled.

Before anything is uploaded it lists the repositories it would set up and
asks. Without a terminal it shows the list and stops unless you pass --yes.
Once you confirm, repositories that appear under the directory later are
set up without asking again. Name only directories whose repositories are
yours.`,
  )
  .action(async (directory: string | undefined, opts: { remove?: boolean; yes?: boolean }) => {
    try {
      const registry = loadRegistry()
      const roots = new Set(registry.roots ?? [])

      if (!directory) {
        if (roots.size === 0) {
          output.info(
            `No automatic directories. Add one with ${chalk.cyan('cf sync auto <directory>')}.`,
          )
          return
        }
        for (const root of roots) output.print(`  ${root}`)
        const waiting = pendingRepositories(registry)
        output.print()
        output.print(
          chalk.dim(
            `  ${waiting.length} repository(ies) waiting to be set up on the next sync pass.`,
          ),
        )
        return
      }

      const root = resolve(directory)
      if (opts.remove) {
        if (!roots.delete(root)) throw new Error(`${root} is not an automatic directory.`)
        saveRegistry({ ...registry, roots: [...roots] })
        output.success(
          `Stopped setting up repositories under ${chalk.bold(root)}. Projects already set up are unchanged.`,
        )
        return
      }

      if (!existsSync(root)) throw new Error(`Directory not found: ${root}`)
      roots.add(root)
      const next = { ...registry, roots: [...roots] }

      // Preview first: nothing is saved, so nothing is uploaded, until the
      // person has seen which repositories would send their env files.
      const waiting = pendingRepositories(next)
      if (waiting.length === 0) {
        output.print(chalk.dim('  Nothing to set up right now.'))
      } else {
        output.print(`  ${waiting.length} to set up under ${chalk.bold(root)}:`)
        for (const repo of waiting.slice(0, PREVIEW_LIMIT)) {
          output.print(`    ${repo.path} ${chalk.dim(PENDING_LABEL[repo.action])}`)
        }
        if (waiting.length > PREVIEW_LIMIT) {
          output.print(chalk.dim(`    ...and ${waiting.length - PREVIEW_LIMIT} more`))
        }
      }
      output.print()
      const uploads = waiting.filter((repo) => repo.action === 'create').length
      if (uploads > 0) {
        await confirmDestructive({
          message: `Upload the env files of ${uploads} repositor${uploads === 1 ? 'y' : 'ies'} to CryptFlare, each into a new workspace, and keep them in sync?`,
          assumeYes: opts.yes,
        })
      }

      saveRegistry(next)
      output.success(`Repositories under ${chalk.bold(root)} are now set up automatically.`)
      output.print()
      output.print(`  Do it now:        ${chalk.cyan('cf sync run')}`)
      output.print(`  Keep it running:  ${chalk.cyan('cf sync install-service --enable')}`)
      output.print()
    } catch (err) {
      output.handleError(err)
    }
  })
