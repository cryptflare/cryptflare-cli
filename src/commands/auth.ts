import { arch, hostname, platform } from 'node:os'

import { Command } from 'commander'
import chalk from 'chalk'
import open from 'open'

import { BRAND } from '../_vendored/brand'

import { getAnonymousClient, getClient, resetClient, ApiError } from '@/lib/api'
import { getToken, setToken, clearToken, setOrg, getConfigPath } from '@/lib/config'
import { success, warn, handleError, hint, next, print, printLines } from '@/lib/output'
import {
  SYMBOL,
  box,
  brandLine,
  command,
  fields,
  hintLine,
  indent,
  planBadge,
  statusLine,
  tone,
} from '@/lib/ui'
import * as progress from '@/lib/progress'
import {
  classifyCredentialCheck,
  decideLogin,
  LOGIN_COMMAND,
  type CredentialState,
} from '@/lib/login-state'
import { EXIT_CODES } from '@/lib/exit-codes'
import { pollForApproval } from '@/lib/device-poll'
import { VERSION } from '@/version'

const BASE_URL_LABEL = process.env.CF_API_URL ?? BRAND.urls.api

type TokenResponse = {
  apiKey: string
  user: { id: string; email: string; name: string | null }
  org: string
}

export const authCommand = new Command('auth').description('Manage authentication')

/** Asks the API whether the saved key still works. */
async function checkSavedCredential(): Promise<CredentialState> {
  progress.start('Checking the saved key...')
  try {
    await getClient().auth.whoami()
    return 'valid'
  } catch (err) {
    return classifyCredentialCheck(err)
  } finally {
    progress.stop()
  }
}

/**
 * Builds the login command. A factory rather than one instance because it is
 * registered twice (`cf login` and `cf auth login`) and a commander command
 * can only have one parent.
 */
function buildLoginCommand(): Command {
  return new Command('login')
    .description('Authenticate via browser')
    .option('-f, --force', 'Sign in again even though the saved key still works, replacing it')
    .action(async (opts: { force?: boolean }) => {
      print()
      print(`  ${brandLine(VERSION)}`)

      const existing = getToken()
      const decision = await decideLogin({
        hasCredential: Boolean(existing),
        force: Boolean(opts.force),
        check: checkSavedCredential,
      })

      if (decision.action === 'refuse' && existing) {
        const masked = existing.slice(0, 12) + '...' + existing.slice(-4)
        print()
        if (decision.reason === 'valid') {
          warn(`Already signed in: ${tone.muted(masked)}`)
          hint(`${command(`${LOGIN_COMMAND} --force`)} signs in again and replaces it`)
        } else {
          warn(
            `A key is saved (${tone.muted(masked)}) but the API at ${BASE_URL_LABEL} could not be reached to check it.`,
          )
          hint('Nothing was changed. Try again when you are online')
          hint(`${command(`${LOGIN_COMMAND} --force`)} replaces the key without checking it`)
        }
        hint(`Set ${command('CF_TOKEN')} to use a different key`)
        print()
        return
      }

      if (decision.reason === 'invalid') {
        print()
        print(`  ${tone.muted('The saved key is no longer valid. Signing in again.')}`)
      }
      if (existing && process.env.CF_TOKEN) {
        print()
        warn(
          'CF_TOKEN is set in this shell and takes priority over the key this saves. Unset it to use the new one.',
        )
      }

      // Anonymous on purpose. The device flow is how a token is obtained, so it
      // must not require one - `getClient()` throws when the config is empty,
      // which made `cf auth login` impossible right after `cf auth logout`.
      const client = getAnonymousClient()
      progress.start('Requesting device code...')

      try {
        // Who is asking, shown in the browser before the person approves.
        const device = await client.cli.requestDeviceCode({
          clientName: `${BRAND.name} CLI`,
          clientVersion: VERSION,
          hostname: hostname().slice(0, 120),
          platform: `${platform()} ${arch()}`,
        })

        progress.stop()

        const minutes = Math.round(device.expiresIn / 60)
        print()
        print(`  ${tone.strong('Approve this device in your browser')}`)
        print()
        printLines(indent(box([`${tone.muted('Code')}  ${chalk.bold.yellow(device.userCode)}`])))
        print()
        printLines(
          indent(
            fields([
              ['Open', command(device.verificationUrl)],
              ['Then', `Type the code. It works once and expires in ${minutes} minutes.`],
            ]),
          ),
        )
        print()
        print(
          `  ${tone.muted(`${BRAND.name} never asks you to approve a sign-in from a link someone sent you.`)}`,
        )
        print()

        try {
          await open(device.verificationUrl)
          print(`  ${tone.ok(SYMBOL.ok)} Opened your browser`)
        } catch {
          print(`  ${hintLine('Open the link above in your browser')}`)
        }

        print()
        progress.start('Waiting for browser approval...')

        const outcome = await pollForApproval({
          poll: () =>
            client.request<TokenResponse>({
              method: 'POST',
              path: '/v1/cli/token',
              body: { deviceCode: device.deviceCode },
            }),
          codeOf: (err) => (err instanceof ApiError ? err.code : null),
          intervalSeconds: device.interval,
          expiresInSeconds: device.expiresIn,
        })

        if (outcome.kind === 'denied') {
          progress.fail('Sign-in denied in the browser. Nothing was signed in.')
          hint(
            `If you did not start it, review your sessions: ${BRAND.urls.app}/settings?tab=security`,
          )
          process.exit(EXIT_CODES.AUTH)
        }
        if (outcome.kind === 'expired') {
          progress.fail('Device code expired. Run `cf login` again.')
          process.exit(EXIT_CODES.AUTH)
        }
        if (outcome.kind === 'timeout') {
          progress.fail('Timed out waiting for approval. Run `cf login` again.')
          process.exit(EXIT_CODES.AUTH)
        }

        const result = outcome.value
        setToken(result.apiKey)
        setOrg(result.org)
        // Drop any cached client so a subsequent getClient() in this process
        // picks up the token that was just saved rather than a stale one.
        resetClient()

        progress.stop()

        const masked = result.apiKey.slice(0, 12) + '...' + result.apiKey.slice(-4)

        print()
        print(`  ${tone.ok(SYMBOL.ok)} ${tone.strong(`Signed in as ${result.user.email}`)}`)
        print()
        printLines(
          indent(
            fields([
              ['Key', masked],
              ['Organisation', result.org],
              ['Saved to', tone.muted(getConfigPath())],
            ]),
          ),
        )
        next([
          ['cf init', 'Pick a default workspace and environment'],
          ['cf whoami', 'See your account and plan'],
        ])
      } catch (err) {
        progress.stop()
        handleError(err)
      }
    })
}

