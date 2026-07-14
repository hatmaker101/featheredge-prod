import { useQuery } from '@tanstack/react-query'
import { listOrgPeople } from '../../lib/org'

/** Assignable people, cached for the session (Security-group-scoped org map). */
export function useOrgPeople() {
  return useQuery({ queryKey: ['org-people'], queryFn: listOrgPeople, staleTime: 5 * 60 * 1000 })
}

/** Assignee <select> backed by the org people list. Value/onChange are email. */
export default function AssigneePicker({ value, onChange, style }: { value?: string; onChange: (email: string, name: string) => void; style?: React.CSSProperties }) {
  const { data: people = [] } = useOrgPeople()
  // Keep a currently-set assignee visible even if they're not in the list.
  const known = value && people.some((p) => p.email === value)
  return (
    <select
      className="hh-select"
      style={style}
      value={value ?? ''}
      onChange={(e) => {
        const email = e.target.value
        onChange(email, people.find((p) => p.email === email)?.name ?? email)
      }}
    >
      <option value="">Unassigned</option>
      {value && !known && <option value={value}>{value}</option>}
      {people.map((p) => <option key={p.email} value={p.email}>{p.name}</option>)}
    </select>
  )
}
