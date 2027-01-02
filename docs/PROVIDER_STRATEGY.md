# Provider strategy

M7 assignments, task statuses and reviewer names are owner-entered planning metadata. Choosing Codex, Antigravity or Claude never selects an account, changes routing, verifies eligibility, issues a grant or starts work. Manual transfer remains outside the app.

[Offline preparation](SKILLS_ARCHITECTURE.md) has no provider adapter. The intended recipient in a handoff is descriptive. A declaration, completed review, clipboard action or download cannot issue a grant, validate routing, establish a payer or authorize Stage B or M3.

[Knowledge](KNOWLEDGE_ARCHITECTURE.md) has no provider dependency. A local export grants no permission to submit a prompt. A future adapter needs independent authorization, provider-specific limits and explicit transfer consent.

Use the official Codex App Server first. Preserve Codex-managed sign-in, refresh, sandbox and approvals. Do not silently substitute API authentication or another provider. Future Antigravity and Claude integrations require independent capability, permission and billing reviews.

## Permanent cost policy

Prioritize Codex with verified eligible personal or managed access, then Antigravity and Gemini with independently verified access. Claude Code remains optional and lowest priority. Access to Claude through another provider does not confer a Claude Code subscription. Evaluate each official interface and usage policy independently. A personal subscription and the active workspace may differ.

Target NT$0 in additional mandatory monthly subscriptions for JARVIS. The owner accepts normal consumption of the selected account's allowance and credits under its existing provider preferences, when authorized. Optional financial details can remain unknown. JARVIS cannot buy credits, enable billing, change plans, bypass limits or silently select a paid API or different account. Pause on denial or exhaustion.

[The read-only native adapter](milestones/M0.3B.2.md) cannot execute model turns. A configured provider, available usage and successful sign-in are separate observations. No authoritative mapping of all relevant meters or strong workspace identifier was verified for the candidate experiment.

## Account and subscription portability

JARVIS must work across supported personal and managed workspaces. No company, workspace, subscription tier, model or payer is a permanent default. A model fixed for one reviewed experiment applies only to that experiment. Recheck eligibility for the selected model and settings on each new provider context.

Future website controls should let the owner select a provider and initiate its official sign-in, sign-out or workspace selection. If the provider requires an external client, guide the owner there and refresh the resulting identity. Leave credential handling and renewal with the provider. Rediscover model options, subscription capabilities, usage limits and effective permissions after changes, expiry and reconnect. Do not hardcode limits. Display the active account and workspace safely, distinguish observed capabilities from verified rights and block execution on missing evidence.