authCommand.addCommand(buildLoginCommand())

authCommand
  .command('status')
  .description('Show authentication status')
  .action(async () => {
    const token = getToken()

    print()
    print(`  ${brandLine(VERSION)}`)
    print()

    if (!token) {
      print(`  ${statusLine('off', 'Not signed in')}`)
      print()
      print(`  ${hintLine(`${command(LOGIN_COMMAND)} signs you in from the browser`)}`)
      print()
      return
    }

    const masked = token.slice(0, 12) + '...' + token.slice(-4)
    const source = process.env.CF_TOKEN ? 'CF_TOKEN env' : 'config file'

    try {
      const { user, organisations } = await getClient().auth.getMe()

      print(`  ${statusLine('ok', 'Signed in')}`)
      print()
      printLines(
        indent(
          fields([
            ['User', user.email],
            ['Key', masked],
            ['Source', source],
            ['API', BRAND.urls.api],
          ]),
        ),
      )

      if (organisations.length > 0) {
        print()
        print(`  ${tone.strong('Organisations')}`)
        organisations.forEach((org) => {
          print(`    ${org.name}  ${planBadge(org.plan)}  ${tone.muted(org.role)}`)
        })
      }
      print()
    } catch {
      print(`  ${statusLine('warn', 'Key saved, but it could not be checked')}`)
      print()
      printLines(
        indent(
          fields([
            ['Key', masked],
            ['Source', source],
            ['API', BRAND.urls.api],
          ]),
        ),
      )
      print()
      print(`  ${hintLine('The API may be unreachable, or the key may have expired')}`)
      print()
    }
  })

function buildLogoutCommand(): Command {
  return new Command('logout').description('Remove saved API key').action(() => {
    const token = getToken()
    if (!token) {
      print(tone.muted('Not signed in, so there was no key to remove.'))
      return
    }
    clearToken()
    resetClient()
    success('Signed out. The saved key was removed.')
  })
}

authCommand.addCommand(buildLogoutCommand())

/** `cf login`: the same command as `cf auth login`, at the top level. */
export const loginCommand = buildLoginCommand()

/** `cf logout`: the same command as `cf auth logout`, at the top level. */
export const logoutCommand = buildLogoutCommand()
