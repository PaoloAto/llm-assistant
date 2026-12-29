# JARVIS vision

[Skills](SKILLS_ARCHITECTURE.md) make the manual development loop reusable. Prepare a brief locally, review evidence, transfer it explicitly and bring back actual findings for correction. Accepted M6 preparation feeds the [M7 task workspace](TASKS_ARCHITECTURE.md) through explicit links. Owners track actual work and review decisions. Automation and provider execution remain separate future capabilities.

[Accepted M5 and M5.H1](KNOWLEDGE_ARCHITECTURE.md) keep personal knowledge and project memory in portable Markdown. The owner chooses each source. Transfers must also satisfy source restrictions and destination policy.

JARVIS is a single-user, local-first personal assistant and development command center for work across repositories, languages and tools. A developer should be able to analyze a project, refine a requirement with a planning assistant, approve a milestone, monitor implementation, verify changes, request an independent audit and carry the evidence into the next session. Project history should survive a change of AI provider.

JARVIS must remain useful without a connected provider. A change of provider, account, employer or plan must leave local projects, settings, requirements, tasks, milestones, skills, workflows, authorized records and notes intact. Provider-native history stays with its original provider, account and workspace. The [two development tracks](ROADMAP.md#development-tracks) let local features progress while a provider is blocked.

Mock supports offline demonstrations, development and regression testing. The goal is genuine, supervised AI conversations and development work through supported interfaces. Where verified, let the owner select models and reasoning, stream answers, manage context, resume or cancel conversations, plan work, inspect repositories, analyze and debug code, approve edits and tests, run reviewed workflows and monitor usage. Report actual progress, completion, failure and recovery. Never imply native IDE parity or show a simulated result as provider evidence.

## Product direction

1. Reusable, versioned skills capture repeatable work and declare required permissions. The application must enforce permissions independently of skill text.
2. Future automations require separate schedule and action approval. Respect time zones, budgets, missed runs and duplicate prevention. Retry only under an approved policy where the prior outcome is known.
3. Portable Markdown memory separates raw sources, curated knowledge and generated outputs. Keep personal preferences, project decisions and operational history distinct. Record provenance, timestamps and commits, and flag stale context.
4. A customizable dashboard shows provider, agent state, projects, tasks, usage, terminal output and approvals. An optional animated core should reflect real activity. Support focused work and reduced motion.
5. Voice interaction adds local recognition where practical, spoken responses and explicit confirmation for consequential actions.
6. Provider routing starts with manual selection. Future recommendations must respect capabilities, project permissions, usage and user preferences.

## Permanent product requirements

- One person controls local repositories, permissions, providers, projects and personal data. Prefer free local infrastructure. No mandatory hosting, multi-tenant accounts, payment processor or external knowledge service.
- Target **NT$0 in additional mandatory monthly subscriptions for JARVIS**. Prefer existing eligible personal or managed subscriptions and local open-source infrastructure. Verify each interface, permission and charge source independently. Never infer entitlement from a plan label or incur additional costs automatically. See [provider policy](PROVIDER_STRATEGY.md).
- [M1](milestones/M1.md) starts the available application in one terminal. Install once with `pnpm install`. Run `pnpm dev` for every launch. Start the local backend, migrate SQLite, open the React website and restore settings, authorized histories, projects, task boards, skills and the configured vault. Discover available provider status without inference, purchases or grants. A provider may require a separate official sign-in. Future activities must pass fresh authorization checks before resuming.
- Preserve consumed authorization identities across restarts. Restoring history must never restore an execution capability or replenish spent attempts.
- Central monitoring must reflect real events. Show live conversation output, agents, projects, milestones, task progress, logs, approvals, usage, schedules, notifications, errors, results and recovery actions. Never animate fabricated progress.
- Keep personal memory in local **Obsidian-compatible Markdown** without mandatory Sync, Publish or a paid vector store. Future uses include an inbox, personal profile, goals and routines, project requirements and architecture, audits, decisions, issues, handoffs, curated summaries, research, learning, skills, workflows, daily and weekly reports, travel, fitness and archives. Keep original sources, curated notes and generated material separate. Track provenance, timestamps, sources, commits and stale entries. Index and retrieve only authorized context. Verify generated summaries, scope transfers to the task and require controlled edits. A note cannot grant permission.
- SQLite holds operational records such as settings, registrations, Mock conversations, tasks, skills and rehearsal history. Markdown remains portable outside it. Preserve boundaries among personal notes, restricted project sources, generated outputs, provider histories and application records. Future approvals and schedules need separately reviewed storage. The offline M0 authorization registry stays separate.
- Scheduled and event-triggered workflows must have permissions, time zones, budgets, duplicate and missed-run handling, retry limits, notifications, failure reports and history. Local scheduling requires a running host and services. Example workflows include repository reviews, tests, knowledge updates, personal briefings, calendar reminders, travel alerts and training summaries. Each integration needs independent authorization.

## Proposed architecture

The React client uses an authenticated loopback session with the Fastify backend. [Architecture](ARCHITECTURE.md#provider-account-boundaries) separates provider identity from local project selection. The backend validates operations, scopes state and sends events to the browser. Local software can still transmit data to remote providers. Show the destination and exact permitted context before transfer.

Prioritize Codex through the official App Server, then evaluate Gemini through the [proposed Antigravity interface](milestones/M8.0.md#9-recommended-interface), then optional Claude. Keep reviewed manual handoff available where automation is unverified. Each adapter must discover its own capabilities and enforce its own permissions and funding policy. Official sign-in and supported workspace switching should eventually be manageable from JARVIS. No automatic account, model, provider or paid API substitution.

## Planned skills

- DEV-01–15 cover onboarding, architecture, planning, implementation, independent audit, fixes, refactoring, tests, docs, database and Git review, handoff, quality, release and context refresh.
- UI-01–10 cover design systems, UX audits, references, direction, responsive layout, accessibility, consistency, animation, browser validation and performance.
- PM-01–07 cover daily and weekly reports, milestones, backlog, technical debt, dependencies and cross-repository impact.

- Personal assistant skills will cover daily briefings, reminders, travel research, personal knowledge, learning, fitness summaries and approved recurring workflows.

The [accepted Skills library](SKILLS_ARCHITECTURE.md) supports offline preparation. A future skill may add reviewed scripts under separate authorization. Skill text and user-installed skills never grant execution authority. See [current state](CURRENT_STATE.md).
