# Draft — teammate heads-up: FeatherEdge cutover to the React app

**Purpose:** let the team know the single-file `index.html` app is being replaced by the
rebuilt React app in production. See `../MIGRATION.md` for the full migration.

**Before sending — tweak:** the flip date/time (pick an off-hours window), and trim to ~3 lines for
Slack if preferred.

---

**Subject: FeatherEdge is moving to the rebuilt app (old one stays at /legacy)**

Hey team,

The React rebuild of FeatherEdge is done and has been QA'd on staging. I'm cutting production over
from the old single-file `index.html` to the new app on **[date/time — off-hours]**.

What this means:

- **Same URL, same login, same data.** The new app talks to the same `/api` and Cosmos, so all your
  data (firewall rules, identity, DLP, vulnerabilities, etc.) is exactly as it was.
- **The old app isn't gone** — it stays reachable at **`/legacy`** for a grace period as a fallback.
- **Deep links still work** — the `#product/subpage` links from Teams/email alerts resolve in the new
  app.
- **The `index.html` freeze can lift after cutover** — it was only in place so the old app wasn't a
  moving target during the rebuild. If you made any emergency `index.html` fixes during the freeze,
  flag them so I can confirm they're reflected in the new app.

Two heads-ups:

- **New data model for vulnerabilities.** Vulnerabilities now store one Cosmos document per CVE
  (instead of one big blob that had hit the 2 MB item cap). The nightly Tanium sync writes the new
  way automatically after cutover; nothing for you to do.
- **Rollback is instant** if anything looks wrong — I can revert prod to the old app in one commit,
  and it stays at `/legacy` regardless.

I'll post here right after the flip with a note to hard-refresh (Ctrl+Shift+R) once. Shout if you have
anything in flight I should know about before **[date/time]**.

Thanks!
[you]
