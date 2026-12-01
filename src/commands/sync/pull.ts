/** `cf pull` - write an environment's secrets into a local env file. */

import { Command } from 'commander'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import chalk from 'chalk'
import type { CryptFlare } from '@cryptflare/sdk'
import { getClient } from '@/lib/api'
import { fetchSealedSecrets, isRevealForbidden } from '@/lib/local-env/sealed-secrets'
import { resolveContext, type ResolvedContext } from '@/lib/resolve'
import * as output from '@/lib/output'
import * as progress from '@/lib/progress'
import { applyEnvChanges, parseEnvContent } from '@/lib/env-file'
import { revealSecrets } from '@/lib/reveal'
import { formatEnvFile, warnAboutNewlineValues } from '@/commands/sync/env-format'

type PulledValues = { values: Map<string, string>; encrypted: boolean }

/**
 * Plaintext through the batch reveal, or cf:v1 ciphertext through
 * `reveal-local` (key version 1) when asked for or when the role lacks
 * `secrets:read`.
 */
async function pullValues(
  client: CryptFlare,
  ctx: ResolvedContext,
  wantEncrypted: boolean,
): Promise<PulledValues> {
  if (!wantEncrypted) {
    try {
      // One request for the whole environment. This was a list plus one
      // reveal per key, so a 23-secret file cost 24 round trips.
      // No sealed fallback here: a role without secrets:read must get
      // ciphertext on disk, which the branch below writes.
      const values = await revealSecrets(
        client,
        { organisation: ctx.org, workspace: ctx.workspace, environment: ctx.env },
        undefined,
        { sealedFallback: false },
      )
      return { values, encrypted: false }
    } catch (err) {
      if (!isRevealForbidden(err)) throw err
      progress.info('No secrets:read on this environment: pulling cf:v1 ciphertext instead.')
    }
  }
  const sealed = await fetchSealedSecrets(
    client,
    { org: ctx.org, workspace: ctx.workspace, environment: ctx.env },
    1,
  )
  return { values: sealed.values, encrypted: true }
}

function printRunHint(file: string): void {
  output.print(
    chalk.dim(`  Values are cf:v1 ciphertext. Start the app with: cf run --file ${file} -- <cmd>`),
  )
}

export const pullCommand = new Command('pull')
  .description('Pull remote secrets to a local .env file')
  .option('-o, --org <id>', 'Organisation ID')
  .option('-w, --workspace <slug>', 'Workspace slug')
  .option('-e, --env <slug>', 'Environment slug')
  .option('-f, --file <path>', 'Output file path', '.env')
  .option('--overwrite', 'Replace the file wholesale instead of merging into it')
  .option('--json', 'Output as JSON instead of .env format')
  .option(
    '--encrypted',
    'Write cf:v1 ciphertext instead of plaintext (automatic without secrets:read)',
  )
  .addHelpText(
    'after',
    `
By default an existing file is MERGED into: pulled keys are updated in place,
new ones appended, and comments, ordering and any line the CLI does not manage
are preserved. Pass --overwrite to regenerate the file from scratch instead.

The file is written with mode 0600, since it holds plaintext secrets.

With --encrypted, or when your role has secrets:use but not secrets:read, each
value is written as cf:v1 ciphertext under the environment's local-file key.
Start the app with cf run, which decrypts in memory:

  cf pull -w my-app -e dev -f .env.local --encrypted
  cf run -w my-app -e dev --file .env.local -- pnpm dev`,
  )
  .action(async (opts) => {
    try {
      const ctx = resolveContext(opts)
      const client = getClient()
      progress.start('Fetching secrets...')

      const { values: revealed, encrypted } = await pullValues(client, ctx, Boolean(opts.encrypted))
      const count = revealed.size

      if (count === 0) {
        progress.info('No secrets found in this environment.')
        return
      }

      progress.stop()

      if (opts.json) {
        output.json(Object.fromEntries(revealed))
        return
      }

      // 0600 because this file holds plaintext secrets. It previously used the
      // default, which on a typical umask is 0644 - readable by every other
      // user on the machine, including on a shared CI runner.
      const MODE = 0o600

      warnAboutNewlineValues(revealed)
      const kind = encrypted ? 'encrypted secrets' : 'secrets'

      if (!existsSync(opts.file) || opts.overwrite) {
        writeFileSync(opts.file, formatEnvFile(revealed), { encoding: 'utf-8', mode: MODE })
        output.success(
          `Pulled ${chalk.bold(String(revealed.size))} ${kind} to ${chalk.bold(opts.file)}`,
        )
        if (encrypted) printRunHint(opts.file)
        return
      }

      // Merge rather than refuse. Refusing meant the only way forward was
      // --overwrite, which discarded comments, ordering and any key the CLI
      // does not manage - so the safe-looking option was the destructive one.
      const original = readFileSync(opts.file, 'utf-8')
      const parsed = parseEnvContent(original)
      const updates = new Map<string, string>()
      const additions = new Map<string, string>()
      for (const [key, value] of revealed) {
        if (parsed.entries.has(key)) updates.set(key, value)
        else additions.set(key, value)
      }

      const { content, skippedMultiline } = applyEnvChanges(original, updates, additions)
      if (content !== original) {
        writeFileSync(opts.file, content, { encoding: 'utf-8', mode: MODE })
      }

      const changed = [...updates.keys()].filter(
        (k) => parsed.entries.get(k)?.value !== revealed.get(k),
      )
      output.success(
        `Merged into ${chalk.bold(opts.file)}: ` +
          `${chalk.green(`+${additions.size}`)} new, ${chalk.blue(`~${changed.length}`)} updated, ` +
          `${chalk.dim(`${updates.size - changed.length} unchanged`)}`,
      )
      if (skippedMultiline.length > 0) {
        output.warn(`Left multi-line values untouched: ${skippedMultiline.join(', ')}`)
      }
      if (encrypted) printRunHint(opts.file)
    } catch (err) {
      output.handleError(err)
    }
  })
