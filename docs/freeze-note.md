# Draft — `index.html` feature-freeze note for the teammate

**Purpose:** coordinate a front-end freeze before the React rebuild begins, so the old single-file
app isn't a moving target during the big-bang-to-parity port. See `../MIGRATION.md` for the full plan.

**Before sending — tweak:**
- **Freeze start date** — pick when it should bite (ideally right after any in-flight `index.html`
  work of theirs lands).
- **Tone/channel** — this reads as email/Teams; trim to ~3 lines for Slack if preferred.

---

**Subject: Freezing `index.html` while I stand up the React rebuild**

Hey [name],

Now that the design rework is fully landed, I'm starting the migration off the single-file
`index.html` to the React + TS + Vite app (plan is in `featheredge-prod/MIGRATION.md`). The rebuild
is a big-bang-to-parity effort, so the old front-end is a moving target the whole time I'm porting
it — every change to `index.html` after I start is something I have to re-port by hand.

**What I'm asking for: a freeze on `index.html` starting [date].**

What that does and doesn't cover:

- ❄️ **Frozen:** feature/UI changes to `index.html` (the single-file front-end). This is what I'm
  rebuilding to parity.
- ✅ **NOT frozen — keep working normally:**
  - `api/db` and everything under `/api` — the new UI calls the same endpoints unchanged, and the
    backend refactor isn't until Phase 5. Your integration/sync work is unaffected.
  - The cron workflows (`featheredge-daily-sync.yml`, review-digest, etc.).
  - Cosmos data / blob schemas.
- 🚑 **Exception — critical prod bugs:** if something's broken for users, absolutely fix it in
  `index.html` — just drop me a one-line note (or tag me on the commit) so I re-port the fix. A short
  shared change-log of any `index.html` edits during the freeze is all I need.

The rebuild happens on a `rebuild` branch deployed to a **separate SWA staging environment**, so prod
keeps serving the current `index.html` the entire time — zero impact until we deliberately cut over
(and even then the old app stays at `/legacy` with an instant revert). I'll demo staging per-product
as pages land so you can sanity-check parity.

Rough ask: hold new `index.html` features until cutover (I'll keep you posted on the timeline as
Phase 0/1 firm it up). Does that work for you, or is there anything you've got in-flight for
`index.html` we should land first?

Thanks!
[you]
