# JARVIS roadmap

The owner approved separate provider integration and application feature tracks. [M0.3B.3 Stage A](milestones/M0.3B.3A.md), [M1](milestones/M1.md) and [M2.H1](milestones/M2.md) are independently accepted for scope. M2-02 is closed. M0 remains incomplete. The target remains NT$0 in additional mandatory monthly subscriptions, with ordinary account usage governed by M8.P1. M4.0 precedes M3 so local project organization can proceed independently of native execution.

## Development tracks

**Track A · Provider integration** covers Codex feasibility, official authentication, portability, capability contracts, diagnostics, entitlement, isolation, authorization and actual provider behavior. Gemini and Antigravity have a separate path. Claude remains optional.

**Track B · Application features** covers the website, projects, knowledge, tasks, skills, offline preparation, interface and monitoring improvements, approved activity management, recovery and personal productivity. It can progress with Mock and local fixtures while external access is blocked.

Milestone numbers organize scope. Follow the dependencies of the specific behavior. Every milestone requires explicit authorization, validation and independent acceptance. No roadmap entry grants execution, data transfer, deployment or scheduling permission.

| Dependency | What the work needs |
| --- | --- |
| INDEPENDENT_OFFLINE | Public feasibility research or local work without authenticated provider activity. Fixtures establish local behavior only |
| REQUIRES_PROVIDER_CONTRACT | A documented integration surface, version assumptions and representative contract tests before implementing adapter behavior |
| REQUIRES_SUPPORTED_AUTHENTICATION | Official identity and workspace handling. Read-only inspection requires an allowed method, compatible client and approved context. Activation requires its own approval |
| REQUIRES_VERIFIED_ENTITLEMENT | Effective model, operation, purpose, organization and data permissions on the selected account-native route. Optional billing metadata may remain unknown |
| REQUIRES_EXECUTION_APPROVAL | Fresh authority for the exact action and destination. Consequential or scheduled actions need explicit scope, limits and timing even when local |
| REQUIRES_COMPLETED_LIVE_VALIDATION | Acceptance of real provider behavior requires observed results on the approved route. Mock and fixtures cannot establish it |

Treat each applicable requirement as cumulative. Offline design may precede an external decision. Never promote offline evidence into permission. Discovery cannot activate a session, and activation cannot authorize inference. A conversation grant cannot authorize repository writes or recurring actions.

