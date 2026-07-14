# Handoff: Delegation / Kanban Board Feature

A guide for porting the **Delegations** feature out of Command Center and into another app.

Delegations track work a manager hands to a team member and follows to completion. It's a
first-class record (so ad-hoc asks that aren't tied to a formal project still get tracked) that
can *optionally* link to a project and/or a specific task. It ships with four views — the
**Kanban board** ("By Status") is one of them — plus a per-delegation update thread.

---

## 1. What you're getting

**Four views over the same data**, switched by a tab bar:

| View | What it does |
|------|--------------|
| **By Person** | Cards grouped per assignee, with an "N overdue" badge per person. |
| **By Status** (Kanban) | 5 columns, drag-and-drop between them. This is the board. |
| **Follow-ups** | Everything whose check-in date has arrived or whose due date has passed. |
| **Timeline** | Buckets: Overdue / Today / This week / Later / No date. |

**Plus:**
- A **quick-add bar** (title + assignee + due date → "Delegate").
- A **detail modal**: edit fields, change status via pills, log progress notes, and "Log as a Win"
  once done.
- An **update thread** per delegation — a running log of progress notes; status changes are
  auto-logged into it so the history reads as a timeline.
- A reusable **`MemberDelegations`** rollup (embedded as a tab on a team member's profile).

### Status lifecycle
```
assigned → in_progress → blocked / waiting_on_me → done
```
`waiting_on_me` is the state most generic boards miss — the ball is back in the manager's court
(needs a decision, review, or unblock). Keep it; it's the reason this exists rather than a plain
todo board.

---

## 2. Current stack (source of truth)

- **Frontend:** React 19 + TypeScript, Zustand store, Tailwind (CSS-variable design tokens),
  `@dnd-kit` for drag-and-drop, `lucide-react` icons, `date-fns`.
- **Backend:** Express 5 router, `better-sqlite3` (synchronous SQLite), file-based migrations.
- **API envelope:** every response is `{ data: ... }`; the client unwraps `.data`. Errors are
  `{ error: string }` with a non-2xx status.

If the target app uses a different stack, treat Sections 3 (data model) and 4 (API contract) as the
portable contract and re-implement Sections 5–6 in the target's idioms.

---

## 3. Data model

Two tables. Full DDL lives in [`database/migrations/018_delegations.sql`](database/migrations/018_delegations.sql).

### `delegations`
| Column | Type | Notes |
|--------|------|-------|
| `id` | TEXT PK | UUID v4 |
| `title` | TEXT NOT NULL | |
| `description` | TEXT | |
| `assignee_id` | TEXT → `team_members(id)` ON DELETE SET NULL | who it's assigned to |
| `status` | TEXT, default `assigned` | `assigned\|in_progress\|blocked\|waiting_on_me\|done` |
| `priority` | TEXT, default `medium` | `urgent\|high\|medium\|low\|none` |
| `due_date` | TEXT (`YYYY-MM-DD`) | hard deadline |
| `check_in_date` | TEXT (`YYYY-MM-DD`) | next follow-up / nudge date |
| `project_id` | TEXT → `projects(id)` ON DELETE SET NULL | optional origin link |
| `task_id` | TEXT → `tasks(id)` ON DELETE SET NULL | optional linked task |
| `outcome` | TEXT | filled on close |
| `tags` | TEXT, default `'[]'` | JSON-encoded string array |
| `sort_order` | INTEGER, default 0 | board ordering |
| `completed_at` | DATETIME | set when status → done, cleared when moved back |
| `created_at` / `updated_at` | DATETIME | |

Indexes on `assignee_id`, `status`, `check_in_date`, `due_date`.

### `delegation_updates` (the thread)
| Column | Type | Notes |
|--------|------|-------|
| `id` | TEXT PK | |
| `delegation_id` | TEXT NOT NULL → `delegations(id)` **ON DELETE CASCADE** | |
| `content` | TEXT NOT NULL | |
| `status_at_time` | TEXT | snapshot of status when the note was logged |
| `created_at` | DATETIME | |

Index on `delegation_id`.

### External dependencies (⚠️ port blockers)
The feature **joins three tables the target app must already have** (or you must stub):
- `team_members(id, name, avatar_color)` — provides `assignee_name` / `assignee_color` on rows.
- `projects(id, name)` — provides `project_name`.
- `tasks(id, title)` — provides `task_title`.

It also calls a **Wins** feature (`createWin`) from the detail modal's "Log as a Win" button. If the
target has no team/wins concept, drop that button and the `project_id`/`task_id`/`assignee_id`
links, or repoint them at the target's equivalents. The core board works with `assignee_id` alone.

---

## 4. API contract

Router mounted at **`/api/delegations`** (see [`server/routes/delegations.ts`](server/routes/delegations.ts)).
All rows are returned "display-ready" via a shared SELECT that LEFT JOINs assignee/project/task
names and a live `update_count`.

| Method | Path | Purpose |
|--------|------|---------|
| `GET` | `/delegations?assignee=&status=&follow_up=due` | List. `follow_up=due` = not done, check-in ≤ today. Sorted: done last, then `sort_order`, then newest. |
| `GET` | `/delegations/:id` | One delegation **plus** its `updates[]` (newest first). |
| `POST` | `/delegations` | Create. Auto-assigns `sort_order = max+1`. Returns row with `update_count: 0`. |
| `PUT` | `/delegations/:id` | Partial update (see nullable-field note below). |
| `DELETE` | `/delegations/:id` | Hard delete (cascades to updates). |
| `POST` | `/delegations/:id/updates` | Append a thread note; touches parent `updated_at`. |
| `DELETE` | `/delegations/updates/:updateId` | Delete one note. |

**Two subtleties worth copying exactly:**

1. **Nullable-field PUT semantics.** `COALESCE(?, col)` can't distinguish "not provided" from
   "set to null." For fields that are legitimately nullable (`assignee_id`, `due_date`,
   `check_in_date`, `project_id`, `task_id`), the route uses a `CASE WHEN <provided?> THEN ? ELSE col END`
   guard so you *can* clear them. Non-nullable-ish fields (`title`, `priority`, …) use plain
   `COALESCE`. If you re-implement in an ORM, replicate this or you'll be unable to unassign.

2. **`completed_at` toggling.** On PUT, if `status === 'done'` set `completed_at = now`; if status
   is provided and *not* done, clear it; if status is absent, leave it untouched.

`tags` is stored as a JSON string and parsed on the way out (`parseRow`). Send it as a real array
in the JSON body; the route stringifies it.

---

## 5. Frontend architecture

All under `src/components/delegations/` + one store + one types file.

| File | Role |
|------|------|
| [`types/delegations.ts`](src/types/delegations.ts) | Types + the **status label/color/order constants**. Start here — everything imports these. |
| [`stores/delegationStore.ts`](src/stores/delegationStore.ts) | Zustand store: list CRUD with optimistic local updates + the active update thread. |
| [`DelegationsPage.tsx`](src/components/delegations/DelegationsPage.tsx) | Page shell: quick-add bar, view switcher, and the By-Person / Follow-ups / Timeline views. |
| [`DelegationBoard.tsx`](src/components/delegations/DelegationBoard.tsx) | **The Kanban board.** `@dnd-kit` columns + sortable cards. |
| [`DelegationCard.tsx`](src/components/delegations/DelegationCard.tsx) | The card (title, priority, assignee, dates, project, update count, tags). Used by every view. |
| [`DelegationDetailModal.tsx`](src/components/delegations/DelegationDetailModal.tsx) | Edit modal + status pills + update thread + "Log as a Win". |
| [`MemberDelegations.tsx`](src/components/delegations/MemberDelegations.tsx) | Per-member rollup (open/done), embeddable on a profile. |

### How the Kanban board works (`DelegationBoard.tsx`)
- One `DndContext` with `closestCorners` collision detection and a `PointerSensor`
  (5px activation distance, so clicks still register as clicks).
- One `Column` per status (from `DELEGATION_STATUS_ORDER`), each a `useDroppable`. Cards are
  filtered client-side by status.
- Each card is a `SortableCard` (`useSortable`), wrapped so the whole card is the drag handle.
- On drop: resolve the target status (the drop target is either a column id **or** another card's
  id → look up that card's status). If the status changed, fire
  `updateDelegation(id, { status })` **and** `addUpdate(id, "Status changed to …", status)` so the
  move is logged in the thread.
- A `DragOverlay` renders a floating copy of the card while dragging.

> Note: dragging currently changes **status only**, not intra-column order. `sort_order` exists in
> the schema and is set on create, but reordering within a column isn't wired to drag yet — an easy
> extension if you need it.

---

## 6. Shared dependencies to provide or swap

The delegation files import these from the rest of Command Center. Port, stub, or replace each:

**Shared components** (`src/components/shared/`, `src/components/layout/`):
`Modal`, `Badge`, `TagInput`, `SmartDateInput` (natural-language date parsing via `chrono-node`),
`EmptyState`, `TopBar`.

**Stores:** `useTeamStore` (members + `createWin`), `useProjectStore` (projects), `useAppStore`
(`addToast`).

**Utils/constants:** `getInitials`, `cn` (classnames helper), `formatDate`, `formatRelative`
(`src/lib/utils.ts`); `PRIORITY_COLORS` (`src/lib/constants.ts`); `api` client
(`src/lib/api.ts` — unwraps `{ data }`).

**Design tokens (Tailwind CSS variables).** The markup uses semantic token classes, not raw colors:
`bg-primary/secondary/tertiary`, `text-primary/secondary/tertiary`, `border-primary/secondary`,
`accent` + `accent-hover`, and `danger` / `warning` / `success`. Either define matching Tailwind
theme tokens in the target app or find-and-replace these classes. Status/priority *dot* colors are
hardcoded hex in `types/delegations.ts` and `lib/constants.ts` and are theme-independent.

**Packages:** `@dnd-kit/core`, `@dnd-kit/sortable`, `@dnd-kit/utilities`, `lucide-react`,
`date-fns`, `zustand`, `uuid`, and on the server `better-sqlite3` + `express`.

---

## 7. Wiring checklist (Command Center pattern)

1. **Migration** — drop `018_delegations.sql` (renumber as needed) into the target's migrations
   dir. Command Center's runner applies any `.sql` in that folder not yet in the `_migrations`
   table, in filename order, each in a transaction. Adjust FKs if `team_members`/`projects`/`tasks`
   don't exist.
2. **Register the router** — `app.use('/api/delegations', delegationsRouter)`
   (`server/app.ts:75`). Import at `server/app.ts:26`.
3. **Route + nav** — `<Route path="/delegations" element={<DelegationsPage />} />`
   (`src/App.tsx:81`) and a sidebar entry (`src/components/layout/Sidebar.tsx:24`,
   `ClipboardCheck` icon).
4. **Copy** the six components + store + types, then resolve the Section 6 imports.
5. **(Optional)** embed `<MemberDelegations memberId={…} />` as a tab wherever the target shows a
   person.

---

## 8. Suggested port order

1. Create the two tables (Section 3).
2. Stand up the router and verify with curl/Postman against the contract (Section 4) — especially
   the nullable-PUT and `completed_at` behaviors.
3. Port `types/delegations.ts` and the store.
4. Port `DelegationCard` (resolve tokens/utils here — it's the smallest surface that exercises most
   dependencies).
5. Port `DelegationBoard` (the Kanban board) and confirm drag-to-change-status works.
6. Add `DelegationsPage` with the remaining views, then the detail modal.
7. Decide whether to keep the Wins/project/task links or trim them to just assignees.

---

## Gotchas

- **Hard deletes, no undo.** `DELETE /delegations/:id` is permanent and cascades to the thread.
  The detail modal guards with a `confirm()`; keep that.
- **Status change ≠ order change.** See the board note in Section 5.
- **`tags` is a JSON string in the DB**, an array over the wire. Don't double-encode.
- **`assignee_id` clearing** requires the `CASE WHEN provided` PUT pattern — plain COALESCE will
  silently ignore attempts to unassign.
- The board filters cards by status **client-side** from a single fetched list; there's no
  per-column pagination. Fine for hundreds of rows; revisit for thousands.
