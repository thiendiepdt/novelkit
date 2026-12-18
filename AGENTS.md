# AGENTS.md — AI Developer Guide for NovelKit

> This document is written for AI coding agents (Cursor, Copilot, Gemini, Claude, etc.) working on the NovelKit codebase. It describes architecture, conventions, and common pitfalls to avoid.

## Project Identity

- **Name**: NovelKit
- **Purpose**: Web & desktop toolkit for Chinese novel converters/translators
- **Target Users**: Vietnamese novel translation community (converter/dịch giả)
- **Language**: UI is in Vietnamese, code comments/docs in English
- **License**: GPLv3

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Framework | React | 19.x |
| Build | Vite | 8.x |
| Language | TypeScript | 6.x (strict mode) |
| Styling | TailwindCSS | 4.x |
| Routing | react-router-dom | 7.x |
| Worker IPC | Comlink | 4.x |
| Desktop | Tauri | 2.x |
| Desktop Lang | Rust | 1.77+ |
| Testing | Vitest + @testing-library/react | latest |

## Architecture

### Feature-Based Structure

```
src/                        # React frontend (shared by web & desktop)
├── features/               # Each feature is a self-contained module
│   ├── home/               # Landing page with tool cards
│   ├── text-formatter/     # Format novel text (trim, dedupe blank lines, detect Chinese)
│   ├── chapter-splitter/   # Split long chapters into parts by word count
│   ├── ttc-uploader/       # TiemTruyenChu book/chapter management (desktop only)
│   └── downloads/          # Download queue detail page (desktop only)
├── shared/                 # Cross-feature shared code
│   ├── components/         # Reusable UI components (Header, Footer, MiniMap, UploadQueueManager, etc.)
│   ├── context/            # React contexts (DownloadQueueContext, UploadQueueContext)
│   ├── hooks/              # Custom React hooks (usePersistentState, useDragDrop)
│   ├── types/              # Shared TypeScript types (DownloadAllOptions, etc.)
│   └── utils/              # Pure utility functions (clipboard, download, regex, platform)
└── index.css               # Global design system (TailwindCSS @theme tokens)

src-tauri/                  # Tauri Rust backend (desktop only)
├── src/
│   ├── main.rs             # Thin entry point
│   ├── lib.rs              # App builder, plugin registration, managed state
│   ├── ai.rs               # One-shot JSON generation via Gemini / OpenAI-compatible APIs
│   ├── agy.rs              # The same through agy (Antigravity CLI on this machine), the other AI engine
│   ├── fsutil.rs           # write_atomic (temp file + rename) for every persisted file
│   ├── user_store.rs       # user_data.json: settings store that replaces webview localStorage on desktop
│   ├── net.rs              # Readable descriptions of outbound HTTP failures
│   ├── novel_source.rs     # Allowlisted fetches from the AI-fill source sites (see sources/types.ts)
│   ├── meotruyen.rs        # Mèo Truyện import API (meotruyen.com only, uploader token)
│   ├── board_server.rs     # Update-board server (ttc.vn-converter.org): accounts, stories, chapter push
│   └── ttc/                # TTC feature backend (modular)
│       ├── mod.rs           # Module declarations
│       ├── types.rs         # Serde structs for API payloads & responses
│       ├── accounts.rs      # Account list model: ttc_accounts.json, legacy migration, /account parsing, login moment
│       ├── client.rs        # Shared reqwest::Client + get_session / get_session_for
│       ├── session.rs       # Accounts as managed state, login window, account commands
│       ├── image.rs         # Image proxy with in-memory cache
│       ├── books.rs         # Book CRUD: fetch list, HTML forms, create story, cover upload
│       ├── chapters.rs      # Chapter fetch, parse, upload commands
│       ├── download.rs      # Download of a whole story
│       ├── revenue.rs       # Purchase notifications page + revenue ledger files (revenue/<user>/)
│       └── utils.rs         # OS file manager opener, filename sanitization
├── capabilities/           # Tauri v2 permission/security config
├── icons/                  # App icons for different platforms
├── tauri.conf.json         # Tauri configuration (window, bundle, build)
└── Cargo.toml              # Rust dependencies
```

