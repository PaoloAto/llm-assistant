# Local application architecture

Schema 6 adds [scoped tasks and milestones](TASKS_ARCHITECTURE.md). The authenticated tasks route checks project state, delegates note validation to Knowledge and commits the scope revision, dependency graph and activity together. WebSocket task invalidations carry no record content.

[M7.H1](milestones/M7.H1.md) retains schema 6. During exclusive startup, Store checks the dependency graph and streams each scope's activity through the shared payload contracts and lifecycle rules. It compares the reconstructed state with the stored work documents before exposing the server. A mismatch rolls back recovery and closes SQLite with a generic diagnostic. Delivery, submission and review recheck the selected item's history inside the existing write transaction. Board reads retain bounded pagination.

Schema 5 stores [versioned definitions and rehearsal summaries](SKILLS_ARCHITECTURE.md) in three additional tables. Authenticated POST `/api/skills` combines strict commands, immutable references, the existing Knowledge service and bounded project inspection. Only a process-local session can confirm or release prepared bytes. Skills have no connection to provider execution.

## Runtime and workspace

One Node process on loopback owns Fastify, the WebSocket gateway and operational SQLite. Run from the checkout with [the startup guide](../README.md). The small JavaScript launcher checks Node before dynamically loading TypeScript. It asks Vite for an in-memory build and serves only those outputs. This avoids a second origin, filesystem routes and an exposed development server. There is no hot reload. Production compilation is a separate check.

| Boundary | Responsibility |
| --- | --- |
| scripts/dev.mjs and scripts/frontend.ts | Runtime checks, site build, URL fallback, browser launch and signal handling |
| apps/web | React navigation, readable state, keyboard composer and typed HTTP and event client |
| apps/server | Session, API validation, HTTP, WebSocket subscriptions, error mapping and shutdown |
| packages/contracts | Shared strict Zod schemas for inputs, persisted views, diagnostics and events |
| packages/core | Conversation service, attempt lifecycle, cancellation and event publication |
| packages/providers | Registry, deterministic Mock executor and bounded read-only Codex worker |
| packages/database | Node SQLite connections, migration and transactional storage |
| scripts/m0 | Accepted protocol, authentication, native safety boundary and offline rehearsals |

The site is usable during discovery. Startup and manual refresh share one worker at a time with a two-second cooldown after completion. The worker keeps synchronous M0 executable checks off the HTTP event loop. It uses the pinned M0 launch and wire allowlist, a timer to abort inspection after launch, and awaits shutdown. Version detection has its own M0 timeout. Missing client, incompatible pin, unavailable service or partial evidence cannot enable execution. Only projected facts reach the UI. There is no browser RPC proxy.

## Native readiness boundary

[Codex B.1R](milestones/M0.3B.3B.1R.md) and [Google M8.B](milestones/M8.B.md) record dated observations outside application state. Neither result populates a session, seeds EvidenceScope or changes the registry. Keep executable detection, version compatibility, authentication, private scope, effective route, capabilities, entitlement, usage, policy, transfer, isolation and authorization separate. Revalidate before reuse after any account, workspace, plan, model or configuration change. Never turn a status code or matching configuration into permission for a conversation.

[B.1R.P](milestones/M0.3B.3B.1R.P.md) and [M8.B.1](milestones/M8.B.1.md) apply that boundary to the personal routes. The owner's confirmation belongs to the readiness record. The registry has no independent switch detector. Its last projection may predate an external change. Stop and discard the previous diagnostic context before switching. After approval, start a fresh inspection against the selected executable. Keep mismatches and unknown identity blocking. No managed observation can populate personal eligibility, and a Google release manifest cannot populate a local runtime observation.

Local ownership is unchanged. Git inspection, settings, Mock history, Markdown vaults, skills, tasks, milestones and handoffs use local records. A switch cannot select or export a project, revive an approval or move native threads. Official website controls, continuous revalidation and scoped native persistence remain future M3 and M8.F work.

The [B.0 investigation](milestones/M0.3B.3B.0.md) adds private comparisons inside the existing diagnostic facade and restricted two-process inspection. Workspace routing, requirements and meter identity can veto consistency. They never provide a new authority. Only categories leave the inspection. No new browser field, permission or launch method exists.

For [B0-01](milestones/M0.3B.3B.0.H1.md), the facade and inspection monitor share a private representation of validated routing policy. Membership lists are order independent. The monitor compares keyed tags over exact settings and relevant origin metadata. Only the facade validates the real launch and enforces the serialized wire policy. Matching observations cannot create a capability or identify a payer.

