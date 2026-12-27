# Current state

**[M0.3B.3 Stage B.0.H1](milestones/M0.3B.3B.0.H1.md) awaits independent engineering review. Live execution is blocked.** [Stage B.0](milestones/M0.3B.3B.0.md) is independently accepted for offline engineering. [M0.COMPAT.1](milestones/M0.COMPAT.1.md) and [H1](milestones/M0.COMPAT.1.H1.md) are independently accepted. COMPAT-01, M1-01, M2-01 and M2-02 are closed. [M1](milestones/M1.md), [M2.H1](milestones/M2.md) and [Stage A](milestones/M0.3B.3A.md) remain accepted for scope. M0 is incomplete.

## Usable today

Run `pnpm install`, then `pnpm dev` in the checkout. Use the [local website](http://127.0.0.1:4317/) for simulated streaming, cancellation, saved conversations, preferences and provider status. The [README](../README.md) covers startup, commands and troubleshooting. See [architecture](ARCHITECTURE.md) for storage, API and security boundaries.

Windows validation at M1 passed strict TypeScript, lint, production build, the 312-case baseline and dedicated M0 suite, two 354-case combined runs and eight browser scenarios. Ctrl+C, restart, saved history and port conflict were exercised. All six native diagnostic commands completed without inference. Diagnostics can contact authenticated services. The website remains usable without them.

M2 adds a [shared shell, responsive conversation view and personalization](DESIGN_SYSTEM.md). Back up existing data while stopped before first launch if a return to M1 is needed. Schema 2 migrates settings in place. Windows verification passed frozen install, strict types, lint, build, 312 M0 cases and 48 application cases. The combined suite passed twice and all 12 Edge scenarios passed three consecutive times. Actual startup, restart, storage, shutdown and port conflict were checked with temporary data.

During [M2 preflight](milestones/M2.md) all six probes failed the historical launch pin. The accepted compatibility work restores the six diagnostic reads on the reviewed Windows x64 0.180.0 build and retains the 0.179.0 profile. Other builds fail closed. The real website and Mock persistence were verified with supported and unrecognized installations. The keyboard-theme fix binds readiness to the active subscription and keeps an older snapshot from replacing an acknowledged save. See [results and reproduction](milestones/M0.COMPAT.1.md#validation).

H1 reproduced stale policy and caught configuration failures on the reviewed baseline. The facade now suspends catalog and usage reads during evidence changes and invalidates conflicting sessions. Windows validation passed frozen install, typecheck, lint, build, 375 M0 and 68 application cases, 443/443 twice, and 13/13 three times in Edge and once in Chromium. All six read-only probes, website restart and unsupported binary checks passed. See the [H1 evidence](milestones/M0.COMPAT.1.H1.md#validation).

Stage B.0 added 55 offline cases. [Validation](milestones/M0.3B.3B.0.md#validation) passed frozen install, strict types, lint, build, 430 M0 and 68 application cases, 365 focused cases, 498/498 twice and 13/13 three times in Edge and once in Chromium. The M0 runner caps parallel test files at four after child startup timeouts. All six read-only probes, Mock persistence, shutdown and unsupported-installation rejection passed. The restricted inspection observed consistent routing but could not verify the funding source or effective tool isolation.

The [B.0.H1 verification](milestones/M0.3B.3B.0.H1.md#verification) added 24 cases. Strict types, lint, build, 454 M0, 68 application, 389 focused and two complete 522-case runs passed. Browser verification passed 13/13 three times in Edge and once in Chromium. All six read-only probes, actual startup, Mock recovery, unsupported installation and cleanup passed. Exact observed route policy agreed across the two restricted inspections. Billing coverage remains unresolved.

## Authorization boundary

Only Mock can execute. Stage B has zero live submissions. The intended account, subscription and workspace, model entitlement, meter applicability, route equivalence, cost, practical isolation and trusted grant issuance still need independent verification. Readback cannot prove tool prevention. The Stage A alternative isolation and billing proposals remain unapproved.

Stop for B.0.H1 review and [owner or administrator verification](milestones/M0.3B.3B.0.H1.md#owner-checklist). B0-01 now compares the actual validated routing constraints across processes. A match cannot establish the payer. The approval rehearsal uses disposable offline records only. Neither Stage B nor M3 is authorized. See the [M0 matrix](milestones/M0.md), [provider policy](PROVIDER_STRATEGY.md), [vision](VISION.md) and [roadmap](ROADMAP.md).