### Critical Rule: No Cross-Feature Imports

```
✅ features/chapter-splitter → shared/components/FullscreenPreview
✅ features/text-formatter → shared/utils/clipboard
❌ features/chapter-splitter → features/text-formatter/components/...
```

If two features need the same component, **move it to `shared/`**.

### Critical Rule: Always Check ESLint & TypeScript

After making any code changes, **you MUST run** the following commands to ensure there are no linting or type errors before concluding your task:
1. `npm run lint`
2. `npx tsc --noEmit -p tsconfig.app.json` and `npx tsc --noEmit -p tsconfig.node.json`

⚠️ A bare `npx tsc --noEmit` checks **nothing**: the root `tsconfig.json` has `"files": []` and only references the two projects. `vite build` does not type-check either. (`npm run build` runs `tsc -b`, which does.)

Do not leave unresolved TypeScript (`.ts(2304)`, etc.) or ESLint errors in the codebase. Fix them proactively.

**Exception**: `chapter-splitter/utils/splitter.ts` imports `formatText` from `text-formatter/utils/formatter.ts`. This is the ONLY allowed cross-feature dependency (splitter preprocesses text through the formatter). It should ideally be refactored into shared utils in the future.

> **Note**: `DownloadAllOptions` and `DownloadAllProgressEvent` live in `shared/types/download.ts` (not in `ttc-uploader/types.ts`) because they are consumed by `shared/context/DownloadQueueContext.tsx`. The `ttc-uploader/types.ts` re-exports them for convenience.

> **Note**: `UploadProgressEvent` and `UploadOptions` are imported by `shared/context/UploadQueueContext.tsx` from `ttc-uploader/types.ts`. This is an allowed pattern — shared contexts may import type definitions from features they orchestrate. The `UploadJob` interface lives in `shared/context/uploadQueueDefs.ts`.

### Path Aliases

Always use `@/` path alias instead of relative paths:

```typescript
// ✅ Good
import { copyToClipboard } from '@/shared/utils/clipboard';
import { MiniMapTextarea } from '@/shared/components';

// ❌ Bad
import { copyToClipboard } from '../../shared/utils/clipboard';
```

Configuration is in `tsconfig.app.json` (`paths`) and `vite.config.ts` (`resolve.alias`).

## Design System

### Theme Tokens (defined in `src/index.css`)

The app uses a **Warm Charcoal Xianxia** dark theme. All colors are defined as CSS custom properties under `@theme`:

| Token | Usage |
|-------|-------|
| `--color-gold` / `gold` | Primary accent, CTA buttons, links |
| `--color-jade` | Success states, secondary accent |
| `--color-purple` | Names/proper nouns, tertiary accent |
| `--color-crimson` | Errors, warnings, Chinese character alerts |
| `--color-bg-*` | Background layers (primary → card → hover) |
| `--color-text-*` | Text hierarchy (primary → secondary → dim) |
| `--color-border-*` | Border states (main → gold → hover) |

### Styling Rules

1. Use **TailwindCSS utility classes** — the project uses TailwindCSS v4 with `@theme` directives
2. Custom colors are accessed via Tailwind: `text-gold`, `bg-bg-card`, `border-border-main`
3. Animations are defined as `@keyframes` in `index.css`: `fadeIn`, `overlayIn` (modal backdrops: opacity only, no blur), `slideUp`, `pulse-gold`, `shimmer`, `copySuccess`, `floatUp` (the "+90" chip of the revenue ticker)
4. **No inline CSS** except for dynamic computed values (e.g., conditional boxShadow)
5. The font stack is `'Be Vietnam Pro'` loaded from Google Fonts
6. **Laptop screens** (1366×768: about 700px of viewport): the `short:` variant (`@media (max-height: 820px)`, defined in `index.css`) drops spacing a view can spare there. A list or table must never be cut off: give it a minimum height and let its page scroll (`overflow-y-auto`), not `overflow-hidden`. The upload toolbar can collapse its settings into one line, only in a window up to 900px tall (`useMediaQuery`, follows resizing; remembered, collapsed by default); a taller window always shows all settings, without the toggle.

