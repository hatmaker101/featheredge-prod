import { VULN_STATUSES, VULN_STATUS_CHIP, assigneeLabel, emailEq, fmtDate, isExcluded, type Vuln } from '../../lib/vulnerabilities'
import { useVuln } from './vulnStore'

/** Opens the exclusion/exemption modal; shows state when active. */
export function ExcludeButton({ v }: { v: Vuln }) {
  const { openExclusion } = useVuln()
  const excluded = isExcluded(v)
  return (
    <button
      className={`hh-btn hh-btn-sm${excluded ? ' hh-btn-primary' : ''}`}
      title={excluded ? `Excluded until ${fmtDate(v.excludedUntil)} — ${v.exclusionReason || ''}` : 'Exclude / exempt this CVE until a date'}
      onClick={() => openExclusion(v.cveId)}
    >
      {excluded ? '🚫 Excluded' : '🚫 Exclude'}
    </button>
  )
}

/** Inline status dropdown (persists via provider). `chip` styles it as a triage-card chip. */
export function StatusSelect({ v, chip }: { v: Vuln; chip?: boolean }) {
  const { setField } = useVuln()
  return (
    <select
      className={`hh-select${chip ? ' fe-vuln-chip' : ''}`}
      style={chip ? { ...styleFromCss(VULN_STATUS_CHIP[v.status]) } : { fontSize: 12, maxWidth: 130 }}
      value={v.status}
      onChange={(e) => setField(v.cveId, 'status', e.target.value)}
    >
      {VULN_STATUSES.map((s) => (
        <option key={s} value={s}>
          {s}
        </option>
      ))}
    </select>
  )
}

/** Inline assignee dropdown — (Me) + curated team + a preserved off-team current assignee. */
export function AssigneeSelect({ v }: { v: Vuln }) {
  const { data, me, setAssignee } = useVuln()
  const team = data.config.team || []
  const options: React.ReactNode[] = [
    <option key="__none" value="">
      — Unassigned —
    </option>,
  ]
  if (me)
    options.push(
      <option key="__me" value={me.email}>
        (Me) {me.name}
      </option>,
    )
  for (const t of team) {
    if (me && emailEq(t.email, me.email)) continue
    options.push(
      <option key={t.email} value={t.email}>
        {t.name || t.email}
      </option>,
    )
  }
  const offTeam =
    v.assigned && !(me && emailEq(v.assigned, me.email)) && !team.some((t) => emailEq(t.email, v.assigned))
  if (offTeam)
    options.push(
      <option key="__off" value={v.assigned}>
        {assigneeLabel(v.assigned, data, me)} (off-team)
      </option>,
    )
  return (
    <select
      className="hh-select"
      style={{ fontSize: 12, maxWidth: 160 }}
      value={v.assigned || ''}
      onChange={(e) => setAssignee(v.cveId, e.target.value)}
    >
      {options}
    </select>
  )
}

/** Parse a `key:value;` inline-style string into a React style object. */
function styleFromCss(css?: string): React.CSSProperties {
  const out: Record<string, string> = {}
  if (!css) return out
  for (const decl of css.split(';')) {
    const [k, val] = decl.split(':')
    if (!k || !val) continue
    const prop = k.trim().replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    out[prop] = val.trim()
  }
  return out
}
