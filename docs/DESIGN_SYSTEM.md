# JARVIS design system

[Tasks](TASKS_ARCHITECTURE.md) uses status columns and a compact alternative list. On narrow screens lanes stack vertically. Cards open ordinary keyboard-accessible status actions. Server responses drive progress and movement. Review and assignment text distinguishes recorded claims from execution. Inline status and alert regions report saves, stale work and rejected changes.

Skills uses a searchable library and a reading pane. At 900px and below, **Library** returns from the single detail pane. On narrow screens the seven navigation icons retain accessible names. Required fields, unavailable operations and real review states are visible in text. A focusable heading marks each transition, live regions announce pending work and alerts explain recovery. Previews are inert text with bounded scrolling and an explicit release action.

The approved direction uses Precision Command Center (A) with the restrained reading column of Focus Workspace (B). One local shell serves six destinations. Keep the active task, mode and next action visible. Only link to working screens.

## Foundations

`apps/web/src/style.css` defines semantic properties and the responsive rules. The root color scheme defaults to dark. Light uses separate foreground, border and action colors. System follows the browser's live color preference. Server-rendered attributes apply the saved choice before the bundle runs.

| Role | Dark | Light |
| --- | --- | --- |
| Canvas | #0A1018 | #F4F7FA |
| Navigation | #0E1621 | #EDF2F6 |
| Panel | #111C29 | #FFFFFF |
| Divider | #243241 | #CEDBE4 |
| Interactive border | #58728A | #748899 |
| Text | #E9F2FA | #132537 |
| Secondary text | #A4B5C8 | #465D71 |
| Accent | #57E3D7 | #006C68 |
| Success | #7BE3B5 | #116744 |
| Restriction | #FFC681 | #8A4A02 |
| Error | #FF99A8 | #AE2540 |
| Focus | #8ECBFF | #005FB3 |

Use local Manrope for controls and body copy, Space Grotesk for identity and headings, and monospace for short category labels. A 4 px unit, 8 px controls, 12 px panels, 16–20 px Lucide icons and 44 px minimum actions keep the interface compact. Reserve elevation for the floating Latest action. Use words with each status. Keep dividers decorative and interactive borders distinct.

## Composition

- **Shell** — App owns hash navigation, validated actions, connection status and focus. The 211 px rail collapses to 72 px. At 761–1100 px use the compact rail regardless of the stored desktop choice. Keep accessible names, titles and a current-page marker. Below 761 px use a labeled bottom navigation row and separate history view.
- **Overview** — A single primary creation action, compact activity visualization, local health, five recent conversations and provider access. Use actual list state and committed timestamps. Empty data gets an invitation to start.
- **Conversations** — A desktop list and 846 px maximum reading column share the shell. The title and Mock mode stay outside transcript scrolling. A single dynamic viewport reserves space for the composer. Short viewports condense the controls. Use the History link to return to the previous row. Keep drafts isolated by ID while this view is mounted. Reopening after a reload reads committed messages.
- **Providers** — Keep registry access, installation, compatibility, account metadata, route, entitlement, usage, billing and execution decisions distinct. Models can be visible without verified access. Unknown and zero are distinct. Show disconnected observations as stale. Refresh requests only the bounded diagnostic facade. Never add credentials or provider commands here.
- **Settings** — Use a labeled select and switches. Save through the authenticated settings route. Leave the provider locked to Mock. Changes that affect authority require a separate backend review.

## Interaction and accessibility

Knowledge uses a scoped note list, a wrapping reading pane and a source selection below the reader. At 900 px and below, Back to list returns from the reader. Narrow navigation retains accessible labels and uses icons to fit six destinations. The Knowledge folder controls note scope separately from the conversation workspace.

Projects pairs a searchable list with one detail view. A selected row identifies the preview. The Active label and workspace selector identify conversation scope. Opening a project changes scope explicitly. Use branch, commit and three labeled file counts for Git observations, with a timestamp and separate failure states. On phones, show one pane at a time and return keyboard focus to the project row. Native dialogs hold focus during edits and confirmation. Keep local paths and remote coordinates as wrapping text. Project rules in `apps/web/src/projects.css` use the shell tokens.

Within a project, use the labeled section buttons in `RepositoryViews.tsx`. Keep one observation visible at a time. Each view has its own refresh. Staged and working status are text labels. Diff controls and folder buttons expose expansion state. Patch lines retain their prefixes alongside color cues. Keep keyboard scrolling, wrapping names, visible focus and touch targets at narrow widths. Use `repository.css` and the shared palette for both themes. Local timestamps identify the evidence behind activity.

Use the shared Start, Threads, Stamp, State and Core components in `ui.tsx` and the page-level access, heading and fact groups. Use buttons for actions and anchors for destinations. Preserve the skip control, route focus, 3 px focus rings, named scrolling region and 2 px composer focus outline. Do not force focus onto a touch keyboard. Render untrusted content as wrapping text. Keep newlines, never interpret HTML and copy only on an explicit action.

The transcript follows new content while within 42 px of the bottom. Scrolling away exposes Latest to restore following. Memoized history rows and transcript entries reuse unchanged elements. Only a short state label is live during streaming. A subscription loss disables submission, labels last known data and prompts a new snapshot without replay.

The original line core uses static SVG paths with a text equivalent. Startup and connecting correspond to initial load or selection. Ready means a connected Mock workspace. Idle means no turn yet. Streaming tracks running Mock turns. Cancelling follows a stop request for the current turn. Committed outcomes drive completed, cancelled, failed or interrupted text. Faults and disconnects take priority. Never animate imagined thinking. Transitions are 150 ms. Active rotation stops after four seconds. Either the device or the saved restriction suppresses movement.

Extend navigation only alongside real workflows. Extend the normalized registry and strict contracts before displaying new provider evidence. Keep execution gates on the server. See [M2 evidence](milestones/M2.md) for verification and limitations.