## Feature Modules — Deep Dive

### Guide (`features/guide/`)

**Purpose**: "Hướng dẫn" (`/huong-dan/:topic`; button in the header of every page, last icon of the sidebar, card on the home page): how to use the app, with pictures and examples, for people who are not technical.

- `topics.ts` lists the topics in reading order; each is a component in `topics/`, made of the blocks in `components/blocks.tsx`. One colour per place in every picture: gold = this computer, purple = the update-board server, jade = TTC.
- **A name the app shows is written `<Ui>Đưa lên server</Ui>`** (a status: `<Badge>`). `GuidePage.test.tsx` fails when such a name is no longer found in the source of the app: rename a button, then fix the guide.
- The numbers of the pictures are in `examples.ts` and `boardPace.ts`; `examples.test.ts` runs them through the real splitter, VIP rules and server pace. A change of behaviour that a topic describes changes the topic too.

### Text Formatter (`features/text-formatter/`)

**Purpose**: Clean and normalize novel text.

**Core logic** (`utils/formatter.ts`):
- Strips leading tabs/spaces per line
- Collapses multiple blank lines into paragraph separators (`\n\n`)
- Detects Chinese characters (CJK Unified Ideographs range)
- Returns `FormatResult` with stats (charCount, paragraphCount, hasChinese, chineseChars)

### Chapter Splitter (`features/chapter-splitter/`)

**Purpose**: Split a long chapter (or multiple chapters) into smaller parts for publishing.

**Core logic** (`utils/splitter.ts`):
- `splitChapter()` — single chapter splitting by word count
- `splitMultipleChapters()` — multi-chapter mode, auto-detects "Chương X" headings
- `getWordCount()` — language-aware: Chinese = character count, Vietnamese = space-split
- Supports round-up/round-down modes and minimum word threshold (merge short trailing parts)

**Key architectural decision**: The splitter calls `formatText()` as a preprocessing step. This is an intentional cross-feature dependency.

**State management** (`hooks/useChapterSplitter.ts`):
- Settings persisted via the `usePersistentState` hook (user data store on desktop, localStorage on the web)
- Debounced chapter boundary detection (300ms) to avoid lag on keystrokes
- Large input detection (>10k words) switches to compact summary view

### TTC Uploader (`features/ttc-uploader/`)

**Purpose**: Desktop-only GUI for managing books and chapters on TiemTruyenChu (TTC).

