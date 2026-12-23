# Current state

**[M2 · Design system](milestones/M2.md) is implemented and awaiting independent review.** The owner approved Option A with the focused conversation experience of Option B. [M1](milestones/M1.md) was independently accepted for continuation subject to M1-01, now covered by identity-specific browser tests. The owner approved building the website with Mock while native activation remains blocked. The accepted native baseline is [M0.3B.3 Stage A](milestones/M0.3B.3A.md) at 744c01c. Earlier accepted stages and six audit corrections remain covered. M0 is incomplete.

## Usable today

Run `pnpm install`, then `pnpm dev` in the checkout. Use the [local website](http://127.0.0.1:4317/) for simulated streaming, cancellation, saved conversations, preferences and provider status. The [README](../README.md) covers startup, commands and troubleshooting. See [architecture](ARCHITECTURE.md) for storage, API and security boundaries.

Windows validation at M1 passed strict TypeScript, lint, production build, the 312-case baseline and dedicated M0 suite, two 354-case combined runs and eight browser scenarios. Ctrl+C, restart, saved history and port conflict were exercised. All six native diagnostic commands completed without inference. Diagnostics can contact authenticated services. The website remains usable without them.

M2 adds a [shared shell, responsive conversation view and personalization](DESIGN_SYSTEM.md). Back up existing data while stopped before first launch if a return to M1 is needed. Schema 2 migrates settings in place. Windows verification passed frozen install, strict types, lint, build, 312 M0 cases and 48 application cases. The combined suite passed twice and all 12 Edge scenarios passed three consecutive times. Actual startup, restart, storage, shutdown and port conflict were checked with temporary data.

During M2 preflight the installed Codex CLI differed from the accepted version pin. All six probes failed launch validation. This gives no current account evidence. Mock streaming and persistence remained available. See [M2 preflight](milestones/M2.md).

## Authorization boundary

Only Mock can execute. Stage B has zero live submissions. The intended account, subscription and workspace, model entitlement, meter applicability, route equivalence, cost, practical isolation and trusted grant issuance still need independent verification. Readback cannot prove tool prevention. The Stage A alternative isolation and billing proposals remain unapproved.

Stop at M2 independent review. The proposed M0.COMPAT.1 checkpoint, M3 and Stage B each require separate authorization. See the [M0 matrix](milestones/M0.md), [provider policy](PROVIDER_STRATEGY.md), [vision](VISION.md) and [roadmap](ROADMAP.md).
