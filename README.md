# llm-assistant · JARVIS

JARVIS is a local-first development command center in technical feasibility testing. [M0.3A](docs/milestones/M0.3A.md) implements an **offline** conversation engine. Its synthetic tests never submit prompts to Codex. [M0.3B.1](docs/milestones/M0.3B.md) rehearses the two-turn restart on local Node peers. This offline checkpoint awaits independent review. Authenticated App Server access remains read-only.

## Run the offline checks

Use Node.js 24.11 or newer and pnpm from the repository root.

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm typecheck
pnpm test
```

The [diagnostic command matrix](docs/milestones/M0.md) lists optional read-only probes that start the installed Codex client and may contact authenticated services. Keep their output private.

See the [current state](docs/CURRENT_STATE.md), [provider strategy](docs/PROVIDER_STRATEGY.md), [vision](docs/VISION.md) and [roadmap](docs/ROADMAP.md).
