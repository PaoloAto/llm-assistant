# JARVIS · Local development workspace

JARVIS is a single-user development command center in progress. The local website offers **project workspaces**, **local Git status**, **simulated conversations** and **read-only Codex diagnostics**. It does not send messages to an AI model, execute commands from chat or grant native access.

Projects, knowledge, task boards, offline preparation and Mock remain usable without a provider account. Real provider conversations and account switching are future goals. The [roadmap](docs/ROADMAP.md#development-tracks) separates local features from provider activation.

## Tasks and milestones

Stop JARVIS and back up the complete application data directory and vault separately before the first schema 6 launch. Run `pnpm dev`, open **Tasks**, select a project or Personal and choose **New milestone** or **New task**. Open a card to record dependencies, link a pinned recipe, change status and review evidence. Assignments never dispatch work. [Owner guide](docs/TASKS_ARCHITECTURE.md) · [Accepted M7.H1](docs/milestones/M7.H1.md).

## Offline skills and workflows

Run `pnpm dev`, then open **Skills**. Choose Project Onboarding, select a project, enter a purpose and optionally select notes. Prepare and review each step before explicitly copying or downloading Markdown. Use **Duplicate** to customize a skill. [Owner guide and catalog](docs/SKILLS_ARCHITECTURE.md) · [accepted M6 delivery](docs/milestones/M6.md).

## Knowledge

If you see **Scope mismatch**, read the note and check its original project before sharing it. Follow the [recovery procedure](docs/KNOWLEDGE_ARCHITECTURE.md#scope-and-recovery). If a preview expires, review the sources, preview again and explicitly export.

See [setup and recovery](docs/KNOWLEDGE_ARCHITECTURE.md) and the [accepted M5.H1 checkpoint](docs/milestones/M5.H1.md).

After startup, open Knowledge, enter an existing empty local folder and choose **Initialize or reconnect**. Use the same folder in Obsidian. Choose Personal or a registered project, create a note and save. After external edits use **Rebuild index**. Select sources with **Add to context**, enter a purpose and review the entire preview before downloading Markdown. Downloads can contain sensitive data.

## Start on Windows

Use Node.js 24.11 or newer, pnpm 11 and a current browser. Open PowerShell in the repository root.

```powershell
pnpm install
pnpm dev
```

Open **[http://127.0.0.1:4317/](http://127.0.0.1:4317/)** directly in the address bar if the browser does not open. Use the printed address exactly. Keep that one terminal running. Ctrl+C shuts it down. Start again with `pnpm dev` and reload old tabs. The frontend is rebuilt at launch. Restart after editing source.

1. Choose **New conversation**. Enter a message and press Enter. Mock streams a scripted local echo. No account or API key is required.
2. Try **Stop** while it is streaming, or send `/fail` to simulate a failure. Send another message explicitly to continue.
3. Reopen saved messages under **Conversations**. Choose **History** on mobile. Scroll up to review earlier messages and use **Latest** to resume following. **Copy** writes a reply to your system clipboard.
4. In **Settings**, choose Dark, Light or System, reduce motion, collapse desktop navigation or switch off **Send with Enter** for multiline input. Changes save locally. Shift + Enter inserts a line when Enter sends.
5. **Providers** shows Mock, read-only Codex and planned integrations. Startup and **Refresh diagnostics** can start the installed Codex CLI and contact authenticated services for metadata. A missing or unsupported client leaves Mock usable. No automatic login, live thread, model turn, billing change or API fallback is available.

## Projects

Choose **Projects → Add project**. Paste the full path to a local directory you control. Register a repository root to see Git status. Other folders work too. Use the actual folder, without symlinks or junctions. Editing the path can reconnect a moved folder. JARVIS never searches your computer for projects.

Inspect a row to see its last local check. **Refresh** checks again without fetching. **Open project** sets the active workspace. Use **Project conversations** to start or resume a Mock chat. Use the workspace selector to switch projects or return to **General workspace**. Selection applies to this local installation across tabs. Project files and metadata stay out of the prompt.

In the details panel, **Changes** separates staged and working changes. Choose a diff explicitly. A local preview can reveal secrets, even with sensitive lines suppressed. **History** shows up to 20 commits and **Branches** shows local tips. **Structure** lists names, including in ordinary folders. Expand directories individually. Refresh the current section after edits. Nothing here stages, writes, fetches or invokes an agent.

Use a conventional Git for Windows or Linux installation on PATH. JARVIS isolates Git settings and ignores submodule changes. Counts can differ from the terminal. If Git is unavailable, check [supported installations and inspection limits](docs/milestones/M4.1.md). Register only trusted local roots.

Archive hides associated conversations until restore. Removing a registration moves them to General and leaves all files in place. Check the confirmation carefully. See [workspace recovery](docs/milestones/M4.0.md).

## Data and privacy

Before the first M4.0 launch, stop the app and back up its data directory. Schema 3 upgrades versions 1 and 2 in place, preserving preferences and existing conversations under General. Older builds cannot open the newer schema. Project details including paths are private local data. Drafts stay in tab memory within a workspace. Reloading, switching workspace or leaving Conversations discards them.

SQLite keeps settings, messages and attempt history in `%LOCALAPPDATA%\JARVIS\application.sqlite` on Windows or `$XDG_DATA_HOME/JARVIS/application.sqlite` (default `~/.local/share/JARVIS/application.sqlite`) elsewhere. It is plaintext. Use a private OS account and avoid entering secrets. Stop JARVIS before copying its entire data folder for backup. Keep it outside Git. The separate JARVIS-M0 protected authorization registry must remain untouched.

Use only on a trusted local machine. The loopback session guards against other websites. It does not protect against malicious local processes. Never expose or forward the port. See [architecture and security](docs/ARCHITECTURE.md).

## Commands

| From the repository root | Purpose |
| --- | --- |
| `pnpm install --frozen-lockfile` | Reproduce the checked-in dependencies |
| `pnpm dev` | Build in memory and serve the website, API and WebSocket in one process |
| `pnpm typecheck`, `pnpm lint` | Strict TypeScript across the workspace and Biome for the application |
| `pnpm test` | Run both offline groups below |
| `pnpm test:m0` | Accepted native safety and protocol regressions |
| `pnpm test:m1` | Application, database, HTTP, WebSocket, project registry and Git tests. Local Git is needed for fixtures. |
| `pnpm build` | Typecheck and produce the Vite client in apps/web/dist |
| `pnpm test:e2e` | Isolated Playwright browser tests with screenshots in ignored .artifacts |
| `pnpm probe:doctor`, `pnpm probe:account`, `pnpm probe:models`, `pnpm probe:usage`, `pnpm probe:routing`, `pnpm probe:activation` | Optional [read-only native checks](docs/milestones/M0.md). Keep output private. |

Tests need permission to create local child processes and bind loopback ports. Browser tests use installed Microsoft Edge on Windows. Elsewhere install Playwright Chromium with `pnpm exec playwright install chromium`. These tests never require provider credentials.

## Troubleshooting

- **Command missing or incompatible runtime** — check `node --version` and `pnpm --version`. Install prerequisites and run `pnpm install` in the checkout. Node 24.11 may print an experimental SQLite warning.
- **Port in use** — close the previous instance. For a different port, run `$env:JARVIS_PORT='4318'` before `pnpm dev` and use the printed URL. A second server cannot share an open database.
- **Browser or session issue** — paste the address directly, allow cookies and JavaScript, and reload. Links from unrelated sites, embedded pages and alternative hostnames are refused. Set `$env:JARVIS_NO_OPEN='1'` to suppress automatic opening.
- **Cannot open storage** — check local permissions, available disk space and other instances. Preserve the folder. Do not delete a database to fix a version or integrity problem. Restore a verified compatible backup with the server stopped.
- **Website build failure** — run `pnpm build` for compiler details.
- **Unavailable diagnostics** — see the [reviewed Codex profiles](docs/milestones/M0.COMPAT.1.md). Only the pinned Windows x64 binaries for 0.179.0 and 0.180.0 can launch. Check a trusted installation with `pnpm probe:doctor`. Unknown builds are blocked before version discovery. Keep using Mock pending review. No automatic upgrades, downgrades or sign-in.
- **Missing models or usage** — discovery needs a reported user ID, ChatGPT-managed sign-in and a permitted route. If evidence changes during inspection, JARVIS discards those results. Use Refresh diagnostics for a new inspection once the cause is understood. Respect workspace restrictions. See [diagnostic authorization](docs/milestones/M0.COMPAT.1.H1.md).

## Project decisions

[M8.P1](docs/milestones/M8.P1.md) records owner acceptance of ordinary account usage, including configured credits. Unknown billing stays unknown. Provider permissions, a verified route, effective isolation and explicit authorization still gate native execution. No purchases, account changes or API fallback. See [current state](docs/CURRENT_STATE.md), [design system](docs/DESIGN_SYSTEM.md), [provider strategy](docs/PROVIDER_STRATEGY.md), [vision](docs/VISION.md) and [roadmap](docs/ROADMAP.md).

[M8.A](docs/milestones/M8.A.md) tests the [Antigravity CLI contract](docs/milestones/M8.0.md) with synthetic records only. [M8.A.H1](docs/milestones/M8.A.H1.md) rejects reused IDs and stops continuation after an unsettled attempt. Google stays planned. No Google installation, account or billing setup is needed to run JARVIS.

Independent review accepted [B.1R](docs/milestones/M0.3B.3B.1R.md) and [M8.B](docs/milestones/M8.B.md) on 2027-01-02 with limitations. The Codex reads were for a managed workspace. In [B.1R.P](docs/milestones/M0.3B.3B.1R.P.md), the owner confirmed personal CLI selection and deferred provider reads. Only the local 0.180.0 diagnostic pin was verified. [M8.B.1](docs/milestones/M8.B.1.md) found no Google CLI on Windows 10. Installation is deferred and Google's terminal sandbox is unavailable here. **Only Mock runs conversations.**

Keep JARVIS stopped during account changes. Startup and refresh can contact Codex. Use official provider controls privately. Never move workplace history or project content into a personal account. No sign-in or provider installation is needed for local work.
