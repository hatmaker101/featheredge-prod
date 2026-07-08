# FeatherEdge — Automated remediation (plan)

**Status:** script generation is LIVE (Jul 8 2026); closed-loop deployment is a
future plan (not built). This doc captures the direction so we build it safely.

## Where we are now
Vulnerabilities → 🔎 Mitigation modal → **🛠️ Generate Tanium remediation script**.
- Backend `vuln-remediation-script?cve=&product=` (`handleVulnRemediationScript`)
  pulls NVD + CISA KEV, asks Claude (`claudeTaniumScriptBody`) to draft **only the
  remediation body**, then wraps it in a **fixed, deterministic Tanium package
  preamble** (`taniumPsWrap`) — execution policy, `Log`, try/catch, exit 0/1, and
  the package command line. We own the boilerplate so the exit-code contract is
  never AI-guessed.
- Output is a **reviewable draft**: copy / download `.ps1`, with a loud "review +
  pilot-test, runs as SYSTEM" warning and deploy steps. **Nothing is executed.**

This is the safe half of the loop: a human still creates the Tanium package,
targets a pilot ring, and rolls out.

## The vision: closed-loop remediation
`detect (Tanium) → draft (AI) → review (human) → deploy (Tanium) → verify (rescan)`
— where FeatherEdge (and/or an agent) can drive the deploy + verify steps, not
just the draft. The verify step already exists in spirit: once Tanium stops
reporting the CVE, our sync flips it `Tanium Resolved - Pending` → `Tanium Resolved`.

## Deployment mechanism — options
1. **FeatherEdge backend → Tanium API (server-to-server).** The Function creates a
   Tanium package + deploys an action to a computer group via the Tanium REST/
   GraphQL API, then polls action status. Simplest to reason about; deployment
   logic lives with our data. Needs a Tanium service account with package/action
   rights (tightly scoped).
2. **MCP server wrapping Tanium (agent-driven).** A dedicated MCP server exposes
   Tanium tools (`create_package`, `deploy_action`, `get_action_status`,
   `list_computer_groups`, `rescan`) so Claude Code / a scheduled agent can run the
   remediation workflow with human approval gates. Most flexible + composable with
   the rest of the agent tooling; keeps Tanium creds out of the SWA function.
3. **Tanium-native automation** (Tanium Deploy / Enforce / Automate) triggered by a
   webhook from FeatherEdge. Leans on Tanium's own guardrails + rollback; least
   custom code, least control over UX.

**Leaning:** option 2 (MCP) for the agentic path + option 1 for a "Deploy" button in
the UI — they share the same Tanium client library and guardrail layer.

## Guardrails (non-negotiable before any auto-deploy)
- **Human-in-the-loop approval.** No script reaches an endpoint without an explicit
  approver (separate from the requester). Tie to a Freshservice change request.
- **Pilot rings → phased rollout.** Ring 0 (a handful of IT test boxes) → Ring 1
  (small %) → broad, with a bake time + auto-halt on failure-rate threshold.
- **Blast-radius limits.** Max endpoints per action; deny production-critical groups
  unless separately approved; business-hours/maintenance-window controls.
- **Allowlist of action types.** Start with the safest (apply KB/patch, set a
  documented registry mitigation). No arbitrary script until much later, if ever.
- **Script provenance + integrity.** Store the exact script + hash that was
  approved; deploy that artifact (never a re-generated one). Consider code signing.
- **Dry-run first.** Tanium "verify"/what-if or a detect-only pass before the change.
- **Rollback plan** captured with every remediation (and scripted where feasible).
- **Full audit trail.** Who drafted/approved/deployed, to which endpoints, with what
  result — into the activity log + the CVE note thread.
- **RBAC.** Only specific FeatherEdge roles can approve/deploy. Tanium service
  account scoped to the minimum (specific package/group rights).

## Verify loop
After deploy, trigger a Tanium rescan of the targeted endpoints; the existing vuln
sync then moves the CVE `Tanium Resolved - Pending` → `Tanium Resolved`. Surface
per-endpoint action success/fail on the CVE card. Reopen automatically if the CVE
comes back (already handled by the merge's reappear logic).

## Rough phasing
- **P1 (done):** AI script draft + copy/download (human deploys).
- **P2:** Tanium client lib + read-only tools (list groups, action status, rescan)
  behind an MCP server; wire "rescan + refresh this CVE" into the UI. No writes.
- **P3:** Approved-artifact store + Freshservice CR gate + pilot-ring deploy to a
  fixed Ring 0 group, detect-only/dry-run. Writes begin, tiny blast radius.
- **P4:** Phased rollout with auto-halt, rollback, full audit; broaden action types.

## Open questions for the team
- Tanium edition/APIs available (Deploy? Enforce? REST vs GraphQL for actions)?
- Service-account model + who are the approvers?
- Change-management: one CR per CVE, or batched?
- Which computer groups are the pilot rings?
- Appetite for auto-deploy at all vs. "one-click deploy after human approval"?
