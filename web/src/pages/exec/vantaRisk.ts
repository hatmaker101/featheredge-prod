/**
 * Vanta-sourced org risk + compliance for the exec dashboard, written daily by
 * the `vanta-sync` action into the shared `vanta-risk.json` blob. When present,
 * it's the authoritative source for the dashboard's Organizational-risk dial and
 * compliance %; when absent, the dashboard falls back to its computed values.
 */
import { useBlob } from '../../lib/hooks'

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
}

export function useVantaRisk() {
  return useBlob<VantaRisk>('vanta-risk.json')
}
