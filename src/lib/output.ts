import { format } from 'node:util'

import {
  APIError,
  AuthenticationError,
  ConfigurationError,
  ConnectionError,
  CryptFlareError,
  TimeoutError,
} from '@cryptflare/sdk'

import { EXIT_CODES } from '@/lib/exit-codes'
import {
  SYMBOL,
  command,
  commandList,
  hintLine,
  indent,
  padVisible,
  rule,
  terminalWidth,
  tone,
  truncateVisible,
  visibleWidth,
  type Field,
} from '@/lib/ui'

/**
 * Status marks shown before a result line. They are the CLI's own UI (the
 * same marks `cf doctor`, `cf sync` and `cf update` have always printed), kept
 * here so every command draws them the same way.
 */
export const MARK = { ok: SYMBOL.ok, fail: SYMBOL.fail } as const

const LOGIN_HINT = `Run ${command('cf auth login')} to sign in.`

/** Writes one line of command output to stdout (data a user may pipe). Formats like `console.log`. */
export function print(...parts: unknown[]): void {
  process.stdout.write(`${format(...parts)}\n`)
}

/** Writes one line to stderr (diagnostics, prompts, progress), never mixed into piped stdout. */
export function printError(...parts: unknown[]): void {
  process.stderr.write(`${format(...parts)}\n`)
}

/** Writes several lines to stdout. */
export function printLines(lines: readonly string[]): void {
  lines.forEach((line) => print(line))
}

export function json(data: unknown) {
  print(JSON.stringify(data, null, 2))
}

const COLUMN_GAP = '  '
const MIN_COLUMN_WIDTH = 8

/**
 * Column widths that fit the terminal: the widest column gives up a character
 * at a time until the row fits, so a long id is cut before a short name is.
 * In a pipe nothing is cut, since a script wants every value whole.
 */
function fitColumns(widths: number[]): number[] {
  if (!process.stdout.isTTY) return widths
  const fitted = [...widths]
  const room = terminalWidth() - COLUMN_GAP.length * (fitted.length - 1)
  let total = fitted.reduce((sum, width) => sum + width, 0)
  while (total > room) {
    const widest = Math.max(...fitted)
    if (widest <= MIN_COLUMN_WIDTH) break
    fitted[fitted.indexOf(widest)] = widest - 1
    total -= 1
  }
  return fitted
}

export function table(rows: Record<string, string>[], opts?: { quiet?: boolean }) {
  if (opts?.quiet) {
    rows.forEach((row) => print(Object.values(row).join('\t')))
    return
  }

  if (rows.length === 0) {
    print(tone.muted('No results'))
    return
  }

  const keys = Object.keys(rows[0] ?? {})
  const widths = fitColumns(
    keys.map((key) => Math.max(key.length, ...rows.map((row) => visibleWidth(row[key] ?? '')))),
  )
  const cell = (text: string, index: number) => {
    const width = widths[index] ?? 0
    return padVisible(truncateVisible(text, width), width)
  }
  const line = (cells: string[]) => cells.join(COLUMN_GAP).trimEnd()

  print(line(keys.map((key, index) => tone.strong(cell(key.toUpperCase(), index)))))
  print(line(widths.map((width) => rule(width))))
  rows.forEach((row) => print(line(keys.map((key, index) => cell(row[key] ?? '', index)))))
}

export function success(message: string) {
  print(`${tone.ok(SYMBOL.ok)} ${message}`)
}

/**
 * Warnings and notes go to stderr so they never end up inside piped data
 * (`cf env > .env`, `cf secret list --json | jq`).
 */
export function warn(message: string) {
  printError(`${tone.warn(SYMBOL.warn)} ${message}`)
}

/** Status notes for the person at the terminal. Written to stderr, see {@link warn}. */
export function info(message: string) {
  printError(`${tone.accent(SYMBOL.info)} ${message}`)
}

/** A line under a result that says how to fix it or what it means. Written to stderr. */
export function hint(message: string) {
  printError(`  ${hintLine(message)}`)
}

/**
 * What to run after a command worked: `Next` and the commands, on stderr.
 *
 * Shown only to a person at a terminal. In a script or CI log it would be
 * noise after every create, and stdout stays the command's own result.
 */
export function next(steps: readonly Field[]) {
  if (!process.stderr.isTTY || steps.length === 0) return
  printError()
  printError(`  ${tone.muted('Next')}`)
  indent(commandList(steps), 4).forEach((line) => printError(line))
  printError()
}

/** The line every failure starts with: the mark, the message, then the error code. */
function failureLine(message: string, code?: string): string {
  const line = `${tone.danger(SYMBOL.fail)} ${message}`
  return code ? `${line} ${tone.muted(`[${code}]`)}` : line
}

/**
 * Prints a usage problem (missing or invalid flag) to stderr and exits with
 * `EXIT_CODES.USAGE`.
 */
export function usageError(message: string, usageHint?: string): never {
  printError(failureLine(message))
  if (usageHint) hint(usageHint)
  process.exit(EXIT_CODES.USAGE)
}

/**
 * Pretty-prints an error to stderr and exits the process. Branches on the
 * SDK's error class hierarchy:
 *   `APIError`             - server returned a non-2xx response (4xx/5xx).
 *     `AuthenticationError`  - 401, hint user to log in.
 *   `ConfigurationError`   - thrown before any request leaves the CLI
 *                            (no token loaded, etc.). Hint user to log in.
 *   `CryptFlareError`      - any other SDK error (connection, timeout).
 *   `Error`                - non-SDK runtime error.
 *
 * `instanceof` checks are ordered most-specific first so subclass branches
 * fire before their parents. Exit codes come from `EXIT_CODES`: 3 for auth,
 * 4 for network and timeouts, 1 for everything else.
 */
export function handleError(err: unknown): never {
  if (err instanceof APIError) {
    printError(failureLine(err.message, err.code ?? 'UNKNOWN'))
    if (err instanceof AuthenticationError) hint(LOGIN_HINT)
    if (err.requestId) printError(tone.muted(`  Request ID: ${err.requestId}`))
    process.exit(err instanceof AuthenticationError ? EXIT_CODES.AUTH : EXIT_CODES.ERROR)
  }

  if (err instanceof ConfigurationError) {
    printError(failureLine(err.message))
    // Most of these already name the command; say it once.
    if (!err.message.includes('cf auth login')) hint(LOGIN_HINT)
    process.exit(EXIT_CODES.AUTH)
  }

  if (err instanceof CryptFlareError) {
    // Connection / timeout errors share the SDK base but lack a stable code
    // we want to branch on.
    printError(failureLine(err.message, err.code ?? 'ERROR'))
    const network = err instanceof ConnectionError || err instanceof TimeoutError
    if (network) hint(`Check your connection, then run ${command('cf doctor')}.`)
    process.exit(network ? EXIT_CODES.NETWORK : EXIT_CODES.ERROR)
  }

  if (err instanceof Error) {
    printError(failureLine(err.message))
    process.exit(EXIT_CODES.ERROR)
  }

  printError(failureLine('Unknown error'))
  process.exit(EXIT_CODES.ERROR)
}