**Architecture** (hook-based, thin orchestrator pattern):
```
TtcUploaderPage (orchestrator, ~200 lines)
  ├── useTtcAuth      → accounts: startup check, add (login window), switch, logout
  ├── useTtcBooks     → the whole book list (all pages) for the status filter + TTC search
  ├── useBookTabs     → local tabs, source filter (and useFolderSyncStatus for "Chưa đồng bộ")
  └── useTtcChapters  → chapter list, folder parsing, upload, download

Components:
  LoginView, BookCard, BookListToolbar, BookListActions, BookListFilters, SourceLink, BookDetailHeader,
  UploadToolbar, ChapterTable, DownloadAllModal,
  EditBookModal, CreateBookModal, DeleteBookModal, CoverCropperModal, ProxiedImage, Segmented, TitleCaseInput,
  AbandonCheckModal ("Check vô hố": reup chương 1 of ongoing stories, via useAbandonCheck)
  SyncScanModal ("Quét chương mới": stories whose folder is ahead of TTC, via useSyncScan)
  EndedDripNotice (stories of "Nổi trên bảng cập nhật", the drip from this machine removed after 1.8, until dismissed)
  ServerComparisonTable (tab "So sánh server & TTC"; shares ChapterComparisonTable with ResyncComparisonTable)
  BoardModal (button "Nổi bảng" of the list: progress and post history of every story on the server)
  BoardBookControls + BoardAlerts ("Nổi bảng qua server": the story's toolbar, the banner of the list; see board/ below)
  MeoTruyenModal ("Mèo Truyện": female stories to meotruyen.com, see meotruyen/ below)
  MeoResyncModal ("Sync Mèo Truyện": tick stories imported before and send them again in one go, via useMeoResync)

Update-board server (board/): BoardProvider (App, desktop) → BoardEngine, a store
for useSyncExternalStore saved as nk_ttc_board. The server (ttc.vn-converter.org, repo ttc-uploader)
holds a story's original chapters, settings and TTC login and posts it to TTC every 12 hours. A story
is published in one way only: from here, or by the server. The
engine keeps its lists (refreshed every 10 min, every minute while the page of a story it has is open),
gives it the newer TTC cookies (cookieSync.ts), raises alerts, and runs the commands: check → launch /
push (folderCheck.ts), saveSettings, pause, resume, requestResync / cancelResync, remove. The desktop needs an API key issued by the server's owner (Settings → Server nổi bảng).

Revenue ("Doanh thu", revenue/): RevenueProvider (App, desktop) → RevenueEngines: a RevenueEngine per saved account;
RevenueTicker in the shared Header (today's hoa, counting up) → RevenueModal (days, hours, stories).
Read from the purchase notifications of TTC, kept as daily totals in revenue/<user>/<YYYY-MM>.json.
RevenuePage (/doanh-thu, sidebar): stories of one account or all together over a range, sortable, each with its own chart; from those ledgers alone.

Mèo Truyện (meotruyen/): useMeoTruyenUpload reads the folder, the site's genres, the TTC poster and
the source book's labels (sources/), picks the tags those labels name exactly (sourceTags.ts +
zhNames.ts, a copy of the site's Chinese names), asks the model for genres, tags and an editor's
note (ai.ts), builds the import with the site's own
rules (rules.ts is a copy of the meotruyen repo's, keep it in step), then opens / sends / finalizes
an import job through src-tauri/src/meotruyen.rs (importJob.ts: runMeoImport, shared with the bulk
re-sync). Imported stories are remembered (nk_meotruyen_links).

Folder vs TTC comparison: utils/syncCompare.ts (compareChapters, planSync) is the single
source of truth, used by both ResyncComparisonTable and the scan. Full lists: utils/ttcLists.ts.

Create story (CreateBookModal → useCreateBook):
  createBookApi.ts   → parse the /dang-truyen form, build fields, submit, copyright check
  sources/           → detect link (Fanqie, QQ, Qidian, Qimao, SFACG, Faloo, JJWXC, Ciweimao) + parse the book metadata
  ai/                → build the fill prompt, validate the JSON reply of the model
```

**Rust backend** (`src-tauri/src/ttc/`):
- `client.rs` — shared `TtcClient` (managed state, connection pooling) + `get_session()` (active account) / `get_session_for(app, Some(username))` helpers
- `accounts.rs` — pure account list logic (`AccountsFile`), unit-tested without Tauri. `logged_in_at` (epoch ms) belongs to the cookie: only a login through the window sets it, a verification of the same cookie keeps it
- `session.rs` — `TtcSession` managed state, login webview, `ttc_list_accounts` / `ttc_verify_active` / `ttc_switch_account` / `ttc_logout`; `account_for` hands the cookie to Rust code only
- `image.rs` — `TtcImageCache` + `ttc_proxy_image` (CORS bypass via Rust fetch)
- `download.rs` — `ttc_download_all_chapters`: tries again what TTC refuses for a moment, slows down, and reports what is missing and why (`DownloadReport`). A chapter is never dropped in silence
- `books.rs` — `ttc_fetch_books`, `ttc_fetch_html`, `ttc_submit_multipart`, `ttc_create_story`, `ttc_delete_story`, `ttc_upload_cover`. `ttc_create_story` takes an optional `proxy` address: that one POST goes through it, nothing else does
- `proxy.rs` — parses the proxy address of `ttc_create_story` (http/https, host), sends its login as basic auth, and scrubs the address and login out of every error text
- `chapters.rs` — `ttc_fetch_chapters`, `ttc_parse_chapters`, `ttc_upload_chapters`, `ttc_download_chapter`. `read_batch_reply` decides what TTC's answer to a batch means (posted / wait / token rejected → fetch new tokens, at most twice / refused); an HTML answer, even with a 2xx, is a refusal (the login page of an expired session)
- `revenue.rs` — `ttc_fetch_purchases` (one page of `/thong-bao?type=purchase` for a named account), `revenue_read` / `revenue_write` (opaque JSON files `revenue/<username>/{sync,YYYY-MM}.json`, names validated)
- `session.rs` emits `ttc://accounts-changed` (the `AccountsView`) on every account change; `useActiveTtcAccount` follows it
- `utils.rs` — `ttc_open_folder`, `sanitize_filename`

