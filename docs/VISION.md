# JARVIS vision

[Skills](SKILLS_ARCHITECTURE.md) make the manual development loop reusable. Prepare a brief locally, review evidence, transfer it explicitly and bring back actual findings for correction. Accepted M6 preparation feeds the [M7 task workspace](TASKS_ARCHITECTURE.md) through explicit links. Owners track actual work and review decisions. Automation and provider execution remain separate future capabilities.

The [M5 candidate](milestones/M5.md) keeps personal knowledge and project memory in portable Markdown. The owner chooses each source and decides where to take a handoff.

JARVIS is a single-user, local-first personal assistant and development command center for work across repositories, languages and tools. A developer should be able to analyze a project, refine a requirement with a planning assistant, approve a milestone, monitor implementation, verify changes, request an independent audit and carry the evidence into the next session. Project history should survive a change of AI provider.

## Product direction

1. Reusable, versioned skills capture repeatable work and declare required permissions. The application must enforce permissions independently of skill text.
2. Automations run selected workflows on schedules or approved events, with limits, retries and execution records.
3. Portable Markdown memory separates raw sources, curated knowledge and generated outputs. Keep personal preferences, project decisions and operational history distinct. Record provenance, timestamps and commits, and flag stale context.
4. A customizable dashboard shows provider, agent state, projects, tasks, usage, terminal output and approvals. An optional animated core should reflect real activity. Support focused work and reduced motion.
5. Voice interaction adds local recognition where practical, spoken responses and explicit confirmation for consequential actions.
6. Provider routing starts with manual selection. Future recommendations must respect capabilities, project permissions, usage and user preferences.

## Permanent product requirements

- One person controls local repositories, permissions, providers, projects and personal data. Prefer free local infrastructure. No mandatory hosting, multi-tenant accounts, payment processor or external knowledge service.
- Target **NT$0 in additional monthly subscriptions**. Prefer existing eligible ChatGPT Pro and Google AI Pro access where supported. This is a cost objective. Never infer entitlement from a subscription label or incur extra charges automatically. See [provider policy](PROVIDER_STRATEGY.md).
- [M1](milestones/M1.md) starts the available application in one terminal. After initial `pnpm install`, run `pnpm dev` for the first and every subsequent launch. Start the backend, migrate SQLite, start the browser client and provide an authenticated localhost URL. Discover providers, supported sign-in and metadata without inference, purchases or grants. Restore settings and available state. As later milestones land, restore projects and task state, connect the approved vault and start approved schedules. No fixed port or desktop packaging is required.
- Preserve consumed authorization identities across restarts. Restoring history must never restore an execution capability or replenish spent attempts.
- Central monitoring must reflect real events. Show live conversation output, agents, projects, milestones, task progress, logs, approvals, usage, schedules, notifications, errors, results and recovery actions. Never animate fabricated progress.
- M5 requires a local **Obsidian Markdown vault** as the portable knowledge layer. No Sync, Publish or paid vector store is required. Support an inbox, personal profile, goals and routines, project requirements and architecture, audits, decisions, issues, handoffs, curated summaries, research, learning, skills, workflows, daily and weekly reports, travel, fitness and archives. Keep original sources, curated notes and generated material separate. Track provenance, timestamps, sources, commits and stale entries. Index and retrieve only authorized context. Verify generated summaries, scope transfers to the task and require controlled edits. A note cannot grant permission.
- SQLite is the operational store for settings, providers, project registrations, conversations and thread links, tasks, workflows, attempts, approvals, permissions, execution history, usage, schedules, notifications and search indexes. The M0 authorization registry is separate and retains spent identities. Only test stores are disposable. A diagnostic result, model response or saved conversation cannot authorize execution.
- Scheduled and event-triggered workflows must have permissions, time zones, budgets, duplicate and missed-run handling, retry limits, notifications, failure reports and history. Local scheduling requires a running host and services. Example workflows include repository reviews, tests, knowledge updates, personal briefings, calendar reminders, travel alerts and training summaries. Each integration needs independent authorization.

## Proposed architecture

The M1 React and TypeScript browser client uses an authenticated localhost session and WebSockets to a Node and Fastify backend. The backend would own agent processes, validation, normalized events, approvals, Git and project isolation. Node SQLite holds operational data. Evaluate search indexing for the external vault at M5. Separate tasks, conversations, provider threads and individual execution attempts. Projects may span repositories and technology stacks. Keep private runtime storage outside this public repository.

Codex comes first through official App Server and managed ChatGPT sign-in. Local process management still permits cloud inference and data transmission. Show users what will leave the workspace. Never silently substitute usage-based credentials. Evaluate Antigravity and Gemini second and optional Claude Code last under their then-current terms. Use optional capability declarations and independent checks of execution results.

## Planned skills

- DEV-01–15 cover onboarding, architecture, planning, implementation, independent audit, fixes, refactoring, tests, docs, database and Git review, handoff, quality, release and context refresh.
- UI-01–10 cover design systems, UX audits, references, direction, responsive layout, accessibility, consistency, animation, browser validation and performance.
- PM-01–07 cover daily and weekly reports, milestones, backlog, technical debt, dependencies and cross-repository impact.

- Personal assistant skills will cover daily briefings, reminders, travel research, personal knowledge, learning, fitness summaries and approved recurring workflows.

A future skill can include SKILL.md, a manifest, typed inputs and outputs, references, templates and reviewed scripts. The mock application foundation is separate from the future skills engine. See [current state](CURRENT_STATE.md).
