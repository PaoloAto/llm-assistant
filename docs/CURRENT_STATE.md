# Current state

**[M0.3B.1](milestones/M0.3B.md) is an offline-only checkpoint pending independent code review.** M0.3B remains incomplete. [M0.3A and M0.3A.H1](milestones/M0.3A.md) were independently accepted. The baseline at `f6f7bac` includes both H1 lifecycle corrections.

- Two local Node peers simulate a provider restart. The rehearsal checks authorization, exact serialized requests, attempt accounting, denial, streaming, history and recall. It cannot launch an authenticated conversation.
- All 132 accepted tests and 35 new tests passed. Strict TypeScript checking, the 15 focused H1 cases and two complete runs of 167 tests passed with no failures or skips. No additional Node or Codex processes or test directories remained.
- Five read-only probes succeeded. They demonstrated authenticated diagnostics, configuration and model discovery, and usage reporting. **Zero live model turns were submitted.** The probes establish neither subscription coverage nor permission to spend.

## Next boundary

Stop for independent review of M0.3B.1. Only delivery of this offline checkpoint is authorized. See the [M0 matrix](milestones/M0.md).

- **M0.3B.2 is pending.** The native authenticated adapter, durable single-use authorization and verified tool isolation remain outstanding. Keep native diagnostics read-only.
- **M0.3B.3 is blocked.** Require separate authorization after native safeguards, normal-route equivalence, intended workspace, model entitlement and [billing conditions](PROVIDER_STRATEGY.md#private-verification-before-any-live-test) are verified. Real streaming, restart, recall and post-run usage remain untested.