**Priority.** [Personal Codex readiness](milestones/M0.3B.3B.1R.P.md) comes first. Continue [Google preparation on Windows 10](milestones/M8.B.1.md) independently. Both records await review. The owner deferred provider reads and Google installation. Only Mock can execute. Track B may separately investigate [JOINT-AUD-01 through JOINT-AUD-03](milestones/M0.3B.3B.1R.P.md#reliability-backlog) without changing safety thresholds or trust checks.

## Account portability across milestones

The [provider strategy](PROVIDER_STRATEGY.md#account-and-subscription-portability) and [architecture](ARCHITECTURE.md#provider-account-boundaries) apply to all future adapters. Keep account, workspace, plan, model and funding choices replaceable. Verify that switching between managed and personal access preserves local projects, settings, tasks, skills and knowledge while separating native histories. Test external plan changes, sign-out, stale tabs, restart and switching back. Old grants must stay invalid. Reject unauthorized company data transfers and paid fallback.

## V0.1 · Functional Codex web application

| Stage | Objective and acceptance |
| --- | --- |
| [M0](milestones/M0.md) | Validate environment, authentication, usage, models, streaming, resumption, interruption, approvals and temporary repository execution before deciding feasibility. |
| [M1](milestones/M1.md) | Accepted. Retain strict TypeScript workspace, React, Fastify, authenticated local sessions, SQLite migrations, shared contracts, WebSockets, mock provider, configuration, logging and automated checks. Preserve the Mock round trip. Mandatory acceptance requires one `pnpm dev` after `pnpm install` to start all available components, migrations and the authenticated local website in one terminal. See [startup and restoration](VISION.md#permanent-product-requirements). |
| [M2](milestones/M2.md) | Accepted including M2.H1. Preserve the approved design including the shell, navigation, dashboard, components, typography, themes, responsive layout, settings, agent states and reduced motion. |
| [M0.COMPAT.1](milestones/M0.COMPAT.1.md) | Accepted for version-bound read-only diagnostics. M2-02 closed. |
| [M0.COMPAT.1.H1](milestones/M0.COMPAT.1.H1.md) | Independently accepted. COMPAT-01 closed. Stale evidence revokes diagnostic access. |
| [M0.3B.3 Stage B.0](milestones/M0.3B.3B.0.md) | Independently accepted for offline engineering. Rehearsed single-use authorization, durable debits and native protocol changes. Zero live submissions. |
| [M0.3B.3 Stage B.0.H1](milestones/M0.3B.3B.0.H1.md) | Independently accepted for route continuity. Preserve vetoes. |
| [M0.3B.3 Stage B.1](milestones/M0.3B.3B.1.md) | Historical included-only review. M8.P1 supersedes the financial assurance requirements. |
| [M0.3B.3 Stage B.1.H1](milestones/M0.3B.3B.1.H1.md) | Independently accepted at `d4cf64a`. Separate owner intent from verified assignment, organization permission and funding. Define portability and independent tracks. Codex remains blocked. |
| [M8.P1](milestones/M8.P1.md) | Track A. Independently accepted account-native policy and non-operational assessment at `624e238`. |
| [M0.3B.3 Stage B.1R](milestones/M0.3B.3B.1R.md) | Track A. Outcome B accepted on 2027-01-02 at `8eba814`. Managed diagnostics only. No permission transfers. |
| [M0.3B.3 Stage B.1R.P](milestones/M0.3B.3B.1R.P.md) | Track A. Owner confirmed personal CLI selection. Diagnostic pin verified. Await separate read approval and establish personal identity, route, permission and usage before B.2. |
| Proposed Stage B.2 | Verify effective isolation and cleanup after permission and route review. Separate authorization required. |
| Proposed Stage B.3 | Verify independently protected authorization and durable accounting after B.2 review and separate approval. Unauthorized. |
| M0.3B.3 Stage B | Blocked pending independent acceptance of prerequisites and explicit owner approval. Limit the experiment to two submissions with the approved model, workspace, spend and tool controls. Verify durable single use, restart, resumption, exact recall, terminal completion, usage and cleanup. |
| M3 | Track A. Offline design can use the accepted contract. Production Codex requires successful live Stage B, applicable M0 safety and recovery checks, and separate approval. Support website-managed account and workspace switching through official Codex authentication. Show the active account, workspace, capabilities, billing and execution status. Revalidate entitlements, permissions and billing after changes and revoke stale authority. Isolate native threads by account and workspace. Support model and effort selection, persistent thread identity, streaming, cancellation, resumption, permission enforcement, usage monitoring and recovery. Verify genuine progress and an authorized development task from the browser. |

## V0.5 · Personal development command center

| Stage | Objective and acceptance |
| --- | --- |
| [M4.0](milestones/M4.0.md) | Independently accepted for functional scope. Register local roots, inspect read-only Git status and restore the active workspace and project-specific Mock histories. |
| [M4.1](milestones/M4.1.md) | Functionally accepted with the Linux audit limitation recorded in M5. Preserve M4-AUD-01 and M4-AUD-02 fixes, local changes, explicit diff previews, local branches, bounded history, directory expansion and stale-result rejection. |
| [M5](milestones/M5.md) | Functional scope accepted. Local Markdown vault, search, editing, project memory and portable handoffs. |
| [M5.H1](milestones/M5.H1.md) | Independently accepted for declared scope conflicts and final context freshness. |
| [M6](milestones/M6.md) | Independently accepted. Eight versioned skills, four reviewed workflows, custom definitions, favorites, offline rehearsal, explicit release and sanitized history. |
| [M7](milestones/M7.md) | Independently accepted with M7.H1. Scoped Kanban, task dependencies, milestone gates, immutable recipe pins, owner-reported evidence, decisions and progress persist across restarts. |
| [M7.H1](milestones/M7.H1.md) | Independently accepted at `0cbba965aa55f9c25c90cf90f7561200c2ea155d`. Validate lifecycle, proof and decisions before startup and repeat readiness checks in the write transaction. |
| [M8.0](milestones/M8.0.md) | Track A · INDEPENDENT_OFFLINE. Outcome B. Feasibility baseline for M8.A. Account identity, effective route and isolation require separate validation. |

## Future work

The following Google stages share the [M8.0 validation plan](milestones/M8.0.md#17-controlled-validation-plan) as amended by [M8.P1](milestones/M8.P1.md). Unstarted stages require separate approval.

| Stage | Track and useful independent work | Dependencies for integration and acceptance |
| --- | --- | --- |
| [M8.A · Offline Google adapter](milestones/M8.A.md) | A · Accepted with H1 for synthetic behavior | No launcher or provider access |
| [M8.A.H1 · Conversation integrity](milestones/M8.A.H1.md) | A · Independently accepted at `994c5d2`. M8-A-01 and M8-A-02 closed | Bounded in-memory accounting only |
| [M8.B · Runtime and account observations](milestones/M8.B.md) | A · Outcome C accepted on 2027-01-02 at `8eba814`. No CLI detected | No account evidence |
| [M8.B.1 · Windows 10 runtime readiness](milestones/M8.B.1.md) | A · Keep current host for preparation. Official CLI available for Windows. Installation deferred | Verify an approved artifact, interface and status semantics before separately authorized account checks. No supported terminal sandbox here |
| M8.C · Account-native route | A · Validate permission and usage behavior | Confirm intended route and honor provider restrictions |
| M8.D · Isolation and lifecycle | A · Verify effective containment, cancellation, cleanup and durable attempt accounting before relying on restart recovery | Supported host and effective process review. Current Windows 10 host lacks the required terminal sandbox |
| M8.E · Controlled real conversations | A · Explicit bounded approval | Accepted B–D evidence and verified association |
| M8.F · Production Google integration | A · Website, scoped history and durable identity and recovery checks | Accepted live behavior and separate approval |
| M9 · Provider-assisted development | B + A · Prepare tasks, scope project context, compare eligible providers and track handoffs, implementation, audits and evidence with M5–M7 | Require a validated adapter for each live operation. Confirm transfer and action scope. Verify progress, isolation, worktree conflicts and review outcomes before accepting coordinated work |
| M10 · Scheduling and approved automation | B · Local schedules, time zones, missed and duplicate run handling, previews, status, limits, failures and notifications can be tested offline | Approve each activity, trigger, budget, retry policy and permission scope. Recheck at run time. Provider jobs additionally require a validated adapter and current authority |
| M11 · Reliability and recovery | B · Local backup, restore, interrupted work, integrity, compatibility, performance and release checks can proceed independently | Never restore spent authority. Reconnection and provider recovery claims need live validation on each relevant route |
| M12 · Voice interaction | B + A · Investigate local recognition and synthesis. Test push-to-talk and editable transcripts locally | Authorize microphone access. Provider conversation needs a verified adapter and transfer consent. Confirm consequential actions explicitly |
| M13 · Optional Claude | A · Independently review official interfaces, authentication, models, subscription versus API costs, limits and permissions | Require a supported contract, independent adapter and behavior tests. Verify entitlement, approval and observed conversation behavior before live acceptance |
| M14 · Intelligent selection | B + A · Explain recommendations using preferences, capabilities, current usage, context and skills. Test unavailable and stale inputs offline | Live recommendations need current authorized evidence. Never silently substitute a provider, account, model or billing route |
| M15 · Personal assistant | B + A · Local briefings, knowledge, learning, goals, travel, fitness organization, documents and productivity planning | Calendar, reminders, research, external services and consequential actions need scoped access and approval. Apply scheduling and provider requirements only where used |
