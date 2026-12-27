# Current state

**[M4.1 advanced workspaces](milestones/M4.1.md) awaits independent review. [M4.0](milestones/M4.0.md) was independently accepted for functional scope. Native execution is blocked.** [M0.3B.3 Stage B.0.H1](milestones/M0.3B.3B.0.H1.md) and [Stage B.0](milestones/M0.3B.3B.0.md) are independently accepted for offline engineering. [M0.COMPAT.1](milestones/M0.COMPAT.1.md) and [H1](milestones/M0.COMPAT.1.H1.md) are independently accepted. COMPAT-01, M1-01, M2-01 and M2-02 are closed. [M1](milestones/M1.md), [M2.H1](milestones/M2.md) and [Stage A](milestones/M0.3B.3A.md) remain accepted for scope. M0 is incomplete.

## Usable today

Stop the website and back up existing application data before the first schema 3 launch. Register an explicit local root under Projects. Inspect Git status, favorite or archive registrations and use the workspace selector to switch between General and project conversations. No account is required for this workflow. Open Changes to inspect staged and working diffs separately. History and Branches use local commits. Expand Structure on demand, even for ordinary folders. Patches may reveal secrets.

[M4.1 validation](milestones/M4.1.md#verification) passed 454 M0 and 140 application cases, 72 focused cases, 594/594 twice and 25/25 three consecutive times in Windows Edge. All 571 baseline cases remain, with 48 additions. Real startup, restart, project isolation, failure recovery and shutdown were verified with synthetic data. M4-AUD-01 and M4-AUD-02 have local fixes pending independent review. Git requires a trusted conventional installation. Isolated results can differ from ordinary Git.

[M4.0 validation](milestones/M4.0.md#final-automated-results) passed frozen installation, strict types, lint, build, 454 M0 and 98 application cases, 30 focused tests, 552/552 twice and 19/19 three consecutive times in Edge. The 571 unique scenarios include all 535 accepted cases.

Run `pnpm install`, then `pnpm dev` in the checkout. Use the [local website](http://127.0.0.1:4317/) for simulated streaming, cancellation, saved conversations, preferences and provider status. The [README](../README.md) covers startup, commands and troubleshooting. See [architecture](ARCHITECTURE.md) for storage, API and security boundaries.

Windows validation at M1 passed strict TypeScript, lint, production build, the 312-case baseline and dedicated M0 suite, two 354-case combined runs and eight browser scenarios. Ctrl+C, restart, saved history and port conflict were exercised. All six native diagnostic commands completed without inference. Diagnostics can contact authenticated services. The website remains usable without them.

M2 adds a [shared shell, responsive conversation view and personalization](DESIGN_SYSTEM.md). Back up existing data while stopped before first launch if a return to M1 is needed. Schema 2 migrates settings in place. Windows verification passed frozen install, strict types, lint, build, 312 M0 cases and 48 application cases. The combined suite passed twice and all 12 Edge scenarios passed three consecutive times. Actual startup, restart, storage, shutdown and port conflict were checked with temporary data.

During [M2 preflight](milestones/M2.md) all six probes failed the historical launch pin. The accepted compatibility work restores the six diagnostic reads on the reviewed Windows x64 0.180.0 build and retains the 0.179.0 profile. Other builds fail closed. The real website and Mock persistence were verified with supported and unrecognized installations. The keyboard-theme fix binds readiness to the active subscription and keeps an older snapshot from replacing an acknowledged save. See [results and reproduction](milestones/M0.COMPAT.1.md#validation).

H1 reproduced stale policy and caught configuration failures on the reviewed baseline. The facade now suspends catalog and usage reads during evidence changes and invalidates conflicting sessions. Windows validation passed frozen install, typecheck, lint, build, 375 M0 and 68 application cases, 443/443 twice, and 13/13 three times in Edge and once in Chromium. All six read-only probes, website restart and unsupported binary checks passed. See the [H1 evidence](milestones/M0.COMPAT.1.H1.md#validation).

Stage B.0 added 55 offline cases. [Validation](milestones/M0.3B.3B.0.md#validation) passed frozen install, strict types, lint, build, 430 M0 and 68 application cases, 365 focused cases, 498/498 twice and 13/13 three times in Edge and once in Chromium. The M0 runner caps parallel test files at four after child startup timeouts. All six read-only probes, Mock persistence, shutdown and unsupported-installation rejection passed. The restricted inspection observed consistent routing but could not verify the funding source or effective tool isolation.

The [B.0.H1 verification](milestones/M0.3B.3B.0.H1.md#verification) added 24 cases. Strict types, lint, build, 454 M0, 68 application, 389 focused and two complete 522-case runs passed. Browser verification passed 13/13 three times in Edge and once in Chromium. All six read-only probes, actual startup, Mock recovery, unsupported installation and cleanup passed. Exact observed route policy agreed across the two restricted inspections. Billing coverage remains unresolved.

## Authorization boundary

Only Mock can execute. Stage B has zero live submissions. The intended account, subscription and workspace, model entitlement, meter applicability, route equivalence, cost, practical isolation and trusted grant issuance still need independent verification. Readback cannot prove tool prevention. The Stage A alternative isolation and billing proposals remain unapproved.

Stop for M4.1 review. M5, M6, Stage B and M3 require separate authorization. [Owner or administrator verification](milestones/M0.3B.3B.0.H1.md#owner-checklist) is still outstanding. B0-01 compares validated routing constraints across processes. A match cannot establish the payer. The approval rehearsal uses disposable offline records only. See the [M0 matrix](milestones/M0.md), [provider policy](PROVIDER_STRATEGY.md), [vision](VISION.md) and [roadmap](ROADMAP.md).