The offline readiness drill exercises the existing separate replay registry with temporary synthetic data. There is no link from a website session, application SQLite row, configuration flag or inspection report to native approval. A future trusted broker would need an independently protected owner interface, evidence sources and durable state outside both the application database and any disposable guest. Its design needs a separate review.

## Provider contracts and availability

The [shared contracts](../packages/contracts/index.ts) constrain saved settings, conversations and turns to Mock. The [registry](../packages/providers/index.ts) returns Mock enabled, Codex blocked with unverified billing, and Google and Claude planned. Only Mock implements the streaming executor. The [diagnostic worker](../packages/providers/diagnose.ts) projects sanitized observations. A refresh invalidates the provider view, without creating an execution session.

Future adapters belong behind the server. Keep local projects, knowledge, tasks, skills and approvals independent of adapter availability. Normalize only supported common operations, such as correlated deltas, definitive terminal states and cancellation where verified. Preserve provider-specific options, meter scope and limitations. Validate each adapter against fixtures before separately authorized live checks. Treat an ambiguous terminal result as unresolved. Do not synthesize completion, retry or switch providers.

A future management page should derive its display from existing observations and reviewed additions. Show provider, installed version where relevant, availability, safe account and workspace categories, reliable subscription information, models, capabilities, usage, billing, permissions, execution status and reasons for blocks. Offer supported sign-in, sign-out, workspace selection and refresh, including official external flows. Never expose raw account identifiers or authentication material.

| Conceptual display | Meaning for a future client |
| --- | --- |
| DISCONNECTED, AUTHENTICATED, DIAGNOSTICS_AVAILABLE | Distinguish a missing or expired session, a recognized identity and successful inspection |
| ENTITLEMENT_UNVERIFIED, PERMISSIONS_UNVERIFIED | Resolve applicable operational restrictions independently |
| BILLING_UNVERIFIED | Show unknown financial information. Never infer a route, zero cost or approval |
| READY_FOR_AUTHORIZED_USE | Current prerequisites established for a specific action. Still require valid action approval |
| LIMIT_REACHED, UNSUPPORTED | Explain the applicable limit or incompatible client or operation. Offer only verified options |

Derive these conceptual labels from reviewed observation and execution fields. Avoid a second state machine. If installation, authentication, access, quota or compatibility fails, continue serving local projects, knowledge, milestones, offline preparation, authorized records, preferences and Mock. Show the reason when known and offer manual choices without rerouting.

## Provider account boundaries

[M8.P1](milestones/M8.P1.md) adds a private [evidence scope](../packages/providers/readiness.ts) beside the registry. Every refresh invalidates its predecessor. The [contract](../packages/contracts/readiness.ts) has no execution grant. Browser data remains the existing read-only projection plus a statement of policy. Website switching and native persistence are future work.

[M8.A](milestones/M8.A.md) adds an isolated [contract export](../packages/contracts/google.ts) and a [synthetic adapter](../packages/providers/google.ts). A private attempt owns one bounded decoder. Only a matching result and clean finish release validated local deltas. The registry never loads the adapter. Exact resumption is tested with a new synthetic stream and an in-memory handle.

[M8.A.H1](milestones/M8.A.H1.md) binds an adapter to one local conversation at first admission. Two independent sets retain up to 256 turn UUIDs and 256 assistant message UUIDs without eviction. Admission consumes the prior handle. Only clean success in the current evidence generation creates its successor. Every other settlement requires recovery, including a reported failure or cancellation. Switching accounts cannot clear this state. The offline profile has no reconciliation path. Any future restart recovery needs durable attempt and identity records before submission.

- **Local ownership.** The JARVIS project selector and a provider workspace are independent. Switching or signing out must preserve local projects, settings, tasks, milestones, skill editions and Obsidian-compatible knowledge. It must neither migrate those records nor attach them to a provider.
- **Identity and history.** Each adapter must resolve the authenticated account and provider workspace through supported mechanisms. Bind native conversations and thread references to the provider, account and workspace using stable private identifiers. Check that scope on the server for listing, reading, streaming and resumption, including after restart. Hide other scopes and reject stale references. If identity cannot be established, keep native history inaccessible. Plan changes trigger revalidation without reassigning history.
- **Change handling.** Recheck account, workspace, seat, subscription, capabilities, entitlement, permissions, usage limits and funding at sign-in, session refresh, reconnect and before dispatch. Handle external account changes, lost workspace membership and expired sessions. On a switch, sign-out, drift or unverifiable identity, invalidate grants and cached eligibility, detach stale subscriptions, discard late responses from the old context and block queued submissions or retries. Switching back must never revive a prior grant. Refresh model discovery and verify the new context before requesting new authority.
- **Data transfer.** Preserve source restrictions on company projects, notes, prompts, attachments, histories and derived skill outputs. Clear pending provider selections and prepared transfers on a switch. Before any release, verify source policy, destination identity and explicit transfer authorization. Block company-to-personal transfer when permission is missing, unclear or prohibited by policy. Local availability and owner selection alone confer no right to disclose data.
- **Adapter isolation.** The website should initiate only supported provider authentication and show refreshed status. Each adapter enforces its own account scope and spending policy. No raw provider RPC bridge, credential copying, automatic API fallback or unapproved spending.

