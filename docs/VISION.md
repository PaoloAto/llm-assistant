# JARVIS vision

JARVIS is a personal command center for work across repositories, languages and tools. A developer should be able to analyze a project, refine a requirement with a planning assistant, approve a milestone, monitor implementation, verify changes, request an independent audit and carry the evidence into the next session. Project history should survive a change of AI provider.

## Product direction

1. Reusable, versioned skills capture repeatable work and declare required permissions. The application must enforce permissions independently of skill text.
2. Automations run selected workflows on schedules or approved events, with limits, retries and execution records.
3. Portable Markdown memory separates raw sources, curated knowledge and generated outputs. Keep personal preferences, project decisions and operational history distinct. Record provenance, timestamps and commits, and flag stale context.
4. A customizable dashboard shows provider, agent state, projects, tasks, usage, terminal output and approvals. An optional animated core should reflect real activity. Support focused work and reduced motion.
5. Voice interaction adds local recognition where practical, spoken responses and explicit confirmation for consequential actions.
6. Provider routing starts with manual selection. Future recommendations must respect capabilities, project permissions, usage and user preferences.

## Proposed architecture

A React and TypeScript browser client would use an authenticated localhost session and WebSockets to a Node and Fastify backend. The backend would own agent processes, validation, normalized events, approvals, Git and project isolation. SQLite with Drizzle and FTS5 would complement the external knowledge vault. Separate tasks, conversations, provider threads and individual execution attempts. Projects may span repositories and technology stacks. Keep private runtime storage outside this public repository.

Codex comes first through official App Server and managed ChatGPT sign-in. Local process management still permits cloud inference and data transmission. Show users what will leave the workspace. Never silently substitute usage-based credentials. Evaluate Antigravity CLI second and Claude Code later under their then-current terms. Use optional capability declarations and independent checks of execution results.

## Planned skills

- DEV-01–15 cover onboarding, architecture, planning, implementation, independent audit, fixes, refactoring, tests, docs, database and Git review, handoff, quality, release and context refresh.
- UI-01–10 cover design systems, UX audits, references, direction, responsive layout, accessibility, consistency, animation, browser validation and performance.
- PM-01–07 cover daily and weekly reports, milestones, backlog, technical debt, dependencies and cross-repository impact.

A future skill can include SKILL.md, a manifest, typed inputs and outputs, references, templates and reviewed scripts. None of the application components or skill execution infrastructure above is implemented in M0. See [current state](CURRENT_STATE.md).
