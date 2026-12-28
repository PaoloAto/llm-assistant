# Skills and offline rehearsal

## Owner guide

Stop JARVIS before upgrading. Back up the **whole** JARVIS application data directory (including SQLite sidecars) outside the checkout and back up your vault separately. See [storage and startup](../README.md). Use Node 24.11 or newer and pnpm. Run `pnpm install --frozen-lockfile` and `pnpm dev`. The server upgrades a recognized database on startup. No provider account, model, payment or additional package is needed.

1. Register a local folder under Projects. For notes, connect Knowledge and choose a project or Personal. Save a note or review existing files.
2. Open **Skills** from navigation, Overview, Projects or Knowledge. Search the library or filter by category and origin. Pick a version, check its instructions, required inputs, scope and unavailable capabilities. Star it with Favorite.
3. Choose the project explicitly or use Personal where offered. Enter a purpose, use **Find notes** and check only the sources you intend to share. Search again with a narrower query for additional results. Verify undeclared sources yourself. See [scope and recovery](KNOWLEDGE_ARCHITECTURE.md#scope-and-recovery).
4. **Start rehearsal** fixes the version, scope, purpose and selection. Supply step inputs, one list entry per line. **Prepare step** builds a local Markdown preview. Read the cumulative text and warnings before **Confirm review**. Repeat for each step. Cancel an unfinished run to change earlier answers. The review workflow needs actual findings from you.
5. **Copy output** and **Export Markdown** each repeat validation. If evidence changed, select current sources and start over. Inspect the result before manually pasting it into Codex or Antigravity. The clipboard, downloaded file and external recipient are outside local controls. Treat external results as unverified when preparing the next handoff.
6. **History** filters recent summaries by status, project or definition. Expand one to inspect steps and reopen the exact version for a fresh run. Leaving Skills discards the browser preview. Cancel an unfinished rehearsal from the library if necessary. Restart marks unfinished work interrupted. Completed history cannot retrieve previous text.
7. Use **Duplicate** or **New skill** to create a data-only definition. For example, add a required short input with key `topic`, label *Topic* and template `Explain {{topic}} and list open questions.` Do not save secrets in definitions. **Edit version** appends an edition. Choose **Workflows → New workflow**, add steps, choose exact versions and order them. Changing a dependency requires explicitly editing the workflow. Archive and restore affect all editions of one custom identity.

## Catalog at version 1

Every run includes purpose, scope and a single explicit selection shared by all steps. Skills 01–06 need a registered project and allow optional notes. Skills 07–08 require notes and support project or Personal scope. Targets are labels. All outputs contain observations and an untrusted text section for inputs and instructions. Questions and checklists represent future work.

| ID | Skill | Additional inputs | Prepared Markdown |
| --- | --- | --- | --- |
| SKILL-01 | Project Onboarding | Objective, optional constraints | Project and repository observations, architecture and documentation checks, unknowns |
| SKILL-02 | Milestone Planning | Milestone, goal, requirements, constraints, acceptance criteria | Scope, phase, dependency, risk, verification and Git delivery outline |
| SKILL-03 | Implementation Preparation | Baseline, milestone, requirements, tests, optional target | Portable implementation instructions with acceptance and delivery checks |
| SKILL-04 | Independent Audit | Baseline, candidate, report or reference summary, priorities | Comparison, reproduction, regression and decision checklist |
| SKILL-05 | Corrective Checkpoint | Finding IDs, severity, observed and expected behavior, reproduction, limits | Targeted correction and independent review brief |
| SKILL-06 | Testing and QA | Features, risks, test layers, platforms, command text | Unit, integration, browser, security, performance and regression plan |
| SKILL-07 | Provider Handoff | Target, known state, outstanding work | Transfer brief with evidence, unresolved questions and next steps |
| SKILL-08 | Context Refresh | No other fields | Current snapshot with provenance, revisions and freshness notices |

| ID | Project workflow | Exact skill order at v1 |
| --- | --- | --- |
| WORKFLOW-01 | Development Milestone Preparation | 01 → 08 → 02 → 03 → 06 → 07 |
| WORKFLOW-02 | Independent Review and Correction | 08 → 04 → 05 (user supplies findings here) → 06 → 07 |
| WORKFLOW-03 | Cross-Provider Handoff | 08 → 07 |
| WORKFLOW-04 | Project Context Refresh | 08 |

All four require an eligible selection. Scope, selection, review and release are real gates outside the skill list. A refresh never rewrites a note. No audit, implementation, test or handoff submission occurs.

## Trust boundaries

The authenticated same-origin POST endpoint `/api/skills` uses strict discriminated unions in `packages/contracts/skills.ts`. The existing gateway, session cookie, Host, Origin, required header and body limits apply. Library, save, favorite, archive, start, prepare, review, cancel and export are the entire protocol. Clients cannot supply a state, expanded text, authorization, path, validator or executable step. Only the server resolves edition references and checks lifecycle, scope, typed answers and order. Workflow steps must refer to skills, have unique keys, use prompt binding and require review. The capability display is the union of their declarations.

The supported declarations are Inference, Repository reads, Repository writes, Shell, Network, Knowledge writes and Git writes. All are unavailable as general operations. Existing bounded Git inspection is internal. The engine has no provider, command, tool, plugin or general filesystem adapter. No fallback to an API key exists. Templates perform one pass over declared double-brace keys with JSON-quoted values. Omitted optional fields get a marker. Other braces, unknown keys, inherited object names and duplicate fields fail validation. Input text is never parsed as a template. React renders text and Markdown indents supplied lines as code. These measures do not make instructions trustworthy to a human or downstream model.

A unique start request ID prevents duplicate runs. The single server session moves from awaiting input to preparing to awaiting review. Confirming advances the next pending step to awaiting input or completes preparation. Wrong index, wrong seal, missing step or replay cannot advance the sequence. Invalid answers can be corrected. Cancellation invalidates the session and aborts pending work. Failures invalidate pending previews. Shutdown and startup recovery interrupt unfinished work. A failed export leaves the historical preparation completed while discarding stale output. A new run replaces the last completed in-memory result.

With sources, the service calls the accepted Knowledge preview once and its sealed export on subsequent observations, including review and release. Each check reuses the vault registration, scoped note IDs, revisions, metadata, directory checks, final reads and repeated repository inspection. Matching project or Personal and undeclared with notice are eligible. Mismatched, unsupported, deleted, changed and archived material cannot contribute. Without sources the same inspection service checks the registered root twice, recording branch and HEAD or an ordinary folder. Personal scope adds no repository. No transcript, source tree or diff is attached.

Evidence must remain consistent with the first preparation. A process-local HMAC binds the run, exact start request, step, cumulative Markdown including supplied values, and Knowledge packet reference. The server compares the current seal and returns only its own bytes. An edition remains immutable when a newer one appears. Archiving a dependency prevents release. No atomic snapshot spans Git, external file edits and the browser. Changes after final observation remain possible. A visible preview can always be selected manually.

## Bounds and storage

| Boundary | Limit |
| --- | --- |
| Custom identities | 32 skills and 32 workflows including archived entries, 8 editions each |
| Definition | 12 KiB serialized JSON, name 80, description 400, category 40, 12 fields |
| Template | 4,096 characters, 32 substitutions, key 32, rendered step 16 KiB |
| Values | Short 240 single-line, long 3,000, boolean, integer ±1,000,000, choice from 2–12 options of 60, list of 1–20 strings of 240 |
| Request | 24 KiB JSON body including overhead, purpose 300 single-line characters |
| Workflow | 1–12 steps, one active rehearsal, one pending operation, 20-second cooperative deadline per preparation, review or release |
| Sources | Up to 20, 12 KiB per selected note, 64 KiB Knowledge packet, existing scan limits unchanged |
| Release | 96 KiB UTF-8 cumulative Markdown including quoting and context, no silent truncation |
| History | Latest 100 summaries per response, durable IDs and summaries retained locally |

String bounds count UTF-16 code units. Aggregate bounds may bind first. Human review has no countdown. File and subprocess cleanup can outlast cancellation. No background retries or scheduling.

Schema 5 adds identity and favorite/archive flags in `recipes`, immutable JSON in `editions` keyed by ID and version, and `rehearsals` with a unique request ID and an edition foreign key. Migration runs in the existing exclusive startup transaction including schema, integrity and row validation. The catalog seeds idempotently and refuses a changed built-in under an existing version. M0 records remain separate. History includes timestamps, run and edition IDs, project ID, source digests, step status, failure category and byte count. Elapsed time includes review. Purpose, responses, raw sources, expanded packets, keys and seals remain out of these summaries. Custom definitions and identifiers are durable and may be sensitive. Protect the data directory. Summaries accumulate on disk. There is no automatic pruning or bulk delete.

On failure stop the server, preserve the failed store for diagnosis and restore the complete closed backup to a clean data location with the matching application revision. Restore Markdown separately if necessary. Never lower the schema number or open an upgraded store with an older build. Restoring loses subsequent changes.

[M7 tasks](TASKS_ARCHITECTURE.md) pin immutable editions and sanitized run IDs. Opening a pin preserves scope and edition. A task handoff opens Provider Handoff v1 and requires explicit input, selection and review. A future provider adapter would need separate consent, scoped tools, isolation, quotas, cancellation, redacted events and its own idempotency and review policy. A rehearsal or exported packet confers no authority.