## Storage and lifecycle

Version 4 validates schema 3 and adds the vault registration and managed filename records inside the startup transaction. [Knowledge architecture](KNOWLEDGE_ARCHITECTURE.md) covers the authenticated POST /api/knowledge route, ephemeral index, metadata and publication protocol.

Use the single Node 24 SQLite stack already used for M0, with separate files and connections. Thirteen tables, six schema versions and explicit prepared statements keep the transaction boundaries visible. No ORM, separate driver or generated migration tool is needed for this schema. Re-evaluate Drizzle as the data model grows. Node 24.11 still labels this API experimental.

- Version 1 uses STRICT tables. Settings is a singleton. Conversations and turns store a provider and unique request IDs. A turn references its conversation. Each ordered message belongs to the matching attempt and conversation. UUIDs are generated locally. Times use UTC ISO strings. No native thread exists to map in M1.
- Version 2 adds theme, reduced-motion and sidebar columns with CHECK constraints after verifying the exact v1 structure. Existing timestamps and Enter behavior are preserved. Fresh installations follow both steps. The migration and record validation share the same transaction. M1 refuses v2 files.
- Version 3 validates the v2 schema before adding projects. A UUID identifies each registration. The canonical folder, private filesystem identity, flags and timestamps have dedicated columns. Strict metadata JSON holds the name, description, type, tags, optional HTTPS coordinate and inert provider/model preferences. The settings singleton owns the active ID and project revision independently of appearance updates. Both active selection and conversation project IDs are nullable foreign keys with ON DELETE SET NULL. General is null. Archive clears active selection and hides retained history. Restore reopens access through selection. Archive and removal reject running project turns. A failed change rolls back its revision too.
- An exclusive SQLite connection prevents another instance from recovering an active turn. Under a transaction the store initializes only an unversioned empty schema. It checks user_version, compares definitions with a fresh reference schema, checks integrity, foreign keys and application records, and reconciles interruptions. Unknown versions and invalid state fail startup. Preserve files for manual recovery. There is no downgrade, automatic backup, encryption or destructive reset.
- Creation and send require distinct request IDs. Reuse is rejected even after restart. Send atomically stores a running turn, user text and an empty assistant message. A partial unique index permits one running attempt per conversation. At most eight are active overall.
- Only Mock implements the stream interface. It echoes fixed text plus the supplied input, split by code points. Each delta is committed before publication. The generator ends once, fails deliberately on `/fail`, or stops on abort. Cancel must name the active turn. Settlement updates all states atomically. Shutdown stops sockets, aborts active work, waits for diagnostics and closes SQLite. A crash leaves partial text and the next launch marks the attempt interrupted without resubmission.
- History is read in sequence order. Startup validates stored histories and the client loads a whole selected conversation. This favors modest personal datasets. Add pagination and incremental startup checks before large imports. Back up the complete data folder with the process stopped. Never restore, replace or migrate the separate native authorization registry from conversation history.

## HTTP and session model

The trusted boundary is the local OS account, installed dependencies, CLI and browser. One instance accepts only `127.0.0.1` and its exact port. Use a private machine and browser profile. This design guards against other sites and host rebinding. Another local process can imitate browser headers or read local data. Cookies are host-scoped across ports. Never forward, proxy or expose this HTTP service on a network.

A direct top-level browser navigation to the root with Fetch Metadata indicating a direct or same-origin document receives a random per-start HttpOnly SameSite=Strict session cookie. There is no URL bootstrap credential. Tabs share the local session until browser cookie expiry or server restart. Enter the printed URL directly or reload to recover. No long-lived browser storage is needed. Other sites, embedded documents and alternative hostnames are refused. Responses use no-store, same-origin resource policy, no framing and a restrictive content security policy. Only bundled assets load. Text is rendered by React without HTML or Markdown evaluation.

Except for minimal health, API callers must present the cookie and `X-Jarvis: 1`. Mutations also require the exact Origin and JSON. No cross-origin opt-in or query parameters. Bodies are limited to 24 KiB, prompts to 4,000 UTF-16 units. Invalid data, denied access, missing records, duplicate attempts, busy state and internal failures yield fixed error codes. Logs contain lifecycle categories and timestamps only.

