import { stripVTControlCharacters } from 'node:util'

import chalk from 'chalk'

import { BRAND } from '../_vendored/brand'

/**
 * The CLI's look, in one place: its colours, its marks and the few shapes
 * every command draws (a header, a block of fields, a box, a usage bar).
 *
 * Everything here returns text and prints nothing, so a command decides
 * where a line goes (stdout for data, stderr for notes) and a test can read
 * the result. Colour comes from chalk, which already honours `NO_COLOR` and
 * a pipe, so nothing here checks for a terminal.
 */

/** CryptFlare blue, lifted so it reads on a dark terminal as well as a light one. */
const ACCENT_HEX = '#5b8def'

export const tone = {
  accent: (text: string) => chalk.hex(ACCENT_HEX)(text),
  ok: (text: string) => chalk.green(text),
  warn: (text: string) => chalk.yellow(text),
  danger: (text: string) => chalk.red(text),
  muted: (text: string) => chalk.dim(text),
  strong: (text: string) => chalk.bold(text),
  /** A command, flag or file name the reader could type. */
  code: (text: string) => chalk.cyan(text),
} as const

export type Tone = keyof typeof tone

/**
 * Whether the terminal draws box lines and marks. The Linux console and an
 * old Windows console do not; everything else in use does.
 */
export function supportsUnicode(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): boolean {
  if (platform !== 'win32') return env.TERM !== 'linux'
  return (
    Boolean(env.WT_SESSION ?? env.TERM_PROGRAM ?? env.ConEmuTask) || env.TERM === 'xterm-256color'
  )
}

type Symbols = {
  ok: string
  fail: string
  warn: string
  info: string
  on: string
  off: string
  arrow: string
  mark: string
  rule: string
  ellipsis: string
  barFull: string
  barEmpty: string
  box: { topLeft: string; topRight: string; bottomLeft: string; bottomRight: string; side: string }
}

const UNICODE_SYMBOL: Symbols = {
  ok: '✓',
  fail: '✗',
  warn: '!',
  info: '•',
  on: '●',
  off: '○',
  arrow: '→',
  mark: '◆',
  rule: '─',
  ellipsis: '…',
  barFull: '█',
  barEmpty: '░',
  box: {
    topLeft: '╭',
    topRight: '╮',
    bottomLeft: '╰',
    bottomRight: '╯',
    side: '│',
  },
}

const ASCII_SYMBOL: Symbols = {
  ok: 'v',
  fail: 'x',
  warn: '!',
  info: '*',
  on: '*',
  off: 'o',
  arrow: '->',
  mark: '*',
  rule: '-',
  ellipsis: '...',
  barFull: '#',
  barEmpty: '.',
  box: { topLeft: '+', topRight: '+', bottomLeft: '+', bottomRight: '+', side: '|' },
}

/** The marks the CLI draws, plain ASCII where the terminal has no others. */
export const SYMBOL = supportsUnicode() ? UNICODE_SYMBOL : ASCII_SYMBOL

const FALLBACK_COLUMNS = 80

/** Columns of the terminal on stdout, or 80 in a pipe. */
export function terminalWidth(): number {
  return process.stdout.columns ?? FALLBACK_COLUMNS
}

/** Width of a string as shown, without its colour codes. */
export function visibleWidth(text: string): number {
  return stripVTControlCharacters(text).length
}

/** Pads to a shown width, so coloured cells still line up. */
export function padVisible(text: string, width: number): string {
  return text + ' '.repeat(Math.max(0, width - visibleWidth(text)))
}

/** Cuts to a shown width with an ellipsis. A cut cell loses its colour. */
export function truncateVisible(text: string, width: number): string {
  if (visibleWidth(text) <= width) return text
  const plain = stripVTControlCharacters(text)
  const keep = Math.max(0, width - SYMBOL.ellipsis.length)
  return plain.slice(0, keep) + SYMBOL.ellipsis
}

/** Breaks plain text into lines of at most `width`, at spaces. A longer word keeps its own line. */
export function wrapText(text: string, width: number): string[] {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(' ')) {
    if (line && line.length + 1 + word.length > width) {
      lines.push(line)
      line = word
    } else {
      line = line ? `${line} ${word}` : word
    }
  }
  if (line) lines.push(line)
  return lines
}

