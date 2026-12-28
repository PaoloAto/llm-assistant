# Knowledge storage and context

[Task links](TASKS_ARCHITECTURE.md) retain a scoped note ID and revision only. Linking and explicit freshness checks call Knowledge preview. Changed, mismatched or unavailable links require rechecking and reselection. A task summary never exports a note. Select fresh context again in Skills for a portable handoff.

The [M6 rehearsal engine](SKILLS_ARCHITECTURE.md) uses Knowledge preview and sealed export for explicitly selected sources, including review and final release. It cannot bypass provenance checks or call note mutations. Schema 5 retains source ID and revision digests in preparation summaries. The vault tables and file ownership rules introduced in schema 4 are unchanged.

## Owner setup and portability

1. Stop JARVIS before upgrading. Back up its application data directory and any vaults separately. Keep both private. Start with `pnpm install --frozen-lockfile` and `pnpm dev`.
2. Create an empty local folder outside the checkout and application data. In Knowledge, enter its absolute path and choose **Initialize or reconnect**. The app creates a fresh JARVIS namespace. It refuses to adopt an unknown existing JARVIS folder. No automatic discovery takes place.
3. Open that same root as a folder vault in Obsidian. JARVIS never needs Sync, Publish, plugins, credentials or API credits. For an existing collection choose **Connect read-only**. This authorizes only immediate Markdown children of the chosen directory as personal notes. Choose a directory containing only material you intend to expose.
4. In Knowledge choose Personal or a project. The active project also has a Project knowledge link in Projects. The knowledge selector is independent of conversation scope. Choose New note, enter a title, select a template and save. For a handoff use the Handoff template. The UUID filename stays independent of the title.
5. Check the file in Obsidian, edit the body and use Rebuild index in JARVIS. Confirm tags, title, external edit and related notes. Edit in JARVIS and inspect the saved bytes again. Test conflict handling by making another external edit before saving. Copy any wanted draft elsewhere before discarding or navigating away.
6. Select individual sources, supply the purpose, preview everything and explicitly download Markdown. Check for private information before sharing it manually. No provider receives the export. Disconnect leaves files intact. Re-enter the same root and use Initialize or reconnect to restore the last managed registration.

## Authority and identity

The authenticated Fastify route `POST /api/knowledge` takes a strict discriminated request and returns a validated result. Session, Host, Origin, X-Jarvis, JSON, 24 KiB body cap, no-store, CSP and sanitized error logging are inherited. Only connect accepts a filesystem path. The service serializes all knowledge operations, returning BUSY for overlap. Retry disconnect after an operation finishes. Each connection rotates its token. Old tabs must reload. No watcher, background queue or durable search cache can publish results later. Shutdown stops new work and waits for the active operation. Client aborts and project catalog changes are checked during processing.

Schema 4 adds a single vault registration and a managed filename ledger in the existing transactional migration. SQLite owns the connection, canonical paths, directory identities, token and write eligibility. No note body, selection or package is persisted there. The M0 registry is separate. Reconnecting a different root or switching to read-only replaces the last registration. Back up first if you need its managed association later. An unknown namespace remains readable by selecting an individual folder read-only.

Markdown owns readable note data. Managed scans cover exactly one of `JARVIS/Personal` or `JARVIS/Projects/<registered UUID>`. Project folders are created on first use. Categories replace deeper directories to keep file access shallow and predictable. Active registrations can be chosen by name. Archive or removal preserves files and blocks access through that project. Restore a registration to restore its view. There is no automatic reassociation. Moving files manually between scopes changes what the owner has exposed. Metadata never routes a note.

The local path guard rejects relative paths, traversal, UNC and redirected components. Windows restricts the drive to the Node installation drive, assumed local. Linux uses a filesystem type allowlist. Other platforms fail closed. Use local, private, non-synced storage. Neither drive letters nor filesystem type prove the absence of every mount, cloud filter or reparse mechanism. Only ordinary, single-link UTF-8 Markdown files with safe names are read. Dot entries, credential-like names, plugins and subdirectories are excluded. A filename filter cannot detect arbitrary secrets in prose.

## Index and note model

One synchronous metadata pass follows bounded asynchronous file reads. Each operation builds a disposable in-memory index for that scope. The installed Node 24.11.1 SQLite successfully created an FTS5 virtual table in memory. At this scale literal matching avoids query syntax, tokenization differences for multilingual substrings and an extra copy of personal content. No input becomes executable SQL. An optional future local semantic ranker could operate on the same authorized snapshot.

| Bound | Behavior |
| --- | --- |
| One job, no recursion | 2,000 entries, 1,500 notes and 8 MiB of source per scan |
| Scan time | 10 seconds checked between entries. An individual OS call may take longer |
| File | 16 KiB including properties. Invalid or oversize files count as skipped |
| Properties | 4 KiB. Unsupported structures remain readable but may block editing and export |
| Query | 128 characters, category and archive filters, 50 hits per page |
| Links | First 64 candidate references per file, one hop, up to 64 displayed per direction |
| Context | 20 distinct notes, 12 KiB per source, 300-character purpose and 64 KiB total UTF-8 |

Search ranks exact titles, title substrings, metadata then body substrings, with modification time and opaque ID ties. Empty queries show recent notes. Rebuild, search and open rescan. There is no incremental watcher. The screen is a snapshot until refreshed. Missed files can be skipped if moved during a scan. Errors clear index state. Reopen or refresh after correcting access.

