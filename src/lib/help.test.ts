import { stripVTControlCharacters } from 'node:util'

import { Command } from 'commander'
import { describe, expect, it } from 'vitest'

import { COMMAND_GROUPS, applyHelpStyle, welcomeLines } from '@/lib/help'

function programWith(names: string[]): Command {
  const program = new Command('cf')
  names.forEach((name) => program.addCommand(new Command(name).description(`About ${name}`)))
  return program
}

describe('applyHelpStyle()', () => {
  it('lists commands under their groups, in the order the groups first appear', () => {
    const program = programWith(['login', 'secret', 'whoami', 'config'])
    applyHelpStyle(program, '1.2.3')
    const help = stripVTControlCharacters(program.helpInformation())

    const getStarted = help.indexOf('Get started:')
    const secrets = help.indexOf('Secrets:')
    const cli = help.indexOf('This CLI:')
    expect(getStarted).toBeGreaterThan(-1)
    expect(secrets).toBeGreaterThan(getStarted)
    expect(cli).toBeGreaterThan(secrets)
    // whoami was added after secret, and still sits with login.
    expect(help.indexOf('whoami')).toBeLessThan(secrets)
    expect(help.slice(cli)).toContain('help [command]')
    expect(help).not.toContain('Commands:')
  })

  it('has a group for every top-level command the CLI registers', async () => {
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile(new URL('../index.ts', import.meta.url), 'utf8'),
    )
    const registered = [...source.matchAll(/program\.addCommand\((\w+?)Command\b/g)].map(
      (match) => match[1] ?? '',
    )
    const known = Object.keys(COMMAND_GROUPS).map((name) => name.replaceAll('-', '').toLowerCase())
    const ungrouped = registered.filter(
      (name) =>
        !['addEnvFile', 'buildCompletion'].includes(name) && !known.includes(name.toLowerCase()),
    )
    expect(ungrouped).toEqual([])
  })
})

describe('welcomeLines()', () => {
  it('leads with signing in until there is a key, then with everyday commands', () => {
    const signedOut = stripVTControlCharacters(
      welcomeLines({ version: '1.2.3', isSignedIn: false }).join('\n'),
    )
    expect(signedOut).toContain('v1.2.3')
    expect(signedOut).toContain('Not signed in')
    expect(signedOut).toContain('cf login')

    const signedIn = stripVTControlCharacters(
      welcomeLines({ version: '1.2.3', isSignedIn: true }).join('\n'),
    )
    expect(signedIn).toContain('Signed in')
    expect(signedIn).not.toContain('cf login')
  })
})
