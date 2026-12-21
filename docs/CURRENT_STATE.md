# Current state

**M0.3A implemented and pending independent review.** M0 technical feasibility is ongoing. M0.3B is blocked pending review, private entitlement and billing verification, normal-route confirmation and explicit authorization. No later work is authorized.

- [Offline conversation engine](milestones/M0.3A.md) covers thread association, normalized streaming, cancellation, deadlines, failure and synthetic restart. The production diagnostic client cannot drive this engine. Real inference and real provider persistence remain untested.
- The account and routing diagnostics now share one classifier. A populated official service URL with unknown provenance need not be a custom override. Provider selection remains separate from entitlement and billing. See [provider strategy](PROVIDER_STRATEGY.md).
- The original 59 tests passed before implementation. Strict TypeScript checking, 59 new focused tests, two complete 118-test runs and all five authorized read-only probes passed. No tests were skipped. No model turn ran against Codex.
- [M0.1](milestones/M0.1.md) and [M0.2](milestones/M0.2.md) remain accepted within scope. [M0.2A](milestones/M0.2A.md) records the earlier routing investigation. Configuration observations are time-dependent.

Next work is independent review of the conversation branch against the M0.2A baseline. Follow the [M0 matrix](milestones/M0.md) and keep live execution disabled.
