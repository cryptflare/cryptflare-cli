import { Command } from 'commander'

import { getClient } from '@/lib/api'
import { resolveOrg } from '@/lib/resolve'
import { requirePermission } from '@/lib/permissions'
import * as output from '@/lib/output'
import { fields, indent, planBadge, tone, usageBar, type Field } from '@/lib/ui'

export const statusCommand = new Command('status')
  .description('Show organisation status, plan usage, and limits')
  .option('-o, --org <id>', 'Organisation ID')
  .option('--json', 'Output as JSON')
  .action(async (opts) => {
    try {
      // Checked up front so a scoped token gets the CLI's "Need: X. Have: Y."
      // message naming the missing scope, rather than the server's 403, which
      // reads as a role problem and sends owners looking in the wrong place.
      await requirePermission('billing:read')
      const org = resolveOrg(opts)

      const sub = await getClient().billing.getSubscription({ organisation: org })

      if (opts.json) return output.json(sub)

      const cancelling = sub.status === 'cancelling' ? `  ${tone.warn('cancelling')}` : ''
      const plan: Field[] = [['Plan', `${planBadge(sub.plan)}${cancelling}`]]
      if (sub.currentPeriodEnd) {
        const label = sub.status === 'cancelling' ? 'Ends' : 'Renews'
        plan.push([label, new Date(sub.currentPeriodEnd).toLocaleDateString()])
      }

      const usage: Field[] = [
        ['Secrets', usageBar(sub.usage.secrets ?? 0, sub.limits.secrets ?? 0)],
        ['Workspaces', usageBar(sub.usage.workspaces ?? 0, sub.limits.workspaces ?? 0)],
        ['Environments', usageBar(sub.usage.environments ?? 0, sub.limits.environments ?? 0)],
        ['Members', usageBar(sub.usage.members ?? 0, sub.limits.members ?? 0)],
        ['Teams', usageBar(sub.usage.teams ?? 0, sub.limits.teams ?? 0)],
      ]

      output.print()
      output.print(`  ${tone.strong('Organisation')}`)
      output.printLines(indent(fields(plan), 4))
      output.print()
      output.print(`  ${tone.strong('Usage')}`)
      output.printLines(indent(fields(usage), 4))
      output.print()
    } catch (err) {
      output.handleError(err)
    }
  })