**Rust backend outside `ttc/`** (used by the create-story AI fill and the Mèo Truyện import):
- `novel_source.rs` — `source_fetch_text` (allowlist of metadata hosts) and `source_fetch_image` (any public https domain, checked per redirect hop, body must be an image; it has its own process-wide client for that redirect policy). Read-only, not a general proxy. Parsing happens in the frontend (`ttc-uploader/sources/`).
- `ai.rs` — `ai_generate_json`. Speaks Gemini `generateContent` and OpenAI-compatible `chat/completions`; the prompt is built and the reply validated in the frontend (`ttc-uploader/ai/`).
- `agy.rs` — `agy_generate_json`, `agy_status`. Runs `agy` (path from settings, else PATH, else `%LOCALAPPDATA%\agy\bin`) once per call in an empty temp folder, no console window, never `--dangerously-skip-permissions`. The prompt goes in on **stdin** (`--input-format stream-json`, one `{"event":"user","message":{"role":"user","content":…}}` line), never on the command line (the Mèo Truyện prompt can pass the 32K Windows limit); the answer is the `result` event of `--output-format stream-json`. Afterwards `agy conversations clean -y <id>` deletes the one conversation agy reported, and the temp folder goes. Live check: `cargo test --lib agy::tests::live -- --ignored`.
- `meotruyen.rs` — `meotruyen_genres`, `meotruyen_import_open` / `_send` / `_finalize`, `meotruyen_token_source`. The origin is fixed (`https://meotruyen.com`); the token (settings, else the `MEOTRUYEN_TOKEN` environment variable) only ever goes in the `Authorization` header and never into an error. Errors come back as the site's `{ status, code, message, details }`.
- All of them reuse the shared `reqwest::Client` via `ttc::client::get_client()`. Adding a source means: a host in `TEXT_SOURCES` (Rust), a branch in `sources/detect.ts`, a parser in `sources/parse.ts`, and a line in the `#[ignore]` live test.

**Update-board server** (`board_server.rs`, outside `ttc/`, reached through `ttc-uploader/board/`):
- Commands `board_me`, `board_overview`, `board_story_parts`, `board_history`, `board_sync_account`, `board_create_story`, `board_update_settings`, `board_story_action`, `board_story_resync` (POST `from` asks the server to post the chapters on TTC again from that chapter, DELETE takes the request back), `board_remove_story`, `board_push` (emits `board://push-progress`). The origin is fixed (`https://ttc.vn-converter.org`; a debug build takes `NOVELKIT_BOARD_ORIGIN` instead, to test against a local server). The API key goes only in the `Authorization` header and never into an error or a log; its own client follows no redirect (a 307 would carry the cookie elsewhere). 10 s to connect; 30 s in all for `board_me` / `board_overview`, 120 s for the calls that make the server ask TTC. `board_sync_account` takes a username: the cookie is read in Rust and goes to the server only. Errors come back as `{ status, code, message, details }`.

