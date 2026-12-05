import type { Command } from 'commander'

import { BRAND } from '../_vendored/brand'

import { brandLine, command, commandList, hintLine, indent, statusLine, tone } from '@/lib/ui'

/**
 * How `cf --help` and bare `cf` look: commands in named groups, the terms a
 * person types in colour, and a short welcome instead of a wall of commands
 * when nothing was asked for.
 */

const GET_STARTED = 'Get started:'
const SECRETS = 'Secrets:'
const SYNC = 'Sync:'
const INTEGRATIONS = 'Integrations:'
const ORGANISATION = 'Organisation:'
const CLI = 'This CLI:'

/**
 * The group each top-level command is listed under. Groups appear in the
 * order their first command was added to the program.
 */
export const COMMAND_GROUPS: Readonly<Record<string, string>> = {
  auth: GET_STARTED,
  login: GET_STARTED,
  logout: GET_STARTED,
  whoami: GET_STARTED,
  init: GET_STARTED,
  doctor: GET_STARTED,
  secret: SECRETS,
  pod: SECRETS,
  run: SECRETS,
  env: SECRETS,
  import: SECRETS,
  pull: SYNC,
  push: SYNC,
  diff: SYNC,
  daemon: SYNC,
  sync: SYNC,
  device: SYNC,
  dynamic: INTEGRATIONS,
  github: INTEGRATIONS,
  mcp: INTEGRATIONS,
  org: ORGANISATION,
  workspace: ORGANISATION,
  environment: ORGANISATION,
  token: ORGANISATION,
  'service-token': ORGANISATION,
  audit: ORGANISATION,
  status: ORGANISATION,
  config: CLI,
  telemetry: CLI,
  update: CLI,
  completion: CLI,
}

/** Colours for every command's help. Commander drops them itself in a pipe or under `NO_COLOR`. */
function styleCommand(cmd: Command): void {
  cmd.configureHelp({
    styleTitle: (title) => tone.strong(title),
    styleCommandText: (text) => tone.accent(text),
    styleSubcommandText: (text) => tone.code(text),
    styleOptionText: (text) => tone.code(text),
    styleArgumentText: (text) => tone.muted(text),
  })
  cmd.commands.forEach(styleCommand)
}

/**
 * Groups the top-level commands, colours the help of the whole tree, and puts
 * the brand line above and the docs link below `cf --help`.
 */
export function applyHelpStyle(program: Command, version: string): void {
  // The group is set first so the help command is listed with the CLI's own commands.
  program.commandsGroup(CLI).helpCommand('help [command]', 'Show the help of a command')
  program.commands.forEach((cmd) => {
    const group = COMMAND_GROUPS[cmd.name()]
    if (group) cmd.helpGroup(group)
  })
  styleCommand(program)
  program.addHelpText('before', `\n${brandLine(version)}\n`)
  program.addHelpText(
    'after',
    `\n${hintLine(`${command('cf <command> --help')} for the flags of one command`)}\n${hintLine(`Docs: ${BRAND.urls.docs}/cli`)}\n`,
  )
}

/** What bare `cf` prints: who you are to the CLI and the four commands most people need. */
export function welcomeLines(options: { version: string; isSignedIn: boolean }): string[] {
  const steps = options.isSignedIn
    ? ([
        ['cf init', 'Pick a default workspace and environment'],
        ['cf secret set KEY', 'Store a secret (the value is asked for, hidden)'],
        ['cf secret list', 'List the secrets of an environment'],
        ['cf run -- npm start', 'Run a command with the secrets as env vars'],
      ] as const)
    : ([
        ['cf login', 'Sign in from the browser'],
        ['cf init', 'Pick a default workspace and environment'],
        ['cf secret set KEY', 'Store a secret (the value is asked for, hidden)'],
        ['cf run -- npm start', 'Run a command with the secrets as env vars'],
      ] as const)

  return [
    '',
    ...indent([
      brandLine(options.version),
      tone.muted('Secrets for every environment, from your terminal.'),
      '',
      options.isSignedIn ? statusLine('ok', 'Signed in') : statusLine('off', 'Not signed in'),
      '',
      tone.strong(options.isSignedIn ? 'Common commands' : 'Get started'),
      ...indent(commandList(steps)),
      '',
      hintLine(`${command('cf --help')} lists every command`),
    ]),
    '',
  ]
}
