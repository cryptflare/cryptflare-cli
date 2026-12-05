import { Command } from 'commander'
import { getClient } from '@/lib/api'
import { getOrg, getConfigPath, getDefault } from '@/lib/config'
import * as output from '@/lib/output'
import { command, fields, hintLine, indent, planBadge, tone, type Field } from '@/lib/ui'

export const whoamiCommand = new Command('whoami')
  .description('Show current authentication, organisation, and plan details')
  .option('--json', 'Output as JSON')
  .action(async (opts) => {
    try {
      // We can introspect the bearer credential without an active-org
      // selection, so don't require CF_ORG / config-saved org just to
      // call this. When no org is set we render "(none selected)" in
      // the org block instead of erroring.
      const org = getOrg()

      const me = await getClient().auth.getMe()
      const { user, organisations } = me

      const activeOrg = organisations.find((o) => o.id === org) ?? organisations[0]

      if (opts.json) {
        return output.json({
          user,
          organisation: activeOrg ?? null,
          defaults: {
            workspace: getDefault('workspace') ?? null,
            environment: getDefault('environment') ?? null,
          },
          configPath: getConfigPath(),
        })
      }

      const section = (title: string, rows: Field[]) => {
        output.print(`  ${tone.strong(title)}`)
        output.printLines(indent(fields(rows), 4))
        output.print()
      }

      output.print()
      section('User', [
        ['Name', user.name ?? tone.muted('(not set)')],
        ['Email', user.email],
        ['ID', tone.muted(user.id)],
      ])

      if (activeOrg) {
        // `dataRegion` is sent by the API but not yet declared in the shared
        // MeResponseSchema, so read it defensively instead of casting.
        const region =
          'dataRegion' in activeOrg && typeof activeOrg.dataRegion === 'string'
            ? activeOrg.dataRegion
            : tone.muted('(unknown)')
        section('Organisation', [
          ['Name', `${activeOrg.name}  ${planBadge(activeOrg.plan)}`],
          ['Role', activeOrg.role],
          ['Region', region],
          ['ID', tone.muted(activeOrg.id)],
        ])
      }

      const ws = getDefault('workspace')
      const env = getDefault('environment')
      if (ws || env) {
        section('Defaults', [
          ['Workspace', ws ?? tone.muted('(not set)')],
          ['Environment', env ?? tone.muted('(not set)')],
        ])
      } else {
        output.print(
          `  ${hintLine(`${command('cf init')} picks a default workspace and environment`)}`,
        )
        output.print()
      }

      output.print(tone.muted(`  Config: ${getConfigPath()}`))
      output.print()
    } catch (err) {
      output.handleError(err)
    }
  })
