# llm-assistant · JARVIS

JARVIS is a local-first development command center in technical feasibility testing. [M0.3A](docs/milestones/M0.3A.md) implements an **offline** conversation engine. Its synthetic tests never submit prompts to Codex. [M0.3B.1](docs/milestones/M0.3B.md) rehearses the two-turn restart on local Node peers. [M0.3B.2](docs/milestones/M0.3B.2.md) adds a durable offline authorization ledger and a read-only native adapter. [M0.3B.2R](docs/milestones/M0.3B.2R.md) binds each original grant to one registry across restarts. [M0.3B.3 Stage A](docs/milestones/M0.3B.3A.md) tests the guarded conversation protocol with synthetic peers and checks a restricted Codex launch through read-only requests. Real conversations remain disabled.

## Run the offline checks

Use Node.js 24.11 or newer and pnpm from the repository root. The offline ledger uses built-in node:sqlite. Node 24.11 may print an experimental API warning. The native diagnostic adapter is pinned to Codex CLI 0.179.0.

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm typecheck
node --test scripts/m0/replay.test.ts scripts/m0/readiness.test.ts
pnpm test
```

The [diagnostic command matrix](docs/milestones/M0.md) lists optional read-only probes that start the installed Codex client and may contact authenticated services. `pnpm probe:activation` checks the proposed launch profile in a temporary directory. It cannot activate a model or issue an approval. Keep all probe output private.

**Planned for M1** — one terminal and `pnpm dev` will start the local website after installation. That command is not available in M0.

See the [current state](docs/CURRENT_STATE.md), [provider strategy](docs/PROVIDER_STRATEGY.md), [vision](docs/VISION.md) and [roadmap](docs/ROADMAP.md).
