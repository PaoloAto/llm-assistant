# Local tasks and milestones

## Upgrade safely

Stop JARVIS. Copy the entire closed application data directory, including any SQLite sidecars, outside the checkout. On Windows this is the JARVIS directory under local application data. Back up Markdown separately. Protect the backups as private data. Run `pnpm install --frozen-lockfile` and `pnpm dev`. Subsequent starts need only `pnpm dev`.

The server upgrades recognized databases to schema 6 inside the exclusive startup transaction. Schema comparison, foreign keys, integrity and application row validation must succeed. Existing projects, settings, conversations, vault registration, managed filenames, skill editions, favorites and preparation history remain in place. M6 still interrupts unfinished rehearsals on restart. No task is dispatched.

If startup fails, stop the app and preserve the failed store for diagnosis. Restore a complete, closed backup in a clean data directory with its matching application revision. Never lower the SQLite version manually or open a schema 6 database with the M6 build. Restoring an older backup loses later changes. The task system never edits the vault.

## Recovery checks in M7.H1

The server validates every stored event before making progress visible. A nonempty evidence number alone cannot unlock review. The number must identify the latest applicable claim on that item in the same scope. Checking a criterion after recording evidence is valid. The 20 events shown on a history page do not limit recovery.

Completion requires a matching acceptance after submission, all criteria satisfied and all prerequisites complete. A milestone also needs delivery and at least one non-cancelled member, with all such members complete. Restoring an archived acceptance preserves it. Reopening clears the current checks, claim and independence flag. Old reviews and old skill editions remain available.

Malformed history stops startup with a storage warning. The transaction rolls back, including any attempted interruption of a preparation. Keep the failed database intact and follow the closed-backup instructions above. [M7.H1](milestones/M7.H1.md) describes the checks and the limits of reconstructing earlier membership.

## A development cycle

1. Register a project in Projects. Open **Project tasks** or **Tasks**. Check the **Task scope** selector. The default follows the active project or Personal when there is no active project. A scoped task link selects its own view. Personal works without a repository.
2. Choose **New milestone**. Enter a unique code such as M7, a title, an objective and one acceptance requirement per line. Add an optional target date.
3. Choose **Kanban → New task**. Enter the objective and criteria, then select the milestone, priority, intended assignment, required tests and any prerequisites. The assignment is a label. It cannot contact a provider or start work.
4. Pin an exact skill or workflow edition. Optionally select a matching rehearsal from recent history. Open a card to see dependencies and status controls. **Edit task** can replace or remove the pin. Saving a definition edit clears current criterion checks and evidence, even for priority changes. Earlier claims stay in history.
5. Use **Find notes** to link one eligible source by digest. **Check freshness** validates the link now. Reselect changed sources and review their provenance. No note body is copied to the task.
6. Open **Preview task handoff** to review the local planning summary. The review excerpt comes from the displayed activity page. Choose **Prepare provider handoff in Skills** to open Provider Handoff v1 in the same scope, or open the pinned recipe. Manually enter the reviewed state, findings and remaining work. Select current notes in Skills. Review each step before explicitly copying or exporting. Check for secrets before manually transferring the result to the intended recipient. No automatic task-to-prompt transfer or alternate export path exists.
7. After external implementation, open the card and choose **Move to In progress**. Check actual acceptance criteria. Record evidence, for example a test claim or implementation report. Save each claim separately. Commit references are unverified identifiers. Never paste credentials, private notes or authentication data into persistent fields.
8. Choose **Move to Awaiting review**. In **Review queue**, record the reviewer label, candidate, accepted baseline, findings, severity, summary and outcome. Mark an independent review only if one actually took place. These are owner-supplied assertions. Review identities and claims are unauthenticated.
9. Request changes or reject work with concrete corrections. Reproduce the finding externally, create a corrective task if useful, and repeat the evidence and review steps. Earlier decisions remain visible. Accept only when the evidence supports every criterion.
10. In **Milestones**, inspect the breakdown and blockers. After all relevant tasks are complete, check milestone requirements, record separate evidence, move to **Delivered**, then **Awaiting review**, and record an explicit acceptance. A full progress bar alone cannot accept a milestone.

## Lifecycle and progress

Tasks begin in Backlog. Open tasks can move among Backlog, Ready, In progress and Blocked, or to Cancelled. Changes requested returns to the same open flow. Only In progress can enter Awaiting review. The server requires checked criteria, current evidence and completed dependencies. Only an accepted review produces Completed. Request changes returns the work for correction. Reject returns it to Backlog. Open a card to change columns using ordinary buttons and the keyboard. Dragging and nested subtasks are outside this version.

