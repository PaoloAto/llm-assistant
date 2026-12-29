# Provider strategy

M7 assignments, task statuses and reviewer names are owner-entered planning metadata. Choosing Codex, Antigravity or Claude never selects an account, changes routing, verifies eligibility, issues a grant or starts work. Manual transfer remains outside the app.

[Offline preparation](SKILLS_ARCHITECTURE.md) has no provider adapter. The intended recipient in a handoff is descriptive. A declaration, completed review, clipboard action or download cannot issue a grant, validate routing, establish a payer or authorize Stage B or M3.

[Knowledge](KNOWLEDGE_ARCHITECTURE.md) has no provider dependency. A local export grants no permission to submit a prompt. A future adapter needs independent authorization, provider-specific limits and explicit transfer consent.

Use the official Codex App Server first. Preserve Codex-managed sign-in, refresh, sandbox and approvals. Do not silently substitute API authentication or another provider. Future Antigravity and Claude integrations require independent capability, permission and billing reviews.

## Permanent cost policy

Prioritize Codex with verified eligible personal or managed access, then Antigravity and Gemini with independently verified access. Claude Code remains optional and lowest priority. Access to Claude through another provider does not confer a Claude Code subscription. Evaluate each official interface and usage policy independently. A personal subscription and the active workspace may differ.

Target NT$0 additional monthly subscriptions. Never automatically purchase credits, change plans, enable usage billing, accelerate service, substitute API keys, change providers or retry a costly operation. On exhaustion pause, explain the limit, show reset information where available and suggest permitted alternatives. Resume only under explicit approved policy.

[The read-only native adapter](milestones/M0.3B.2.md) cannot execute model turns. A configured provider, available usage and successful sign-in are separate observations. No authoritative mapping of all relevant meters or strong workspace identifier was verified for the candidate experiment.

## Account and subscription portability

JARVIS must work across supported personal and managed workspaces. No company, workspace, subscription tier, model or payer is a permanent default. A model fixed for one reviewed experiment applies only to that experiment. Recheck eligibility for the selected model and settings on each new provider context.

Future website controls should let the owner select a provider and initiate its official sign-in or workspace selection. If the provider requires an external client, guide the owner there and refresh the resulting identity. Leave credentials and refresh with the provider. Display the active account and workspace safely, distinguish observed capabilities from verified rights and block execution on missing evidence.

A change of account, workspace, seat, plan, permission, route or funding terms invalidates prior execution authority. Require fresh entitlement, allowance, billing and permission checks and a new authorization. Never switch automatically to personal access, another provider or a paid API. Keep local records available offline. Protect company material across account changes using the [provider boundaries](ARCHITECTURE.md#provider-account-boundaries).

Codex, Gemini through Antigravity and Claude each need an independent adapter and separate authentication, capability, metering and authorization evidence. No subscription, credit balance or permission transfers between adapters. These are future acceptance requirements. B.1 introduces no switching or execution controls.

## Current billing decision

[Stage B.1](milestones/M0.3B.3B.1.md#evidence-matrix) records the owner's confirmation of the intended account, workspace, seat category and payer for ordinary Codex. The owner and administrator must still verify the effective rights and spending controls. Use the [owner checklist](milestones/M0.3B.3B.1.md#owner-checklist) before considering isolation. Matching restricted processes and available ordinary usage do not bind a future request to included funding. Require affirmative coverage of the exact model, reasoning and tier and a hard stop before any personal or pooled credit, reload, metered usage, overage or downstream charge.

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

Start with the [B.0.H1 billing gates and owner checklist](milestones/M0.3B.3B.0.H1.md#owner-checklist). The following details supplement the [Stage A policy](milestones/M0.3B.3A.md#private-owner-checklist). A local timeout cannot guarantee that remote work or charging ended.

1. In the ordinary Codex client check the signed-in workspace, provider, selected profile and any launch overrides. Use the CLI status view where available. From the same shell and checkout run `pnpm probe:routing`. Compare categories and the filter report privately. Resolve differences with the environment owner. A matching category alone does not establish endpoint equality.
2. Have the owner of any intermediary confirm its operator, intended upstream, authentication and billing arrangement. Ask whether the ordinary client and the filtered App Server use the same authorized route. Do not share URLs, headers, config files or credentials. If this cannot be established, keep execution blocked.
3. Open the [Codex usage dashboard](https://chatgpt.com/codex/settings/usage) in the same workspace. Check remaining allowance, reset, seat and intended model or speed tier. For Business, a workspace owner can review Workspace settings → Billing. For managed Enterprise or Edu plans check Admin Console → Billing → Plan and Usage limits where available. Confirm whether shared credits, additional usage, automatic recharge or contracted overages could apply. View only.
4. Ask the workspace owner to confirm the intended model and native App Server access are permitted and covered by remaining included usage. Confirm that this experiment cannot draw on shared or purchased credits, additional usage, API billing, recharge or overages. If you lack the relevant controls, ask the owner privately. Share only confirmations or unresolved items.
5. Review [the Stage B procedure](milestones/M0.3B.3A.md#future-stage-b-procedure) for the proposed two-submission scenario and deadlines. A model's catalog tier can be null while the configured tier explicitly selects default speed. The per-turn request must specify standard speed. Require affirmative isolation evidence and separate permission after the exact scope and uncapped output limitation are understood. No live grant is issued by diagnostics or by the offline rehearsal.

The restricted launch is inspected with `pnpm probe:activation`. It retains the existing Codex home and authentication. Individual configuration fields are reported separately from enforcement. The original meter requirement remains in force. An alternative based on independent evidence of a hard denial of additional spending is documented for review only.

## M1 application boundary

Only Mock has a streaming executor. Codex metadata is projected by a worker that calls the M0 diagnostic facade. The website receives detection, supported version, sign-in classification, plan label, selection category, visible model count and ordinary usage where observed. Missing evidence stays unknown. A managed workspace label can differ from a personal subscription. Selection alone cannot establish the actual route, specific model access or cost.

Stage A is independently accepted. The [private owner checklist](milestones/M0.3B.3A.md#private-owner-checklist) remains mandatory for any future live decision. Verify the intended account and workspace, model and meter coverage, included usage and no additional spend including credits or overages. Independently verify practical isolation and trusted grant issuance. Only separate approval could permit Stage B with durable accounting for at most two submissions, no retries, native restart and exact recall. M3 needs its own production review even if Stage B succeeds. No M1 preference, record, browser action or provider response can supply that authority.
