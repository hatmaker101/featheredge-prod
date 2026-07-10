/**
 * Deterministic Azure Cloud Shell command generation for principals flagged for
 * removal during an access review. The command is built here (correct az/Graph
 * shapes per principal); the `azure-removal-review` backend action then runs a
 * Microsoft Azure expert review over it before the user pastes it into Cloud
 * Shell. Bash + Azure CLI (Cloud Shell default).
 */

export type RemovalKind = 'group-members' | 'arm-roles' | 'external-guests' | 'dir-role-members'

export interface RemovalItem {
  /** az resource identifier used by the command (member-id / assignment id / user id) */
  id: string
  /** human label for the comment line */
  label: string
  /** secondary detail (UPN / role name / scope) */
  detail?: string
  /** directory role object id (dir-role-members only) */
  roleId?: string
}

export interface RemovalRequest {
  kind: RemovalKind
  /** group object id — required for group-members */
  groupId?: string
  groupName?: string
  items: RemovalItem[]
}

const esc = (s: string) => String(s).replace(/"/g, '\\"')

function header(title: string, n: number): string {
  return [
    '#!/usr/bin/env bash',
    '# =====================================================================',
    `# FeatherEdge — ${title}`,
    `# ${n} principal(s) flagged for removal during an access review.`,
    '# Paste into Azure Cloud Shell (Bash). REVIEW before running — these are',
    '# destructive, tenant-level changes. Requires appropriate Entra/Azure RBAC.',
    '# =====================================================================',
    'set -euo pipefail',
    '',
  ].join('\n')
}

/** Build the Cloud Shell command block for a removal request. */
export function buildRemovalCommand(req: RemovalRequest): string {
  const { kind, items } = req
  if (!items.length) return ''
  const lines: string[] = []

  if (kind === 'group-members') {
    lines.push(header(`Remove members from security group "${req.groupName || req.groupId}"`, items.length))
    lines.push(`GROUP_ID="${esc(req.groupId || '')}"`, '')
    for (const it of items) {
      lines.push(`# ${it.label}${it.detail ? ' <' + it.detail + '>' : ''}`)
      lines.push(`echo "Removing ${esc(it.label)} from group..."`)
      lines.push(`az ad group member remove --group "$GROUP_ID" --member-id "${esc(it.id)}"`)
      lines.push('')
    }
  } else if (kind === 'arm-roles') {
    lines.push(header('Delete Azure role assignments', items.length))
    for (const it of items) {
      lines.push(`# ${it.label}${it.detail ? ' — ' + it.detail : ''}`)
      lines.push(`echo "Deleting role assignment for ${esc(it.label)}..."`)
      lines.push(`az role assignment delete --ids "${esc(it.id)}"`)
      lines.push('')
    }
  } else if (kind === 'dir-role-members') {
    lines.push(header('Remove members from Entra directory roles', items.length))
    for (const it of items) {
      // Single-quoted URL so the literal $ref isn't treated as a bash variable.
      const url = `https://graph.microsoft.com/v1.0/directoryRoles/${it.roleId || ''}/members/${it.id}/$ref`
      lines.push(`# ${it.label}${it.detail ? ' — ' + it.detail : ''}`)
      lines.push(`echo "Removing ${esc(it.label)} from directory role..."`)
      lines.push(`az rest --method DELETE --url '${url}'`)
      lines.push('')
    }
  } else if (kind === 'external-guests') {
    lines.push(header('Remove flagged guest (external) accounts', items.length))
    lines.push(
      '# NOTE: this DELETES the guest account. To reverse-safely instead, replace',
      '#   "az ad user delete" with:  az ad user update --id <id> --account-enabled false',
      '',
    )
    for (const it of items) {
      lines.push(`# ${it.label}${it.detail ? ' <' + it.detail + '>' : ''}`)
      lines.push(`echo "Removing guest ${esc(it.label)}..."`)
      lines.push(`az ad user delete --id "${esc(it.id)}"`)
      lines.push('')
    }
  }
  lines.push('echo "Done. Verify in the Entra admin center, then re-sync FeatherEdge."')
  return lines.join('\n')
}
