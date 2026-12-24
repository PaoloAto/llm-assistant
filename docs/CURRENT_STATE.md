# Current state

**[M0.COMPAT.1](milestones/M0.COMPAT.1.md) is the read-only compatibility candidate pending independent review.** [M1](milestones/M1.md) and [M2.H1](milestones/M2.md) are independently accepted. M1-01 and M2-01 are closed. M2 browser reliability remains conditional on review of M2-02. The accepted native baseline is [M0.3B.3 Stage A](milestones/M0.3B.3A.md) at 744c01c. Earlier accepted stages and six audit corrections remain covered. M0 is incomplete.

## Usable today

Run `pnpm install`, then `pnpm dev` in the checkout. Use the [local website](http://127.0.0.1:4317/) for simulated streaming, cancellation, saved conversations, preferences and provider status. The [README](../README.md) covers startup, commands and troubleshooting. See [architecture](ARCHITECTURE.md) for storage, API and security boundaries.

Windows validation at M1 passed strict TypeScript, lint, production build, the 312-case baseline and dedicated M0 suite, two 354-case combined runs and eight browser scenarios. Ctrl+C, restart, saved history and port conflict were exercised. All six native diagnostic commands completed without inference. Diagnostics can contact authenticated services. The website remains usable without them.

M2 adds a [shared shell, responsive conversation view and personalization](DESIGN_SYSTEM.md). Back up existing data while stopped before first launch if a return to M1 is needed. Schema 2 migrates settings in place. Windows verification passed frozen install, strict types, lint, build, 312 M0 cases and 48 application cases. The combined suite passed twice and all 12 Edge scenarios passed three consecutive times. Actual startup, restart, storage, shutdown and port conflict were checked with temporary data.

During [M2 preflight](milestones/M2.md) all six probes failed the historical launch pin. The compatibility candidate restores the six diagnostic reads on the reviewed Windows x64 0.180.0 build and retains the 0.179.0 profile. Other builds fail closed. The real website and Mock persistence were verified with supported and unrecognized installations. The keyboard-theme fix binds readiness to the active subscription and keeps an older snapshot from replacing an acknowledged save. See [results and reproduction](milestones/M0.COMPAT.1.md#validation).

## Authorization boundary

Only Mock can execute. Stage B has zero live submissions. The intended account, subscription and workspace, model entitlement, meter applicability, route equivalence, cost, practical isolation and trusted grant issuance still need independent verification. Readback cannot prove tool prevention. The Stage A alternative isolation and billing proposals remain unapproved.

Stop at M0.COMPAT.1 independent review. Neither Stage B nor M3 is authorized. See the [M0 matrix](milestones/M0.md), [provider policy](PROVIDER_STRATEGY.md), [vision](VISION.md) and [roadmap](ROADMAP.md).