Milestones start in Planning. Planning and Changes requested can move to Delivered or Cancelled. Delivery requires at least one non-cancelled member, every such member completed, checked milestone criteria and current evidence. Delivered can advance to Awaiting review. Acceptance requires an explicit decision there. Rejection returns to Planning. A reported independent acceptance is labeled separately. No task operation authenticates an external reviewer.

Reopening returns work to Backlog or Planning and clears current proof and checks. Delivered, review, accepted and cancelled milestones freeze membership and child edits. Reopen the milestone first. Editing member work clears the milestone's pending evidence and checks. Completed prerequisites cannot be reopened while reviewed or completed dependents rely on them. Resolve dependents first. Archive only completed, accepted or cancelled items. Restore before reopening. Archiving changes visibility and preserves counts.

Progress is the floor of 100 × completed tasks divided by all non-cancelled tasks, including archived work. Cancelled counts remain visible. Empty and cancelled-only milestones have no percentage. An unresolved dependency displays Blocked in place of the underlying open status. A cancelled prerequisite remains unresolved until explicitly removed or completed. Resolving dependencies reveals the stored planning status without starting work. Dashboard totals come from the full selected scope, independently of filters. The overview shows the latest created open milestone and the three earliest open due dates, including overdue dates.

## Integrity and storage

Authenticated same-origin POST `/api/tasks` accepts strict read, verify and change requests. Project UUID or explicit null for Personal is mandatory. A change carries a unique request UUID, the observed scope revision and one typed operation. The latest activity sequence for that scope is its revision. Each changed item also records its revision and timestamps. Concurrent changes anywhere in the same scope can conflict. Refresh and inspect current work before reapplying a stale edit. An uncertain response should be reconciled through history before resubmission.

The SQLite tables are `work` for validated task and milestone documents, `edges` for dependencies, and `activity` for timestamped changes, structured claims and decisions. Composite foreign keys bind links to one scope. The transaction validates the graph and parent kind, replaces edges, records the unique request and commits all affected documents together. Self-links, cycles, wrong types and cross-scope references fail. Indexes support membership and scope or item timelines. No owner data is seeded.

The WebSocket invalidation contains no task data. Lists reread their own scope. Open forms and details show a refresh notice. A scope remount and request sequence prevent obsolete responses replacing another board. Refresh discards unsaved fields. The server remains authoritative if an invalidation is missed.

An archived project is read-only. Removing a project retains its historical UUID and records in SQLite, unreachable through ordinary project APIs. Re-registering a path creates a different identity. Back up before removal. A missing folder does not prevent local planning on a registered project. Repository-dependent preparation still requires current evidence. Historical recipe pins survive archiving, with invocation blocked. A rehearsal association must match the exact pinned edition and scope. Older runs outside the recent list keep their IDs. No rehearsal text, preview authority or credentials are imported.

Knowledge links store only scoped ID and revision digests. Linking and rechecking use the existing Knowledge preview with current registration, directory, scope, eligibility, rereads and repository observation. A check is point-in-time. It neither stores a Git snapshot nor establishes future eligibility. The actual handoff reuses the [M6 release checks](SKILLS_ARCHITECTURE.md) and [M5.H1 provenance controls](KNOWLEDGE_ARCHITECTURE.md). External Git and file changes remain sequential observations.

## Limits and recovery

| Resource | Limit |
| --- | --- |
| Work records | 600 per scope including archived tasks and milestones |
| Board | Bounded scope summaries, 30 cards initially per lane or list, explicit expansion |
| Dependencies | 20 distinct tasks per item |
| Criteria | 1–12 unique lines, 3–180 UTF-16 units each |
| Fields | Title 120, objective 3,000, milestone code 24, owner 60, tests 800 |
| Links | One exact edition, one matching rehearsal, one note digest per item |
| Claims | 2,000 units per entry, commit references 7–64 hexadecimal characters |
| Reviews | Reviewer 80, summary 1,500, corrections 1,000, findings 180 |
| Activity | 20 entries per page, older entries by sequence cursor |
| Requests | Existing 24 KiB body limit applies to the serialized request |

Board reads omit evidence and review bodies. Item history includes persisted owner text. Claims and decisions are append-only through this API, and storage grows over time. The latest current evidence reference points to one claim. Earlier entries remain inspectable. No automatic deletion, scheduling, remote audits, provider adapters or calendar notifications are introduced. Keep the application data private. If storage or the vault becomes unavailable, restore access and refresh before making more changes.