Account, workspace, seat, plan, model, permission, route, configuration or billing-context changes invalidate prior execution authority. Reassess restrictions and current observations, then require fresh authorization. Preserve [local ownership and scoped history](ARCHITECTURE.md#provider-account-boundaries).

Codex, Gemini through Antigravity and Claude each need an independent adapter and separate authentication, capability, metering and authorization evidence. No subscription, credit balance or permission transfers between adapters. These are future acceptance requirements. B.1 introduces no switching or execution controls.

## Capability review

Use one assessment per provider, external interface, version and authenticated context. A provider's native application may offer features its supported interface does not expose. Record the supporting source, restrictions, date and validation method with each assessment. Refresh on relevant changes. Keep provider-specific extensions separate from shared [contracts](ARCHITECTURE.md#provider-contracts-and-availability).

| Classification | Decision |
| --- | --- |
| SUPPORTED | Evidence covers this operation on the selected interface |
| SUPPORTED_WITH_RESTRICTIONS | Surface the precise version, scope, seat or other constraint |
| UNSUPPORTED | Exclude the operation on this interface |
| UNKNOWN | Missing or stale evidence. Keep the action unavailable |
| REQUIRES_MANUAL_HANDOFF | The user reviews and transfers allowed material outside JARVIS |
| REQUIRES_SEPARATE_AUTHORIZATION | Keep the action blocked pending its own approval and prerequisites |

The following assessment concerns JARVIS today. An authorization requirement says nothing about whether a provider will ultimately support the operation.

| Capability | Current assessment |
| --- | --- |
| Mock conversation, simulated streaming, cancellation and local history | SUPPORTED for offline use |
| Codex discovery, sign-in observation, visible models and ordinary usage indicators | SUPPORTED_WITH_RESTRICTIONS on accepted diagnostic profiles |
| Provider account switching, native thread management or paid API fallback in the shipped website | UNSUPPORTED. Switching is planned. Paid fallback remains prohibited |
| Real answers, streaming, model and effort selection, context management, resumption, cancellation and terminal events | REQUIRES_SEPARATE_AUTHORIZATION for Codex validation. Live behavior remains unverified |
| Provider planning, analysis, debugging, repository inspection, file writes, test runs and workflow execution | REQUIRES_SEPARATE_AUTHORIZATION per operation, project and destination. Existing local Git inspection is independent |
| Reviewed skill preparation passed to an outside client | REQUIRES_MANUAL_HANDOFF subject to source policy. Returned results remain reported evidence |
| Exact provider charges, comprehensive meters or effective tool restrictions | UNKNOWN until independently established |
| Google and Claude execution in JARVIS | UNSUPPORTED today. Google has a [documented capability assessment](milestones/M8.0.md#8-capability-matrix) with local behavior UNKNOWN. Claude awaits independent review |

## Independent provider paths

1. **Codex.** Preserve diagnostic pins and route continuity under the [revised activation sequence](milestones/M8.P1.md#shortest-codex-path). Accepted [B.1R](milestones/M0.3B.3B.1R.md) covers managed access only. [B.1R.P](milestones/M0.3B.3B.1R.P.md) targets the owner-confirmed personal selection. Local version verified, authenticated reads deferred. Require fresh private scope, rights, configuration, upstream route, model options and usage evidence before advancing.
2. **Gemini and Antigravity.** [M8.0](milestones/M8.0.md) identifies the official unmodified CLI. Verify identity, model eligibility, account-native route, permission and isolation. Reported Pro access proves no individual entitlement. SDK, API and Cloud routes remain separate. No raw inference proxy or credential reuse. [M8.A](milestones/M8.A.md) covers synthetic behavior only. [M8.A.H1](milestones/M8.A.H1.md) consumes each turn and message ID once. Only clean success permits continuation. A refresh cannot resolve an uncertain submission. Accepted [M8.B](milestones/M8.B.md) and the [M8.B.1 inventory](milestones/M8.B.1.md) found no CLI. Keep Windows 10 for preparation. Installation is deferred. Verify actual release, personal association and route independently. The Windows terminal sandbox is unavailable here. No uncontained execution.
3. **Claude.** Optional M13 must independently assess official interfaces, account selection and authentication, subscription rights versus developer API billing, model access, limits, tools, permissions, conversation semantics and restrictions. Require independent contract and behavior tests.

Never use hidden endpoints, replay captured authentication material or bypass provider controls. Explain the unavailable feature and offer only permitted alternatives. Recommendations must honor current entitlements and owner preferences. Switching requires a deliberate choice and revalidation.

## Current billing decision

[M8.P1](milestones/M8.P1.md) supersedes the included-only proposal in [B.1.H1](milestones/M0.3B.3B.1.H1.md). Details of credits and overages are informational. Workspace, purpose and disclosure restrictions remain binding. The old experiment cannot issue authority.

Keep the existing local App Server path. [OpenAI's guidance](https://developers.openai.com/codex/app-server/) limits continued App Server authentication to local or open-source use and excludes commercial or hosted services. A [separate sign-in integration](https://developers.openai.com/siwc/quickstart) would need an eligibility, authorization and route review. Its app-specific controls cannot be assumed here.

## Evidence boundaries

| Observation | What it establishes | What remains open |
| --- | --- | --- |
| ChatGPT account and plan label | The account method reported to this server | Seat entitlement, workspace terms and charge source for a turn |
| Provider selection and provenance | Resolved configuration and contributing layer | Who installed a route, ultimate destination and financial responsibility |
| OpenAI authentication requested by a provider | The configured provider supports the OpenAI auth mechanism | Whether provider credentials or downstream billing apply |
| Visible model and ordinary usage allowed | Discovery and a current usage signal | Model-specific availability, included usage or zero additional spend |
| Credit, reset and spending flags | Partial point-in-time controls | Contracted rates, shared pools, recharge, overage and gateway charges |

The [authentication guide](https://developers.openai.com/codex/auth/) distinguishes ChatGPT sign-in from API-key pricing. Provider-specific env_key or bearer settings can take precedence. Never copy credentials to resolve an ambiguity. A custom provider may legitimately delegate authentication. Its name and host alone do not establish trust.

[Codex pricing](https://developers.openai.com/codex/pricing/) describes included allowances, purchased credits and usage-based arrangements. Workspace members can share a credit pool. [Flexible pricing guidance](https://help.openai.com/en/articles/11487671-flexible-pricing-for-the-enterprise-edu-and-business-plans) explains the difference between member limits and workspace billing. Alerts alone do not cap spending.

## Selection and effective routing

[M0.COMPAT.1](milestones/M0.COMPAT.1.md) adds exact diagnostic binary and schema profiles. A standard provider, permitted route and a positive managed sign-in observation are prerequisites for catalog and usage reads. The worker blocks unknown installations and environment overrides. JARVIS never selects a different account, client or provider to recover from a veto. The historical execution evidence comparison remains fixed at 0.179.0. Neither diagnostic profile grants an execution capability.

[COMPAT-01](milestones/M0.COMPAT.1.H1.md) binds those reads to one validated connection. A reported user ID is required for continuity. The worker checks policy independently and clears restricted results on invalidation. Refreshing configuration, requirements or account evidence suspends protected reads. Conflicting, malformed or failed evidence requires a new inspection. A matching identity within one connection cannot establish the intended workspace or its billing terms.

[Stage B.0](milestones/M0.3B.3B.0.md) treats experimental workspace routing and optional usage account IDs as private consistency checks only. A conflict blocks trust even when display labels match. Absence cannot establish the workspace. The [billing evidence matrix](milestones/M0.3B.3B.0.md#billing-evidence) separates catalog selection, applicable allowance, account policy and actual spending controls. Rehearsal data cannot satisfy any live gate.

Account and routing probes use the same layer-aware classifier. STANDARD_OPENAI identifies the selected built-in provider. An official ChatGPT service hostname with unknown origin can be an effective default. It cannot verify the upstream, establish entitlement or clear an execution gate. Check overrideDetected, policy restrictions, filtering and origins separately. A custom definition under the built-in name needs review. The [offline conversation engine](milestones/M0.3A.md) supports synthetic transports and a private [M0.3B.1 rehearsal](milestones/M0.3B.md) using local Node peers. No decision here authorizes a native turn.

## Private verification before any live test

Apply the [gate reconciliation](milestones/M8.P1.md#gate-reconciliation) to the historical administrator checklist. Preserve dated evidence. Verify the effective route, including intermediaries and overrides. Readback cannot establish isolation. A local timeout cannot establish remote cancellation.

## M1 application boundary

Only Mock has a streaming executor. Codex metadata is projected by a worker that calls the M0 diagnostic facade. The website receives detection, supported version, sign-in classification, plan label, selection category, visible model count and ordinary usage where observed. Missing evidence stays unknown. A managed workspace label can differ from a personal subscription. Selection alone cannot establish the actual route, specific model access or cost.

Stage A is independently accepted. Only separate approval could permit Stage B with durable accounting for at most two submissions, no retries, native restart and exact recall. M3 needs its own production review even if Stage B succeeds. No M1 preference, record, browser action or provider response can supply that authority.