Managed properties are a flat subset of [Obsidian properties](https://help.obsidian.md/properties). Version 1 uses jarvis, title, category, tags, project, commit, origin and archived. Strings use JSON quoting and tags use an inline list. External titles default to filenames. Simple inline aliases are supported. Multiline YAML, custom tags, nesting and anchors are not interpreted as structured data. Rich Obsidian property rewrites can require manual conversion back to the supported subset. The parser preserves unrelated properties on body edits. Source material and prepared templates carry labels. All claims including pasted audit results and review status remain unverified. No independent verification workflow ships here.

The [internal link](https://help.obsidian.md/links) subset resolves same-folder Markdown links and double-bracket wiki names using filenames, titles and aliases. Simple fragments and display labels are stripped. Missing and ambiguous names remain unresolved. Links and backlinks are separate local buttons. No remote fetch, embed, recursion or automatic rewrite occurs. This lexical parser can see references in code. Preview renders headings and wrapping text via React. HTML, scripts and other Markdown stay literal.

## Publication, conflicts and recovery

Opaque note IDs bind registration token, project, folder identity and filename. Reconnection and rename invalidate references. The revision hashes device, inode, creation time and content. Managed edits additionally require the ledger entry and supported header. Writes preserve the header and use the existing LF or CRLF convention. Archive requires confirmation and changes the supported archived flag. Restore manually in Markdown. There is no delete endpoint.

A private exclusive sibling temporary file receives complete bytes and is synced. The server rechecks identities and revision before same-directory rename. Creation publishes by hard link without replacement and unlinks the staging name. Unsupported publication fails. Concurrent external writers can still race the last check and rename. Node path operations cannot lock out a hostile local process or provide atomic compare-and-swap. Avoid simultaneous editing. A power loss can leave a hidden temporary file, two links or an untracked read-only note if publication preceded the ledger insert. Stop both apps, back up the directory, inspect the files and preserve all distinct revisions before manual recovery. No automatic deletion or adoption occurs.

To roll back, stop JARVIS, preserve the newer data and restore the complete pre-upgrade application directory alongside the older build. Never lower user_version by hand. Restore Markdown independently. Copies to new directory identities may require read-only access and fresh initialization elsewhere. Rebuilding the index never repairs or deletes Markdown.

## Scope and recovery

Read access still comes from the approved directory, registered project and vault. Write access still requires the managed ownership ledger. The strict note summary and detail contracts carry a separate provenance assessment. The server derives it from the physical scope and the untrusted flat properties on each read. It never follows a declared UUID to another directory.

| Assessment | Meaning | Eligible for explicit context selection |
| --- | --- | --- |
| project | Declared UUID matches this project | Yes |
| personal | Unquoted null in Personal | Yes |
| undeclared | No project property | Yes, clearly marked as undeclared |
| foreign-project | Another project UUID, or any project UUID in Personal | No |
| foreign-personal | Explicit null in a project | No |
| unsupported | Invalid or duplicate properties, unsupported declaration or malformed header | No |

Archived notes are always excluded. Matching metadata never verifies authorship. A source from an archived or removed project still conflicts in another scope. Ordinary external Markdown can be read and selected without a declaration. Absence of a declaration cannot establish origin. Check the contents before exporting.

For a conflict, keep a backup and compare the physical folder with the original note in Obsidian. If the file was copied by mistake, leave it out of the handoff and use the original in its own scope. Only after reviewing the entire content and deciding that it belongs in the destination, manually correct the single `project` property to the registered UUID from the project folder, or use `project: null` for Personal. Use a bare or JSON double-quoted UUID. Quoted null is invalid. Rebuild the index, remove obsolete selections, reopen the file, check its provenance and preview again. JARVIS never relocates the note or rewrites this declaration automatically.

## Handoff contract

Preview returns a versioned Markdown document, exact byte count, timestamp and process-local seal. It includes scope and UUID when applicable, purpose, observed HEAD, titles, source IDs, revisions, recorded commits, warnings and indented untrusted content. No silent truncation occurs. Over-budget selections fail. The M4.1 inspector supplies repository observations. Commit drift means possibly outdated. Missing evidence never asserts freshness. Project export requires an available observation. A commit proves neither authorship nor review.

For both preview and export, the server captures an authorized repository observation before scanning. It checks the scanned IDs, revisions, eligibility and uniqueness, then obtains a second observation through the same M4.1 inspector. Both must describe an ordinary folder, or both must agree on repository root, branch and commit. An unborn branch is distinct from a plain folder. Failure, restriction, timeout or a busy inspector makes the package unavailable. Personal requests require no Git observation. Each inspection retains the existing two-job ceiling and 6.8-second deadline.

Before assembly the service checks the vault, registration token and project catalog, reopens each selected source and rechecks its revision and eligibility. It verifies the directory and application state again, including cancellation and shutdown. The seal binds the observed repository evidence and registered identity in addition to scope, purpose and package. A change in dirty file counts alone does not alter the recorded commit. Two observations cannot detect every intervening change or freeze Git and multiple independent files. Changes after a final read remain possible.

A conflicting source returns HTTP 409 INELIGIBLE_SOURCE. Repository drift, unavailable evidence or an obsolete seal returns HTTP 409 STALE_CONTEXT. Existing note, project, vault and path errors still apply. The UI clears a failed preview, preserves the purpose and selection for review, and requires a new explicit preview and export. No rejected package is downloaded.

Export reopens selected files and verifies the reconstructed package seal, rejecting deleted, changed, archived, duplicate, out-of-scope or unsupported sources. Changes require fresh selection or preview. Restart invalidates seals. The seal conveys no execution rights. Treat even a well-formed export as untrusted input. Future adapters must independently enforce consent, limits, permissions and billing.
