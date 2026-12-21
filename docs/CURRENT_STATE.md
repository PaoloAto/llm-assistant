# Current state

M0.1 and M0.2 are accepted for their current scope. [M0.2A](milestones/M0.2A.md) adds read-only routing diagnostics and awaits independent review. JARVIS remains a feasibility prototype.

- Strict TypeScript checking and 59 offline tests passed, including the 41 existing cases. Doctor, account, model, usage and routing probes completed on Codex CLI 0.179.0. No live turn ran.
- Configuration origin metadata resolved the provider selection and provider definition. The directory comparison found no difference in the selected settings. A populated endpoint field alone does not establish an explicit override. Private routing details stay out of Git.
- Account sign-in, workspace access, allowance and the actual payer are separate facts. The upstream route, equivalence to an ordinary launch and protection from additional charges remain unverified. See the [provider strategy](PROVIDER_STRATEGY.md).
- The [original RPC regression](milestones/M0.1.md) and [account diagnostics](milestones/M0.2.md) remain covered. The archived experiment is still disabled.

**Hold M0.3.** Review the M0.2A diff, verify route ownership and workspace billing privately, then obtain explicit authorization before any bounded live test. The [M0 matrix](milestones/M0.md) describes later gates.
