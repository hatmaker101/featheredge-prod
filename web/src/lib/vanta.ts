/**
 * Vanta-sourced GRC data (org risk, compliance, per-framework compliance, and
 * the full risk register), written daily by the `vanta-sync` action into the
 * shared `vanta-risk.json` blob. Consumed by the exec dashboard (org-risk dial +
 * compliance KPI) and the Compliance section (risk register + frameworks).
 * Shared here in lib/ so both sections read it without a cross-section import.
 */
import { useBlob } from './hooks'

export interface VantaFramework {
  id: string
  name: string
  shorthand?: string
  controls: { completed: number; total: number; pct: number | null }
  tests: { passing: number; total: number; pct: number | null }
  documents: { passing: number; total: number }
  /** Count of controls by derived status (passing/failing/in-progress/no-tests/unknown). */
  controlStatusCounts?: Record<string, number>
  controlList?: Array<{
    id: string
    name: string
    domains?: string[]
    owner?: string
    /** Derived from the control's tests: 'passing' | 'failing' | 'in-progress' | 'no-tests' | 'unknown'. */
    status?: string
    testsPassing?: number
    testsTotal?: number
  }>
}

export interface VantaRegisterItem {
  riskId: string
  title: string
  inherentScore: number | null
  inherentLevel: string | null
  residualScore: number | null
  residualLevel: string | null
  likelihood?: number | null
  impact?: number | null
  residualLikelihood?: number | null
  residualImpact?: number | null
  treatment?: string | null
  owner?: string | null
  reviewStatus?: string
  type?: string
  categories?: string[]
}

export interface VantaRisk {
  fetchedAt: string
  scenarioCount: number
  orgRisk: {
    level: 'Low' | 'Moderate' | 'High' | 'Critical'
    index: number | null
    high: number
    critical: number
    avgResidual: number | null
    maxResidual: number
    total: number
    counts: Record<string, number>
  }
  compliance: {
    pct: number | null
    passing: number
    needsAttention: number
    deactivated: number
    total: number
  }
  topRisks: Array<{
    riskId: string
    title: string
    residualScore: number
    residualLevel: string
    treatment?: string | null
    owner?: string | null
    reviewStatus?: string
  }>
  frameworks?: VantaFramework[]
  register?: VantaRegisterItem[]
  /** Per-run sync log, newest first (capped server-side at 50). */
  syncHistory?: Array<{
    at: string
    ok: boolean
    triggeredBy?: string
    durationMs?: number
    scenarioCount?: number
    frameworks?: number
    controlsEnriched?: number
    uniqueControls?: number
    controlEnrichError?: string | null
    error?: string
  }>
}

export function useVantaRisk() {
  return useBlob<VantaRisk>('vanta-risk.json')
}