**AI settings** live in `AppSettings.ai` (`features/settings/types.ts`): engine (`api` | `agy`); for `api` the provider (`gemini` | `openai`) and per provider `apiKey` / `model` / `baseUrl`; for `agy` its `model` (empty = agy's default) and `path` (empty = find it). Every AI call goes through `generateJson(ai, system, user)` in `ttc-uploader/ai/client.ts`, which picks `ai_generate_json` or `agy_generate_json`. They are global only (never per-book) and stored with the other settings (`user_data.json` on desktop, see below). The Mèo Truyện token is `AppSettings.meoTruyen.token`, global only as well. So is `AppSettings.ttcProxy` (`{ enabled, url }`, Settings → TTC Uploader → "Proxy khi tạo truyện mới"): `ttc-uploader/proxy.ts` `createStoryProxy()` turns it into off / on (address, host shown) / bad (create button disabled, nothing sent).

**Key patterns**:
- All commands use shared `TtcClient` (reqwest connection pooling) instead of creating per-request clients
- `get_session()` helper eliminates repeated session extraction boilerplate
- Upload/download progress emitted via Tauri events (`ttc://upload-progress`, `ttc://download-all-progress`)
- Download queue managed via `shared/context/DownloadQueueContext` with cancel support
- **Upload queue** managed via `shared/context/UploadQueueContext` — sequential processing with `job_id`-tagged events, cancellation via `AtomicBool`, and native desktop notifications (`tauri-plugin-notification`)
- `ttc_upload_chapters` accepts a `job_id: String` parameter; all `UploadProgressEvent` emissions include `job_id` for frontend routing

See `docs/ttc_uploader_tech.md` for detailed technical documentation.

## Shared Components

### MiniMapTextarea
A `<textarea>` with a VS Code-style minimap on the right side (desktop only). Supports:
- Draggable viewport indicator
- Clickable minimap navigation
- Optional markers (labeled positions, e.g., chapter/part boundaries)
- Hidden scrollbar with custom styling

### FullscreenPreview
Full-screen modal for reading long text. Supports:
- Escape key to close
- Body scroll lock
- Copy button
- Prev/Next navigation (for paginated content)

## Testing Conventions

- Test files live next to their source: `utils/formatter.ts` → `utils/formatter.test.ts`
- Use `describe` blocks matching the function/class name
- Test edge cases: empty input, Chinese-only text, mixed content, extremely long text
- Pure utility functions should have comprehensive unit tests
- React components: only test complex behavior, not layout

```bash
npm run test          # Run all tests
npm run test:watch    # Watch mode
npm run test:coverage # With coverage report
```

## Common Pitfalls

### 1. Chinese Character Detection
The regex `[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]` covers CJK Unified Ideographs but NOT:
- CJK Extension B-G (rare chars above U+20000) — these require surrogate pairs
- CJK punctuation (「」、。) — these are punctuation, not ideographs

Use `CHINESE_CHAR_REGEX` from `@/shared/utils/regex` as the single source of truth.

### 2. Word Count Is Language-Dependent
`getWordCount()` in `splitter.ts` uses different strategies:
- **Chinese text**: count non-whitespace characters (each char ≈ 1 word)
- **Vietnamese/Latin text**: split by whitespace

This means word counts are approximate for mixed-language text.

### 3. TailwindCSS v4 Specifics
This project uses TailwindCSS v4 with the new `@theme` directive (not `tailwind.config.js`). Custom colors are defined in `index.css`:
```css
@theme {
  --color-gold: #c9a96e;
  /* ... */
}
```
These are automatically available as Tailwind utilities: `text-gold`, `bg-gold`, etc.

## Desktop App (Tauri)

### Architecture

NovelKit is a **dual-target app**: the same React frontend runs in both a browser (web) and a Tauri desktop window. The `src-tauri/` directory contains the Rust backend that wraps the Vite-built frontend.

```
Browser (Web)          Tauri Desktop
─────────────          ─────────────
Vite Dev Server  ←──→  Tauri WebView
     │                      │
  src/ (React)         src/ (React)
     │                      │
  Browser APIs         Tauri Plugins (Rust)
                       ├── fs (file system)
                       ├── dialog (native dialogs)
                       ├── shell (open URLs)
                       └── updater (auto-update)
```

### Platform Detection

Use `isTauri()` from `@/shared/utils/platform` to conditionally enable desktop-only features:

```typescript
import { isTauri } from '@/shared/utils/platform';

if (isTauri()) {
  // Desktop-only: use native file dialog
  const { open } = await import('@tauri-apps/plugin-dialog');
  const file = await open({ filters: [{ name: 'Text', extensions: ['txt'] }] });
} else {
  // Web fallback: use <input type="file">
}
```

### Development Workflow

```bash
npm run dev           # Web only (Vite at localhost:1420)
npm run dev:desktop   # Desktop (Tauri window + Vite HMR)
npm run build         # Web production build
npm run build:desktop # Desktop installer/executable
```

### Adding Custom Tauri Commands

1. Define the Rust command in the appropriate module under `src-tauri/src/ttc/` (or create a new module)
2. Re-export from `mod.rs` and register in `lib.rs` via `.invoke_handler(tauri::generate_handler![...])`
3. Call from React with `import { invoke } from '@tauri-apps/api/core'`
4. Always gate behind `isTauri()` so the web version doesn't break

### Registered Plugins

| Plugin | Purpose | Capability |
|--------|---------|------------|
| `tauri-plugin-shell` | Open external URLs | `shell:allow-open` |
| `tauri-plugin-dialog` | Native file open/save dialogs | `dialog:allow-open`, `dialog:allow-save` |
| `tauri-plugin-fs` | Read/write local files | Scoped to Documents, Downloads, Desktop, AppData |
| `tauri-plugin-updater` | Auto-update mechanism | `updater:default` |
| `tauri-plugin-notification` | Native OS notifications (upload complete/error) | `notification:default` |
| `tauri-plugin-log` | Debug logging (dev only) | — |

### Common Pitfalls

#### 4. Tauri Plugin Permissions
Tauri v2 uses a capabilities-based security model. Every plugin API call must be explicitly allowed in `src-tauri/capabilities/default.json`. If a Tauri API call silently fails, check the capabilities file first.

#### 5. Platform-Gated Code
Never call `@tauri-apps/api` or `@tauri-apps/plugin-*` directly at module top-level. Always use dynamic `import()` behind `isTauri()` to avoid crashes in the browser:

```typescript
// ✅ Good — lazy import behind platform check
if (isTauri()) {
  const { readTextFile } = await import('@tauri-apps/plugin-fs');
  const content = await readTextFile(path);
}

// ❌ Bad — top-level import breaks web build
import { readTextFile } from '@tauri-apps/plugin-fs';
```

#### 6. TTC Accounts and Session Cookies
The app can be logged into several TTC accounts; one is active. They live in `TtcSession` (managed state) and in `ttc_accounts.json` in the app data dir (the single-account `ttc_session.dat` of 1.2.x is migrated on first start). Always use `get_session()` (active account) or `get_session_for(app, account)` from `client.rs` — never access `TtcSession` directly in command handlers.
- Cookies never cross IPC: the frontend gets `{ username, displayName, needsLogin }` only.
- Work that runs later (upload / download queue jobs) carries `account` in its options and must resolve the cookie with `get_session_for`, so switching accounts never moves a queued job to another account.
- `ttc_open_login` clears the TTC cookies of the shared webview store first; otherwise the login window silently reopens the last account.
- `TtcWorkspace` in `TtcUploaderPage` is keyed by the active username: a switch remounts it, which drops the open book, modals and in-flight requests of the previous account.

#### 6a. TTC Request User-Agent
TTC filters upload and create-story requests whose User-Agent does not look like a real browser. Every TTC request must send `ttc::client::user_agent(&app)` (the webview's own User-Agent, reported at startup by `ttc_set_user_agent`, or the complete `FALLBACK_USER_AGENT`); never hard-code a User-Agent in a TTC request. See "Request Identity" in `docs/ttc_uploader_tech.md`.

#### 6b. Persisted Frontend State
Use `usePersistentState` (or `storeGet` / `storeSet` from `shared/utils/persistentStore`), never `localStorage` directly. On desktop the values live in `user_data.json` (Rust `user_store`), loaded into memory by `initPersistentStore()` in `main.tsx` before the first render; on the web they stay in localStorage. The first desktop run copied every localStorage key into the file and left localStorage untouched (older versions still read it).

#### 6c. Update-Board Server (`ttc-uploader/board/`)
The server's copy of a published story is the real one. Rules that are easy to break:
- **Settings go up only on "Lưu lên server"** (`engine.saveSettings`). A listed story's per-book settings mirror the server's (`mirrorPatch`); a toolbar edit stays local ("Chưa lưu"), so a global setting change or a push never re-cuts what is on TTC. Any change of a split field (`SPLIT_FIELDS`) always asks first: `originalsOnTtc` is as old as the last refresh, while the server posts.
- **The lists change only through `BoardEngine.setLists`**: the stored `StoryView` is the base that tells an unsaved edit from an old value. A story leaving them writes the server's last values over unsaved edits, so a normal upload cuts like the chapters on TTC.
- **A lock is `engine.lockReason(bookId) !== null`, never "the story is in the list"**: it also covers a launch in progress and "may be on the server" (a create with no clear refusal, until a refresh succeeds). Every place that posts to TTC asks it (upload toolbar, "Quét chương mới", "Check vô hố").
- **`check` → `launch` / `push` carry a `digest`** (folder + the six split settings compared with + the server's `originalsTotal`); the engine rebuilds it and refuses with `check_again` when it differs. Never push without it.
- The cookie never reaches the webview (`board_sync_account` takes a username); the API key goes only in an `Authorization` header to the fixed origin; `NOVELKIT_BOARD_ORIGIN` counts in debug builds only.
- Whole chapters are sorted, not their parts (`parseLocalChapters`, name mode), and an HTML reply to an upload batch, even HTTP 200, is a failure (`read_batch_reply`): never count an unclear reply as posted.

#### 6d. Code Copied From or To the ttc-uploader Repo
`ttc-uploader/shared/split/` holds copies of `chapter-splitter/utils/splitter.ts`, `text-formatter/utils/formatter.ts`, `shared/utils/regex.ts`, `readOriginals` / `naturalTitleSort` of `utils/originals.ts`, and (tests only, `oracle.ts`) `parseLocalChapters` / `applyChapterPrices`; `shared/sync/compare.ts` is a copy of `utils/syncCompare.ts`; `board/types.ts` is a copy of that repo's `shared/types.ts`. After touching any of them, make the same change in the other repo and run its tests (`npm test` in PowerShell; `shared/split/equivalence.test.ts` compares the server's cut with `parseLocalChapters`). Details: "Update-board server" in `docs/ttc_uploader_tech.md`.

#### 7. Tauri Managed State in TTC Backend
Three structs are registered as Tauri managed state for the TTC feature:
- `TtcClient` — shared `reqwest::Client` for connection pooling
- `TtcSession` — the TTC accounts (cookies) with disk persistence
- `UserStore` — the settings store (`user_data.json`), outside `ttc/`
- `TtcImageCache` — in-memory poster image cache (path → base64 data URI)

Access via `app.state::<TtcClient>()` etc. Do NOT create new `reqwest::Client` instances in commands.

#### 8. Cover Image Upload via IPC
Cover images are cropped in the browser canvas, converted to `Uint8Array`, then transferred to Rust via `Array.from(bytes)` for IPC serialization. The Rust side receives `Vec<u8>` and uploads as multipart form data. This works but is memory-intensive for large images.
