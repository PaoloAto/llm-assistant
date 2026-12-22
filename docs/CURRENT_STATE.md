# Current state

**[M1 · Local application foundation](milestones/M1.md) is ready for independent review.** The owner approved building the website with Mock while native activation remains blocked. The accepted baseline is [M0.3B.3 Stage A](milestones/M0.3B.3A.md) at 744c01c. Earlier accepted stages and six audit corrections remain covered. M0 is incomplete.

## Usable today

Run `pnpm install`, then `pnpm dev` in the checkout. Use the [local website](http://127.0.0.1:4317/) for simulated streaming, cancellation, saved conversations, preferences and provider status. The [README](../README.md) covers startup, commands and troubleshooting. See [architecture](ARCHITECTURE.md) for storage, API and security boundaries.

Windows validation passed strict TypeScript, lint, production build, the 312-case baseline and dedicated M0 suite, two 354-case combined runs and eight browser scenarios. Ctrl+C, restart, saved history and port conflict were exercised. All six native diagnostic commands completed without inference. Diagnostics can contact authenticated services. The website remains usable without them.

## Authorization boundary

Only Mock can execute. Stage B has zero live submissions. The intended account, subscription and workspace, model entitlement, meter applicability, route equivalence, cost, practical isolation and trusted grant issuance still need independent verification. Readback cannot prove tool prevention. The Stage A alternative isolation and billing proposals remain unapproved.

Stop for independent review. No M2, M3 or Stage B work proceeds automatically. See the [M0 matrix](milestones/M0.md), [provider policy](PROVIDER_STRATEGY.md), [vision](VISION.md) and [roadmap](ROADMAP.md).
