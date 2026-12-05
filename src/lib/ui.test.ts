import { stripVTControlCharacters } from 'node:util'

import { describe, expect, it } from 'vitest'

import {
  box,
  commandList,
  fields,
  indent,
  padVisible,
  supportsUnicode,
  truncateVisible,
  usageBar,
  visibleWidth,
  wrapText,
} from '@/lib/ui'

const RED = '\u001b[31m'
const RESET = '\u001b[39m'
const plain = (lines: string[]) => lines.map((line) => stripVTControlCharacters(line))

describe('visible width', () => {
  it('measures, pads and cuts by what is shown, not by colour codes', () => {
    const coloured = `${RED}abc${RESET}`
    expect(visibleWidth(coloured)).toBe(3)
    expect(stripVTControlCharacters(padVisible(coloured, 5))).toBe('abc  ')
    expect(truncateVisible('abcdefgh', 5)).toHaveLength(5)
    expect(truncateVisible('abc', 5)).toBe('abc')
  })
})

describe('fields() and commandList()', () => {
  it('lines the second column up under the longest first column', () => {
    expect(
      plain(
        fields([
          ['Name', 'Ada'],
          ['Email', 'ada@example.com'],
        ]),
      ),
    ).toEqual(['Name   Ada', 'Email  ada@example.com'])
    expect(
      plain(
        commandList([
          ['cf login', 'Sign in'],
          ['cf init', 'Set defaults'],
        ]),
      ),
    ).toEqual(['cf login  Sign in', 'cf init   Set defaults'])
  })
})

describe('box()', () => {
  it('draws every line to the same width around the longest one', () => {
    const lines = plain(box(['Code  ABCD-EFGH', 'x']))
    expect(lines).toHaveLength(4)
    expect(new Set(lines.map((line) => line.length)).size).toBe(1)
    expect(lines[1]).toContain('Code  ABCD-EFGH')
  })
})

describe('usageBar()', () => {
  it('shows the count against the limit, and no bar when there is no limit', () => {
    expect(stripVTControlCharacters(usageBar(5, 10, 10))).toMatch(/^.{10} 5\/10$/)
    expect(stripVTControlCharacters(usageBar(30, 10, 10))).toMatch(/ 30\/10$/)
    expect(stripVTControlCharacters(usageBar(3, -1))).toBe('3 of unlimited')
  })
})

describe('wrapText()', () => {
  it('breaks at spaces and never splits a word', () => {
    expect(wrapText('run cf auth login then cf init', 12)).toEqual([
      'run cf auth',
      'login then',
      'cf init',
    ])
    expect(wrapText('averyveryverylongword ok', 5)).toEqual(['averyveryverylongword', 'ok'])
    expect(wrapText('', 10)).toEqual([])
  })
})

describe('indent()', () => {
  it('leaves blank lines blank', () => {
    expect(indent(['a', '', 'b'])).toEqual(['  a', '', '  b'])
  })
})

describe('supportsUnicode()', () => {
  it('is off on the Linux console and an old Windows console only', () => {
    expect(supportsUnicode({ TERM: 'xterm-256color' }, 'linux')).toBe(true)
    expect(supportsUnicode({ TERM: 'linux' }, 'linux')).toBe(false)
    expect(supportsUnicode({}, 'win32')).toBe(false)
    expect(supportsUnicode({ WT_SESSION: '1' }, 'win32')).toBe(true)
  })
})