| Under /api | Contract |
| --- | --- |
| GET health, GET system/status | Minimal liveness, authenticated database readiness and schema |
| GET providers, POST providers/codex/diagnostics | Registry projection, request a read-only refresh with an empty object |
| GET and PATCH settings | Read preferences and timestamps, require Mock and Enter, merge optional validated appearance fields |
| GET projects, GET projects/:id | Registry with revision and activeProjectId, or a single projected record |
| POST projects, PATCH projects/:id | Supply revision plus fields. A PATCH can instead change favorite or archived. |
| POST projects/active | Supply revision and projectId, null for General |
| POST projects/:id/remove | Supply revision and explicit confirm true. Registration metadata only. |
| GET projects/:id/repository | Local status at this registered root, or bounded failure category. No path or command parameters. |
| POST projects/:id/inspect | Read-only JSON query with registry revision and view. Only diff accepts a change handle and side. Only structure accepts an optional folder handle. |
| GET and POST conversations | Recent-first active scope, create with provider mock, requestId and matching projectId (omitted for General) |
| GET conversations/:id | Summary, ordered messages and turns |
| POST conversations/:id/messages | Submit content with a requestId |
| POST conversations/:id/cancel | Cancel by turnId |

The root document includes the validated theme enum and motion boolean as HTML data attributes before CSS loads. No inline script, change to CSP or browser persistence is needed. [Design conventions](DESIGN_SYSTEM.md) cover navigation, labeled activity, presentation and reflow. The worker projects read-only [compatibility](milestones/M0.COMPAT.1.md) separately from diagnostic completeness. Unsupported installation, route veto and validation failure are closed categories. Exceptions, executable paths and raw RPC data stay out of the browser. For an unknown binary even version discovery is withheld.

Project registration is the only browser flow that accepts a local directory. The server rejects nonlocal path syntax, roots, dot segments and symlinks or junctions. It opens the directory to verify access. Duplicate checks cover canonical Windows case and filesystem identity. Refresh checks the registered location again before inspection and discards stale observations. A path is never a provider grant.

The server owns a two-slot inspection coordinator. Registry mutations invalidate in-flight reads and directory handles. Overview, status, diff and history share one [Git isolation boundary](milestones/M4.1.md#git-isolation). Structure uses bounded directory metadata independently of Git. The React view remounts on project or revision change and ignores late completions. Browser contract modules initialize Zod in jitless mode before constructing schemas. No inspection payload enters SQLite, the WebSocket event stream or the provider layer.

The active workspace is shared across tabs. Each registry mutation is conditional on the latest revision and publishes a projects.changed invalidation. The client rejects older snapshots, filters mismatched histories and clears the old conversation state on selection. Only the active scope can list, read, send or cancel a conversation. An obsolete subscription GET with X-Jarvis-Snapshot set to 1 can return JSON null. Direct out-of-scope reads return 404. Socket delivery checks current ownership before publication. Execution receives only the existing Mock input. Folder metadata and contents have no route to a provider.

## Event transport

Only authenticated exact-origin upgrades to `/events` are allowed. Up to 16 connections each have one replaceable subscription. Send a JSON object with type `subscribe` and conversationId (UUID or null). Only this operation is supported. The server validates text frames, rejects binary and invalid input, caps inbound payloads at 1 KiB and drops slow clients past a 64 KiB output threshold. A ping cycle detects disconnected peers.

After `subscribed`, read the current snapshot. Server-wide provider and conversation catalog invalidations carry no message text. Only subscribers to that conversation receive turn and message frames. M1 adapts M0's lifecycle vocabulary. Its synthetic Codex transport, provider thread links and execution permits remain isolated in M0.

| M0 concept | M1 signal or behavior |
| --- | --- |
| Conversation creation and resume | conversation.created and conversation.updated, replay saved state on selection |
| Turn start, item start | turn.started carries internal conversation, turn and assistant message IDs |
| Text and item completion | message.delta includes a UTF-16 offset, message.completed precedes turn.completed |
| Interrupted or failed terminal | turn.cancelled or turn.failed, interrupted after crash is visible in history |
| Provider availability | providers.changed prompts a fresh registry read |

Apply contiguous matching deltas only. Duplicate chunks are harmless. A gap, terminal event or reconnection prompts reconciliation from committed state. Never resend a prompt on reconnect. Snapshots are coalesced and stale socket generations discarded. Controls require readiness for the current subscription key. An overlapping snapshot keeps the latest locally acknowledged settings if a save completed during the read. Subsequent fresh reads remain authoritative.

The [provider strategy](PROVIDER_STRATEGY.md) describes the remaining native requirements. M3 must establish permission, thread association, route, tool policy and recovery. Report available usage without requiring full billing visibility.
