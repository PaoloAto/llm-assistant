# Current state

**M0.3A.H1 implemented and pending independent re-review.** M0 technical feasibility is ongoing. M0.3B is blocked pending review, private entitlement and billing verification, normal-route confirmation and explicit authorization. No later work is authorized.

- [Offline conversation engine](milestones/M0.3A.md) covers thread association, normalized streaming, cancellation, deadlines, failure and synthetic restart. The production diagnostic client cannot drive this engine. Real inference and real provider persistence remain untested.
- The account and routing diagnostics now share one classifier. A populated official service URL with unknown provenance need not be a custom override. Provider selection remains separate from entitlement and billing. See [provider strategy](PROVIDER_STRATEGY.md).
- Independent review found premature finalization after non-retrying errors and stale notifications consuming a new turn's early queue. [H1](milestones/M0.3A.md) preserves the pending association until terminal evidence or bounded failure and filters known prior IDs before queue accounting.
- Baseline 118/118. After H1, strict TypeScript, 15 focused cases, two complete 132-test runs and the five authorized read-only probes passed. No model turn ran against Codex.
- [M0.1](milestones/M0.1.md) and [M0.2](milestones/M0.2.md) remain accepted within scope. [M0.2A](milestones/M0.2A.md) records the earlier routing investigation. Configuration observations are time-dependent.

Next work is independent re-review of H1 on the conversation branch against b9669b3. Follow the [M0 matrix](milestones/M0.md) and keep live execution disabled.