/** A horizontal line. */
export function rule(width: number): string {
  return tone.muted(SYMBOL.rule.repeat(Math.max(0, width)))
}

/** `◆ CryptFlare CLI  v1.2.3`: the line that opens a screen of the CLI's own. */
export function brandLine(version?: string): string {
  const name = `${tone.accent(SYMBOL.mark)} ${tone.strong(`${BRAND.name} CLI`)}`
  return version ? `${name}  ${tone.muted(`v${version}`)}` : name
}

/** A status dot with its words: `● Signed in`. */
export function statusLine(state: 'ok' | 'warn' | 'off', text: string): string {
  if (state === 'off') return `${tone.muted(SYMBOL.off)} ${tone.muted(text)}`
  const dot = state === 'ok' ? tone.ok(SYMBOL.on) : tone.warn(SYMBOL.on)
  return `${dot} ${tone.strong(text)}`
}

/** A command the reader can type, coloured. */
export function command(text: string): string {
  return tone.code(text)
}

/** `→ text`: where to go next, or how to fix what just failed. */
export function hintLine(text: string): string {
  return `${tone.muted(SYMBOL.arrow)} ${text}`
}

/** A small filled label: ` PRO `. */
export function badge(text: string, kind: 'accent' | 'neutral' | 'strong' = 'neutral'): string {
  const label = ` ${text.toUpperCase()} `
  if (kind === 'accent') return chalk.bgBlue.white(label)
  if (kind === 'strong') return chalk.bgMagenta.white(label)
  return chalk.bgGray.white(label)
}

/** The badge of a billing plan. */
export function planBadge(plan: string): string {
  if (plan === 'team') return badge(plan, 'strong')
  if (plan === 'pro') return badge(plan, 'accent')
  return badge(plan)
}

export type Field = readonly [label: string, value: string]

/** Label and value rows with the values lined up: `Email   ada@example.com`. */
export function fields(rows: readonly Field[]): string[] {
  const width = Math.max(0, ...rows.map(([label]) => label.length))
  return rows.map(([label, value]) => `${tone.muted(label.padEnd(width))}  ${value}`)
}

/** Command and description rows with the descriptions lined up. */
export function commandList(rows: readonly Field[]): string[] {
  const width = Math.max(0, ...rows.map(([text]) => text.length))
  return rows.map(([text, about]) => `${command(text.padEnd(width))}  ${tone.muted(about)}`)
}

const BOX_PADDING = 2

/** Lines inside a rounded box, as wide as its longest line. */
export function box(lines: readonly string[]): string[] {
  const inner = Math.max(0, ...lines.map(visibleWidth)) + BOX_PADDING * 2
  const side = tone.muted(SYMBOL.box.side)
  const gap = ' '.repeat(BOX_PADDING)
  const edge = (left: string, right: string) => tone.muted(left + SYMBOL.rule.repeat(inner) + right)
  return [
    edge(SYMBOL.box.topLeft, SYMBOL.box.topRight),
    ...lines.map(
      (line) => `${side}${gap}${padVisible(line, inner - BOX_PADDING * 2)}${gap}${side}`,
    ),
    edge(SYMBOL.box.bottomLeft, SYMBOL.box.bottomRight),
  ]
}

const BAR_WIDTH = 20
const BAR_WARN_AT = 0.5
const BAR_DANGER_AT = 0.8
const UNLIMITED = -1

function barTone(share: number): (text: string) => string {
  if (share >= BAR_DANGER_AT) return tone.danger
  if (share >= BAR_WARN_AT) return tone.warn
  return tone.ok
}

/** How much of a limit is used: a bar that turns yellow, then red, as it fills. */
export function usageBar(current: number, limit: number, width = BAR_WIDTH): string {
  if (limit === UNLIMITED) return `${current} ${tone.muted('of unlimited')}`
  const share = limit > 0 ? Math.min(current / limit, 1) : 0
  const filled = Math.round(share * width)
  const paint = barTone(share)
  const bar =
    paint(SYMBOL.barFull.repeat(filled)) + tone.muted(SYMBOL.barEmpty.repeat(width - filled))
  return `${bar} ${current}/${limit}`
}

/** Indents every line. */
export function indent(lines: readonly string[], spaces = 2): string[] {
  const prefix = ' '.repeat(spaces)
  return lines.map((line) => (line ? prefix + line : line))
}
