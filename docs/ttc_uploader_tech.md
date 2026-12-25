# TTC Uploader — Technical Documentation

> Desktop-only feature for managing books and chapters on TiemTruyenChu (TTC) — a Vietnamese web novel platform.

## Overview

TTC Uploader provides a desktop GUI to:
- **Authenticate** with one or more TTC accounts via cookie-based sessions (opens a real login webview), and switch between them
- **Browse** your book library with search, status filters, and pagination
- **Edit** book metadata (title, author, category, status, cover image)
- **Upload** chapters from local `.txt` files (all, append, or range modes)
- **Download** individual chapters or entire books (single file, chunked, or per-chapter)
- **Publish through the update-board server** (an API key from the server's owner): the server posts the story to TTC every 12 hours, see "Update-Board Server"

This feature is **gated to Tauri desktop only** — the web build shows a "desktop only" placeholder.

## Architecture

```
src/features/ttc-uploader/
├── TtcUploaderPage.tsx          # Thin orchestrator (~200 lines)
├── api.ts                       # HTML form parsing & submission helpers
├── types.ts                     # TypeScript interfaces
├── constants.ts                 # Status options, pagination defaults
├── hooks/
│   ├── useTtcAuth.ts            # Accounts: startup check, add (login polling), switch, logout
│   ├── useTtcBooks.ts           # Book list, search, filters, pagination
│   └── useTtcChapters.ts        # Chapter list, folder parsing, upload, download
├── components/
│   ├── index.ts                 # Barrel export
│   ├── LoginView.tsx            # Unauthenticated landing screen
│   ├── BookCard.tsx             # Individual book card
│   ├── BookListToolbar.tsx      # Search + status filters + pagination
│   ├── BookDetailHeader.tsx     # Book detail header with back button
│   ├── UploadToolbar.tsx        # Folder picker + sync mode + progress
│   ├── ChapterTable.tsx         # Remote chapter list table
│   ├── DownloadAllModal.tsx     # Full-book download settings modal
│   ├── EditBookModal.tsx        # Book metadata editor modal
│   ├── CoverCropperModal.tsx    # Image cropper for cover upload
│   └── ProxiedImage.tsx         # CORS-bypassing poster image
└── utils/
    └── cropImage.ts             # Canvas-based image cropping utility
```

## Rust Backend (`src-tauri/src/ttc/`)

The TTC backend is structured into domain-focused modules:

```
src-tauri/src/ttc/
├── mod.rs          # Module declarations
├── types.rs        # Serde structs for API payloads & responses
├── accounts.rs     # Account list model (ttc_accounts.json), legacy migration, /account parsing, login moment
├── client.rs       # Shared reqwest::Client + get_session / get_session_for
├── session.rs      # Accounts as managed state, login window, account commands
├── image.rs        # Image proxy with in-memory cache
├── books.rs        # Book CRUD: fetch list, HTML forms, cover upload
├── chapters.rs     # Chapter commands: fetch, parse, upload, download
└── utils.rs        # OS file manager opener, filename sanitization
```

Outside `ttc/`, `src-tauri/src/board_server.rs` holds the calls to the update-board server (see "Update-Board Server"); `accounts.rs` and `session.rs` give it the cookie (`TtcSession::account_for`, Rust only).

### Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| **Shared `TtcClient`** | Single `reqwest::Client` managed as Tauri state → connection pooling instead of one-off clients |
| **`get_session()` / `get_session_for()`** | One place resolves a cookie: the active account, or the account a queued job names |
| **`base64` crate** | Replaces 24-line hand-rolled base64 encoder with battle-tested crate |
| **Image cache in-memory** | `TtcImageCache` (HashMap) prevents re-fetching poster images on navigation |
| **Accounts on disk** | `ttc_accounts.json` in app data dir (atomic writes) persists every login across restarts; `ttc_session.dat` of 1.2.x is adopted once, its username read from `/account` on the first check |

### Command Reference

| Command | Module | Description |
|---------|--------|-------------|
| `ttc_open_login` | session | Clear the TTC webview cookies, open the login window |
| `ttc_check_session` | session | Poll: `waiting` / `closed` / `added` (cookie verified on `/account`, account added or refreshed, made active, `loggedInAt` set to now) |
| `ttc_list_accounts` | session | Saved accounts + active, no network; each with `loggedInAt` (null when unknown) |
| `ttc_verify_active` | session | Check the active cookie on `/account`; a rejected one is marked `needsLogin` |
| `ttc_switch_account` | session | Make an account active, then verify it |
| `ttc_logout` | session | Forget an account (default: active); the next becomes active |
| `ttc_fetch_books` | books | Fetch paginated book list with filters |
| `ttc_fetch_html` | books | Fetch authenticated HTML page |
| `ttc_submit_multipart` | books | Submit multipart form (book edit) |
| `ttc_upload_cover` | books | Upload cropped cover image |
| `ttc_fetch_chapters` | chapters | Fetch paginated chapter list |
| `ttc_parse_chapters` | chapters | Parse `.txt` files from a local folder |
| `ttc_upload_chapters` | chapters | Upload chapters with progress events; renews rejected upload tokens (see "Batch replies") |
| `ttc_download_chapter` | chapters | Download single chapter content |
| `ttc_download_all_chapters` | download | Every chapter of a story as .txt; resolves with a `DownloadReport` (see "Download" below) |
| `ttc_proxy_image` | image | Fetch poster image via Rust to bypass CORS |
| `ttc_read_local_file` | image | Read a local file as bytes |
| `ttc_open_folder` | utils | Open folder in OS file manager |
| `board_me` | board_server | Who the API key belongs to (Settings: "Kiểm tra key") |
| `board_overview` | board_server | Stories and TTC accounts of the key's owner, fetched together |
| `board_sync_account` | board_server | Send the cookie of a local account (takes the username; Rust reads the cookie) |
| `board_create_story` | board_server | Put a story on the server with its settings |
| `board_update_settings` | board_server | Save the changed settings of a story |
| `board_story_action` | board_server | `pause` / `resume` a story (anything else is refused without a request) |
| `board_story_resync` | board_server | `from` set: ask the server to post the chapters on TTC again from that chapter (POST `/resync`); `from` null: take the request back (DELETE) |
| `board_story_parts` | board_server | Chapters of a story as the server posts them (`/api/stories/:id/parts`) |
| `board_history` | board_server | Latest 100 posts of the server, all stories (`/api/history`) |
| `board_remove_story` | board_server | Take a story off the server (chapters on TTC stay) |
| `board_push` | board_server | Push the original chapters of a folder; emits `board://push-progress` |

## Hook API

### `useTtcAuth()`
Returns: `{ accounts, active, checkingSession, loggingIn, switching, error, clearError, addAccount, switchAccount, logout }`

### `useTtcBooks(account)`
Returns: `{ books, loadingBooks, booksError, searchKeyword, statusFilter, currentPage, totalPages, totalStories, booksLimit, ... }`

### `useTtcChapters(selectedBook)`
Returns: `{ remoteChapters, chapters, folderPath, progress, syncMode, handleUpload, handleCancelUpload, handleRemoveJob, ... }`

> Note: `useTtcChapters` no longer manages upload progress locally. It delegates to `UploadQueueContext` (see below) and derives `progress` from the active job for the current book.

## Upload Queue (`shared/context/UploadQueueContext`)

Background upload queue that allows users to enqueue multiple books for sequential chapter upload without blocking the UI.

### Architecture

```
Header
  └── UploadQueueManager (dropdown UI)
        ↕ reads/writes
UploadQueueContext (React context, wraps entire app)
  ├── jobs: UploadJob[]
  ├── processNextJob() → invoke('ttc_upload_chapters', { options, jobId })
  ├── listen('ttc://upload-progress') → update job.progress
  ├── notifyUser() → @tauri-apps/plugin-notification (desktop) / Web Notification API
  └── cancelJob() → emit('ttc://cancel-upload-{jobId}')
```

### Key design decisions

| Decision | Rationale |
|----------|-----------|
| **Sequential processing** | Only one upload runs at a time to avoid TTC rate-limiting (HTTP 429) |
| **job_id in Rust events** | Each `UploadProgressEvent` carries `job_id` so the frontend can route events to the correct job |
| **Cancellation via event** | Frontend emits `ttc://cancel-upload-{jobId}`, Rust listens with `AtomicBool` flag and checks it during delays |
| **Native notifications** | Uses `tauri-plugin-notification` on desktop, Web Notification API on web — fires on job completion or error |
| **Types split** | `UploadProgressEvent` (Rust event shape with `job_id`) vs `UploadProgress` (UI-facing shape with `'idle'`/`'pending'` states) |
| **Stop on first failed batch** | A rejected batch (TTC `success:false`, non-2xx, an HTML page instead of an answer, or network error) aborts the job: Rust emits a final `status: "error"` event and returns `Err("Chương a–b: <TTC server message>")`. The queue stores it as `job.error`, which `UploadQueueManager`, `UploadToolbar` and the native notification all display, so the user sees *why* the upload stopped |

### Batch replies (`read_batch_reply`, `chapters.rs`)

Each batch of up to 100 chapters is posted and TTC's answer decides what happens next. It follows the same rules as the server's twin (`isTokenRejection`, `parseWaitSeconds`), so both sides treat TTC alike. Nothing is counted as posted unless it clearly is.

| TTC answers | Meaning |
|-------------|---------|
| 2xx, body starts with `<` | Refused: "TTC trả về trang web thay vì kết quả, có thể phiên đăng nhập đã hết hạn". TTC answers an expired session with its login page and a 200; counting that as posted would lose every remaining batch without a word |
| 2xx, any other body that is not a JSON object (empty, plain text, an array, a number) | Posted (as before) |
| 2xx JSON object with `success: true` | Posted; `newNonce`, when present, replaces the nonce |
| 2xx JSON object otherwise | by its `message`: "chờ Ns" → wait; mentions csrf / nonce / token → tokens rejected; else Refused with the message (never the raw body, it may carry a nonce) |
| non-2xx | the `message` of the body is read the same way; for HTTP 429 or a body containing "quá nhanh" the "chờ Ns" is searched in the message and the whole body, otherwise in the message only (no "chờ Ns" found: the reply goes on to the token check); HTTP 403 / 419 means tokens rejected; else Refused (`describe_http_failure`) |
| a body lost mid-read | the batch fails: an unread answer is never counted as posted |

A wait sleeps N+2 seconds (cancel is seen each second) and the batch is posted again, up to `WAIT_MAX` = 3 times. Rejected tokens: `/dang-chuong/{id}` is loaded again for a new CSRF token and nonce (`TOKEN_REFETCH_MAX` = 2 times per batch, the page load itself retried as described under "Check vô hố"), then the batch is posted again. A cancel is honoured before every request and during the refetch.

### Related files

| File | Purpose |
|------|---------|
| `shared/context/uploadQueueDefs.ts` | `UploadJob` interface |
| `shared/context/UploadQueueContext.tsx` | Provider, queue logic, notifications |
| `shared/components/UploadQueueManager.tsx` | Header dropdown UI for the queue |

## Data Flow

```
Login Flow:
  useTtcAuth.addAccount()
    → invoke('ttc_open_login')     → Clears TTC webview cookies, opens the login window
    → poll invoke('ttc_check_session') every 2s
    → session cookie accepted by /account → account (username, display name) upserted,
      made active, saved to ttc_accounts.json → TtcWorkspace remounts for that account

Upload Flow (Queue-based):
  useTtcChapters.handlePickFolder()
    → Tauri dialog → invoke('ttc_read_folder_files') → FolderFile[] (name + text)
    → Sort "Tên chương"/"Thứ tự file": files joined and split on "Chương X" headings
    → Sort "Thứ tự file" + "Dòng đầu = tên chương": each file is one chapter,
      first non-empty line is the title (splitFilesByFirstLine)
    → "Tên chương" then sorts the WHOLE chapters by title (naturalTitleSort) and only then lays out
      their parts, so two chapters with the same title never interleave their parts
      (utils/localChapters.ts; the server of "Update-Board Server" cuts the same way)
    → ParsedChapter[] rendered in UI
  A story the update-board server publishes (engine.lockReason) is shown in mode "Nổi bảng qua server":
    no upload button here, its folder goes to the server instead
  useTtcChapters.handleUpload()
    → addJob(options, bookTitle) into UploadQueueContext
    → UploadQueueContext.processNextJob()
      → invoke('ttc_upload_chapters', { options, jobId })
      → Backend posts batches of ≤100 chapters; each answer is read by read_batch_reply
        (wait, renew tokens, or refuse: see "Batch replies")
      → Backend emits 'ttc://upload-progress' events with job_id
      → Context updates matching job's progress
    → On completion/error: native notification + status update
    → Next pending job auto-starts

  Cancel: handleCancelUpload()
    → emit('ttc://cancel-upload-{jobId}')
    → Rust AtomicBool flag checked during delays → returns Err

Download All Flow:
  DownloadAllModal → addJob(options)
    → DownloadQueueContext processes queue
    → invoke('ttc_download_all_chapters', { options, jobId })
    → Backend emits 'ttc://download-all-progress' events
    → Cancel via 'ttc://cancel-download-{jobId}' event
```

## Create Story + AI Fill

"Đăng truyện mới" on the book list opens `CreateBookModal`, a port of the `/dang-truyen` form on TTC. The **AI fill** needs only the source link (a book page or, where the site allows it, a chapter page): everything else is read from the source site and translated by the configured model.

### Flow

```
CreateBookModal → useCreateBook
  load:    ttc_fetch_html('/dang-truyen') → parseCreateBookPage()
             → csrf token, option lists (category + 3 sub_categories), display name, posting rules
  AI fill: detectSource(link)                      (sources/detect.ts — Fanqie / QQ / Qidian / Qimao / SFACG / Faloo / JJWXC / Ciweimao)
             ?? detectChapterLookup(link)          (chapter-only link: fetch the chapter page for the book id)
             → source_fetch_text(fetchUrl)         (Rust, allowlisted hosts)
             (+ extraFetchUrl, best effort)        (SFACG: tags live on a second page)
             → parse{Fanqie,Qidian,Qq,Qimao,Sfacg,Faloo,Jjwxc,Ciweimao} → SourceBook
             → fills chinese_title, chinese_link (canonical), author_original, author (Hán-Việt reading, `phienAm/`)
             → source_fetch_image(coverUrls…)      (background; pending cover, kept in memory)
             → buildFillPrompt() → generateJson(): ai_generate_json | agy_generate_json (Rust) → parseFillResponse()
             → fills title, gender, category, sub_categories, description
  submit:  buildCreateBookFields() → ttc_create_story(fields, proxy) → { success, message, redirectUrl }
             (proxy: createStoryProxy(settings.ttcProxy); null = direct)
             → bookIdFromRedirect(redirectUrl) → ttc_upload_cover(bookId, pending cover)
```

### Sources

| Source | Link forms accepted | Metadata is read from | Signing |
|--------|--------------------|-----------------------|---------|
| Fanqie | `fanqienovel.com/page/{id}`, share links with `book_id=` | `window.__INITIAL_STATE__` in the book page | none |
| BookQQ | any `*.qq.com` book page (bid or `1e9 + bid`) | `detailadr.reader.qq.com/book/queryDetailPage` (public JSON) | none |
| Qidian | `qidian.com/{book,info,chapter}/{id}` on any subdomain | SSR page context of `m.qidian.com/book/{id}/` | none |
| Qimao | `qimao.com/shuku/{id}/`, chapter `shuku/{id}-{chapterId}/` | markup of the server-rendered book page (its `__NUXT__` state is a JS program, not data) | none |
| SFACG | `book.sfacg.com/Novel/{id}/[…chapter]`, `m.sfacg.com/{b,i}/{id}/`, chapter `m.sfacg.com/c/{chapterId}/` | `m.sfacg.com/b/{id}/` (full synopsis) + `book.sfacg.com/Novel/{id}/` (tags) | none |
| Faloo | `faloo.com/{id}.html`, chapter `{id}_{n}.html`, chapter list `html_{prefix}_{id}/` | `b.faloo.com/{id}.html`: Open Graph tags (declared with `name=`) + markup. **GB2312**, decoded in Rust | none |
| JJWXC | `onebook.php?novelid={id}[&chapterid=n]`, mobile `/book2/{id}[/{chapter}]`, on any `jjwxc*` domain | `app.jjwxc.net/androidapi/novelbasicinfo` (UTF-8 JSON; the web pages are GB18030 HTML) | none |
| Ciweimao | `{www,mip,wap}.ciweimao.com/book/{id}` | `www.ciweimao.com/book/{id}`: Open Graph tags + markup | none |
| sangtacviet (mirror) | `/truyen/{faloo,qidian,fanqie,ciweimao,jjwxc,sfacg,qimao}/{n}/{id}/` on **any** host (the mirror moves between domains and bare IPs) | the original site, resolved from the path | none |

`www.qidian.com` answers HTTP 202 with a JS probe, so the mobile site is used; no signing worker is involved. A Fanqie chapter link (`/reader/{itemId}`) carries no book id and is rejected.

Chapter links are normalized to the book: most carry the book id in the path. `m.sfacg.com/c/{chapterId}/` does not, so `detectChapterLookup` + `sfacgBookIdFromChapter` read it from the back link of the chapter page (one extra fetch).

Non-UTF-8 pages: reqwest is built with its `charset` feature, so `Response::text` decodes by the charset in the `Content-Type` header (Faloo declares `gb2312`). A source that declares its charset only in a `<meta>` tag would still come out garbled; JJWXC is such a site, which is one reason its JSON endpoint is used instead.

JJWXC links are accepted on any `jjwxc*` domain (mirrors, renamed or dead domains): only the novel id is read from the link, and the request always goes to the allowlisted `app.jjwxc.net`.

www.qimao.com sends folded response headers (lines starting with a space), which hyper rejects by default; `ttc::client::build_http_client` enables `http1_allow_obsolete_multiline_headers_in_responses` for the shared client.

### Key design decisions

| Decision | Rationale |
|----------|-----------|
| **Fetch in Rust, parse in TS** | The webview cannot call the sites (CORS; WAFs reject a webview `Origin`). Parsing stays in TS where it is unit-tested against fixtures |
| **What the Rust fetchers may reach** | `source_fetch_text` only talks to an allowlist of metadata hosts. `source_fetch_image` cannot use a host list, because covers are hot-linked from anywhere (JJWXC authors use Baidu, Weibo, image hosts): it accepts any **public https domain** (no IP literal, `localhost` or intranet name), re-checks every redirect hop through its own client, and requires the body to be an image by its magic bytes. Neither is a general-purpose proxy |
| **A new book resets the form** | The hook remembers which source book the form was filled from. Filling from a different book first clears every AI-derived field and the cover taken from the previous book (a cover the user picked from disk is kept), so a failed AI call or cover download cannot leave one book's translation next to another book's source fields. Re-filling the same book keeps everything |
| **Model reply that is not quite JSON** | `repairJson` fixes what models outside a strict JSON mode get wrong in long text fields (raw line breaks, plain double quotes in dialogue, trailing comma); it runs only after a strict parse fails. A reply cut off by the output limit (`MAX_TOKENS` / `length`) is still used when its first JSON object was closed before the cut (Gemini JSON mode can keep emitting whitespace after the closing brace until the limit); otherwise the error says where the tokens went (reasoning vs answer, from the provider usage) and quotes the end of the answer, because a model that thinks at length can spend the whole limit a hub sets before answering, which a retry does not fix. A reply that still cannot be read is quoted in the error |
| **Option lists from the live form** | Categories come from the TTC page, not a hardcoded list; the picks of the model are validated against them and anything else is dropped |
| **Model reply is untrusted** | `parseFillResponse` accepts bare / fenced / prose-wrapped JSON, title-cases names, and never throws on a bad category (it leaves the field for the user) |
| **Cover is pending until the story exists** | TTC uploads covers per story id, so the image is held in memory and uploaded right after `ttc_create_story`; a failed cover upload is reported without hiding that the story was created. The gateway of TTC sometimes answers the cover request with HTTP 504 after the story went through, so both `CreateBookModal` and `EditBookModal` keep the cropped image and offer "Thử lại tải ảnh bìa": only the cover request is repeated, never the create form |
| **Cover download tolerates a flaky CDN** | The cover CDNs (byteimg especially) can stall or drop a cold connection from outside mainland China. Each source yields ordered `coverUrls` (Fanqie: `…~tplv-shrink:640:0.image` first, `origin/…` as fallback; Ciweimao: the same path on `c1.kuangxiangit.com` first, because the `e1`/`e2` hosts its pages link time out from abroad; Baidu-hosted covers: a `@w_600,q_80` rendition first, about 100KB instead of a multi-megabyte original); Rust retries transient failures (connection errors, 5xx, 429) once per URL; the download runs in the background, and the form offers "Tải lại ảnh bìa gốc" when every candidate failed. Errors name the cause (`net::describe_request_error`) instead of reqwest's bare "error sending request" |
| **`ttc_create_story` returns the JSON answer of TTC** | `Accept: application/json` makes TTC answer `{ success, message }`; its message (duplicate story, banned words) is shown verbatim. A non-JSON answer (login page) is an error, not a silent success |
| **Proxy for the create form only** | TTC limits the stories created from one IP. Settings → TTC Uploader → "Proxy khi tạo truyện mới" (`AppSettings.ttcProxy`) sends the `POST /dang-truyen` alone through an HTTP(S) proxy: the form page, the copyright check, the cover and every other request stay direct (a rotating proxy billed by traffic gains nothing from them). `ttc/proxy.rs` builds a one-off client with the login as basic auth (percent-decoded). Turned on with an unusable address, the create button is disabled and nothing is sent: going direct would meet the limit the proxy is there for. Errors name the proxy's host only; the address and its login are scrubbed from every text |
| **Re-fill an existing story** | `EditBookModal` reuses the create-story machinery through `useSourceRefill`, keyed on the story's "Link gốc": "AI điền lại" reads the source again and puts the author (read from the original name, see below), category, sub-categories and description into the form (the model's title is only offered, never applied quietly); "Tải ảnh bìa từ nguồn" downloads the cover again and sends it through the cropper like a picked file. A cover upload no longer closes the modal (the user may still be editing); closing after one refreshes the list |
| **Edit a story waiting for approval** | TTC keeps every field of a pending story editable (title, type, gender, length, Chinese title and link, original author); once approved only author, categories, description and status stay open. `EditBookModal` gets `pending` from the list (`isPendingApproval`) and then shows the fields of the create form (shared: `BOOK_TYPE_OPTIONS` / `GENDER_OPTIONS` / `LENGTH_OPTIONS` in `constants.ts`, `TitleCaseInput`); "Sáng Tác" hides the Chinese source, as on TTC. `fetchEditBookForm` reads each field as the page posts it (`FormData`, falling back to a disabled control), so the type comes out right whether it is a select (pending) or an input; sub-categories keep their position |
| **Content filters** | A provider can refuse the prompt itself: hubs in front of Gemini return the refusal as the reply text ("The prompt could not be submitted. The prompt contains sensitive words..."), the Gemini API as a block reason. `isContentBlock` recognizes both. Romance synopses are the usual trigger and these filters cannot be configured away, so `aiFillBook` repeats the request once without the synopsis: every field but the description is still filled, and the form says why the description is empty. A refusal of that second request is reported as what it is, not as a JSON error |
| **Author's name** | Never from the AI, which tends to translate the meaning. `phienAm/phienAm.ts` reads the original name character by character with Quick Translator's table (`ChinesePhienAmWords.txt`, copied as it is, ~290 KB, loaded on first use). In the create form the shown name follows the original one, read from the source or typed, until the user types a shown name of their own; in the edit form "AI điền lại" sets it |
| **Translation house style** | `ai/styleGuide.ts` is a condensed version of the base prompts of the QT AI translator (quick-translator-engine, `qt-ai-core/prompts/prompts.json`): faithful translation, natural Vietnamese instead of character-by-character Hán-Việt, register chosen by setting (ancient vs modern). The narrator is always "ta" and "tôi" lives only inside dialogue; titles never use "Tôi" (`titleUsesToi` warns when the model slips). Requested deviations: "cha" instead of "bố" everywhere, "nương" / "mẫu thân" instead of "mẹ" in ancient settings |
| **AI call in Rust** | OpenAI-compatible hubs rarely send CORS headers. Gemini uses `generateContent` with `responseMimeType: application/json`; OpenAI-compatible uses `chat/completions` with `response_format: json_object` |
| **Two engines: API key or agy** | Settings → AI → Động cơ. `agy` is the Antigravity CLI on the user's machine: no key, it answers with the Antigravity quota of the Google account signed in to agy, so it still works when a paid API or hub is down. `generateJson` (`ai/client.ts`) is the only place that picks; create-story fill, re-fill and the Mèo Truyện picks all go through it, and the content-filter retry without the synopsis applies to both engines. `agy_generate_json` runs agy once in an empty temp folder (no console window, no `--dangerously-skip-permissions`), writes the prompt to **stdin** as one stream-json message (system and user joined: agy takes no system prompt of ours; a long prompt on the command line would hit the 32K Windows limit), reads the `result` event (`status`, `response`, `error`), then deletes that conversation with `agy conversations clean -y <id>` (agy never deletes its own; only the reported id is touched) and the temp folder. Limits: agy's `--print-timeout 5m`, a 6-minute kill after that. Each call costs about 12K input tokens of agy's own agent prompt on top of ours. Spec: `docs/superpowers/specs/2026-12-03-ai-agy-engine-design.md` |
| **Explicit output limit on OpenAI-compatible requests** | A request without a limit gets the hub default, which counts reasoning: one hub in front of `gemini-3.8-flash` cut every reply at 4501 tokens while the model spent 5 to 7 thousand thinking about one synopsis (the hub ignores `reasoning_effort` and reports no `reasoning_tokens`). `openai_body` sends 32768 as `max_completion_tokens` to api.openai.com (its reasoning models reject `max_tokens`) and as `max_tokens` elsewhere; an HTTP 400/422 that names the parameter is retried once without it, for models with a lower ceiling. The Gemini API already defaults to the model maximum, so `gemini_body` sets none |

### Related files

| File | Purpose |
|------|---------|
| `components/CreateBookModal.tsx` | Form UI (fields mirror the TTC form, "Aa" title-case buttons, cover, rules) |
| `hooks/useCreateBook.ts` | Form state, AI fill, copyright check, pending cover, submit |
| `createBookApi.ts` | Page parsing, field building, submit, `/api/check-copyright` |
| `sources/` | `detectSource`, per-site parsers, `fetchSourceBook` |
| `ai/` | `buildFillPrompt`, `parseFillResponse`, `aiFillBook`, `generateJson` (engine choice) |
| `src-tauri/src/novel_source.rs` | `source_fetch_text`, `source_fetch_image` |
| `src-tauri/src/ai.rs` | `ai_generate_json` |
| `src-tauri/src/agy.rs` | `agy_generate_json`, `agy_status` (Settings → AI) |
| `features/settings/components/AgySettingsSection.tsx` | agy status, install steps, model list, path |
| `src-tauri/src/ttc/books.rs` | `ttc_create_story` |
| `src-tauri/src/ttc/proxy.rs`, `proxy.ts`, `features/settings/components/TtcProxySettingsSection.tsx` | Proxy of the create form: parsing and scrubbing (Rust), off / on / bad (TS), its settings block |

## Multiple Accounts

The app keeps every TTC account the user logged into; one is active at a time (`AccountSwitcher` in the header: switch, "Thêm tài khoản", "Đăng xuất tài khoản này").

- **Identity**: `/account` carries `socketUsername` (stable key) and `displayName` in `window.PAGE_DATA` (`accounts::parse_account_page`). The same request is the validity check: an expired cookie gets the login page instead.
- **Pinned jobs**: `UploadOptions.account` / `DownloadAllOptions.account` are set to the active username when a job is queued; `ttc_upload_chapters`, `ttc_download_all_chapters` (and the `ttc_fetch_chapters` / `ttc_download_chapter` calls it makes) resolve the cookie with `get_session_for`. A job whose account was logged out fails with a message naming the account. The queues show `@username` per job.
- **Switching** remounts `TtcWorkspace` (keyed by username), so nothing of the previous account survives in the UI.
- **Expired account**: marked `needsLogin`, never deleted; "Đăng nhập lại" opens the login window and the new cookie replaces the old one for the same username.
- **Login moment**: `loggedInAt` (epoch ms) is set when a login through the window is accepted and belongs to that cookie; verifying the same cookie keeps it, accounts saved before it existed have none. The update-board server compares it with its own to decide whether this machine's cookie is newer ("Cookie sync" in "Update-Board Server").
- **Cookies stay in Rust**: the frontend gets `{ username, displayName, needsLogin, loggedInAt }`; `board_sync_account` takes only the username and reads the cookie (`TtcSession::account_for`).

## Settings Store (desktop)

`usePersistentState` (formerly `useLocalStorage`) reads and writes through `shared/utils/persistentStore`. On desktop that is `user_data.json` in the app data dir (Rust `user_store`): loaded into memory before the first render, writes sent to Rust one at a time in call order. The first run copied every webview localStorage key into it (`user_store_import` refuses to run twice); localStorage was left as it was. On the web nothing changed.

## Pending Stories: Badge + Delete

The list JSON (`/my-stories?...&ajax=true`) carries `approved` per story. `approved === false` means the story is still waiting for a moderator: `BookCard` shows a "Chờ duyệt" badge and, only then, a delete button (same rule as the status column on the site).

Deleting uses `POST /xoa-truyen/{id}` with the session CSRF token (form field `_csrf`). The site no longer renders a button for it, but the route is served. Details worth knowing:

- `/my-stories` has no CSRF token, so `ttc_delete_story` reads it from the `/dang-truyen` form first.
- TTC answers with a 302 to `/my-stories` and reports the outcome there as a flash message in `window.PAGE_DATA` (`successMsg` / `errorMsg`). reqwest follows the redirect, and `interpret_delete_result` maps the landing page to `Ok(Some(msg))`, `Ok(None)` (no message: re-check the list) or `Err(msg)`.
- The route and its error path were verified against the live site with a non-existent story id. Which stories TTC actually allows to be deleted is decided by TTC; its answer is shown unchanged.
- `DeleteBookModal` asks for confirmation first: the delete is irreversible.

## Abandon Check ("Check vô hố")

TTC treats an ongoing ("Đang ra") story with no new chapter for 12 days as abandoned; another translator may then claim it. Re-uploading any existing chapter resets the date, so the toolbar button "Check vô hố" opens `AbandonCheckModal`, which re-uploads chapter 1 of each story the user picks.

```
AbandonCheckModal → useAbandonCheck
  ttc_fetch_books(status=ongoing, every page)  → rows sorted by days since last_chap_updated
  per story, one at a time:
    pending approval / 0 chapters on TTC       → invalid
    no folder picked *for this book*           → invalid (the global folderPath is ignored on purpose)
    ttc_read_folder_files → parseLocalChapters(book settings) → chapter with index 1, else invalid
    ttc_fetch_chapters(page 1, limit 1)        → title differs from the folder: warning, not preselected
  Reup → addJob(one chapter, price rules of the book, pinned to the active account) per story → UploadQueueContext runs them in turn
```

- The folder is split in a Web Worker (`utils/localChapters.worker.ts` via `utils/chapterParser.ts`; only chapter 1 comes back): splitting a 1000-chapter novel takes about a second, which froze the modal when it ran on the main thread story after story.
- `utils/localChapters.ts` holds the folder → chapters parsing and the VIP price rules, shared with `useTtcChapters`, so the re-uploaded chapter 1 is exactly what "Đồng bộ" would upload. In name-sort mode whole chapters are sorted before their parts are laid out, so chapter 1 is the first original chapter by title.
- A story the update-board server posts is left alone, with the reason in the row: a listed story that is `running`, or one that is locked without being listed (being launched, or the server may have it). A listed story that is paused, caught up or failed is not being posted and is checked as usual.
- `utils/abandon.ts`: `ABANDON_DAYS` (12), day count and risk level. Only stories at least N days without a chapter are preselected (default `DEFAULT_REUP_FROM_DAYS` = 7, adjustable in the modal, kept in localStorage `nk_ttc_reup_from_days`). The rule lives on TTC; change the constant if TTC changes it.
- Several reup jobs start back to back, and TTC has answered `/dang-chuong/{id}` with HTTP 500 in that situation. `ttc_fetch_upload_tokens` retries connection errors, 5xx and 429 (3 attempts, 3s then 6s) and logs the status and body of every failure. A failed reup can be selected and queued again from the modal.
- `addJob` of the upload queue returns the job id, so the modal shows the status of the jobs it queued.

## Book List: Tabs and Source Filter

The list is loaded whole for the status filter and the search (`useTtcBooks` → `fetchAllBooks`, 200 stories per page, TTC's own search), then everything else is local (`useBookTabs`, `utils/bookFilters.ts`): tabs, source filter and pages, so counts and pages are right whatever the filter.

| Tab | Shows |
|-----|-------|
| Tất cả | the list as TTC returns it |
| Dịch / Convert | the type the story was posted with (`type`: `truyen-dich` / `truyen-cv`); "Sáng Tác" stories are only in "Tất cả" and the tabs below |
| Nổi bảng | stories the update-board server lists, whatever their status there; each card adds its progress and last error (`BoardStoryNote`) |
| Chờ duyệt | `approved === false` |
| Chưa có chương | `total_chapters === 0` |
| Chưa chọn folder | no folder in the settings of that very story |
| Chưa đồng bộ | folder ahead of TTC, latest chapter different, or folder unreadable |

- **Source filter**: the source of a story comes from its `chinese_link` (`utils/sourceSite.ts`: short names of `SOURCE_LABELS`, the host for other sites, "Không có nguồn" without a link). Several sources can be picked; none = all. Tab counts follow it; source counts follow the open tab but not the source filter (every source stays pickable, in a fixed order; one with no story in the tab is disabled).
- Each card names the type next to the title (`BookTypeBadge`: Dịch, Convert, Sáng tác).
- **"Chưa đồng bộ"** compares each folder with what the list already says (`utils/folderSync.ts`: number of chapters and title of the latest one), with no request to TTC. Folders are read only while the tab is open (`useFolderSyncStatus`, one at a time in the parser worker) and a result is kept until the folder, the parse settings or the story on TTC change. An older chapter edited in the folder is not seen here: "Quét chương mới" reads every chapter on TTC.
- `SourceLink` shows the source on the card and in the book header and opens it in the default browser (`shared/utils/openExternal.ts`: shell plugin, web pages only).

## Sync Scan ("Quét chương mới")

The toolbar button "Quét chương mới" opens `SyncScanModal`: every story whose folder is ahead of TTC (new chapters) or differs from it, with the uploads queued in one go.

```
SyncScanModal → useSyncScan
  fetchAllBooks('ongoing,full,paused')          → only stories with a folder picked *for this book*; the others are counted
  per story, one at a time:
    ttc_read_folder_files → worker allChapters(book settings)   → nothing parsed: invalid
    fetchAllChapters(bookId)                                     (pages of 1000, sorted)
    compareChapters + planSync (utils/syncCompare.ts):
      no changed chapter, N new  → 'new'      upload the chapters after the last one on TTC (append), preselected
      first changed chapter X    → 'changed'  upload X..end of the folder (overwrite), NOT preselected;
                                              the row shows the first differing titles
      otherwise                  → 'synced'   (says when TTC has more chapters than the folder)
  a story the update-board server publishes (listed by the engine) is not compared by this code:
    busy with a command of the engine                     → 'server-busy'
    refresh at the start of the scan failed               → invalid, with its error text
    otherwise engine.check(book, account) (folder vs server vs TTC):
      same                                               → 'synced'
      only new chapters / folder changed / story in error → 'server-new'
      overwrite or shrink (what the push would destroy)  → 'server-changed'   NOT preselected (only 'new' and 'server-new' are)
  a story locked without being listed (being launched, or the server may have it) → invalid with the lock text
  Upload → addJob(chapters, price rules of the book, pinned to the active account) per story;
           engine.push(book, digest) for 'server-new' / 'server-changed' (it goes to the server, never to TTC)
```

- `compareChapters` is the analysis the "So sánh & Upload" tab always used (same position, title or > 3% word count difference), moved out of `ResyncComparisonTable` so the scan and the tab cannot disagree. The tab now resets its page while rendering instead of in an effect (same behavior; `react-hooks/set-state-in-effect`).
- `utils/ttcLists.ts`: `fetchAllBooks(status)` and `fetchAllChapters(bookId)`, shared with the abandon check and the sync page.
- The worker (`localChapters.worker.ts`) gained `allChapters`, `manifest` and `manifestInfo` (the folder as original chapters, and their digest and count only: the text of a long novel does not cross back); only the chapters to upload are kept in the row.
- The scan refreshes the server's lists first and settles them before the first story. At the button each selected story is looked at again: one the server took since the scan is skipped and the notice says how many.
- Pushes to the server run through the engine's command queue, which also lists the busy stories, so a row shows a push that another scan or page started. Each outcome is told on its row; when the user closed the modal (or scanned again) before the end, one desktop notification tells the whole batch. A push whose digest no longer holds (`check_again`, or the story left the server) can only be offered again by a new scan. A push is allowed when the story has unsaved local settings: it sends chapters only, and the server cuts with its saved ones.
- Filter tabs (Tất cả / Chương mới / Chưa đồng bộ / Đã đồng bộ / Lỗi) only change what is shown: "Chọn tất cả" applies to the open tab, picks made in other tabs stay and are uploaded too. A push to the server sits in the tab of the upload it replaces (`server-new` with "Chương mới", `server-changed` with "Chưa đồng bộ").

## Download ("Tải toàn bộ chương")

`src-tauri/src/ttc/download.rs`. TTC refuses a reader who opens chapter pages too fast, and up to 1.8 every chapter refused was skipped while the download said "Thành công": one lock cost dozens to hundreds of chapters in a row.

**The limit, measured on 2026-12-12** with one account (reads only, `/sua-chuong`):

| Pages | Pace | Outcome |
|-------|------|---------|
| 240, one at a time | pauses of 1000, 500, 250, 100 ms: 41 to 111 a minute (replies in about 0.4 s) | never refused |
| 5 at once, pause 100 ms | 354 a minute | refused after 120 pages, 21 s in: HTTP 429, `Retry-After: 39`, "Bạn đang đọc quá nhanh … Vui lòng chờ: 39s" |

21 + 39 = 60, so about **120 pages in a minute that starts with the first one**, then nothing until it is over. (Seen once; whether it counts per account or per address is not known.) The chapter list (1854 chapters) came out the same in pages of 100 and of 1000.

- **Pace.** Three chapters at once, 600 ms for each on average (`CHAPTER_EVERY`): 100 a minute, whatever the latency. The options for threads and delay are gone: the faster ones only led into the lock.

- **Tries.** 429 waits as long as TTC says (`Retry-After`, else "chờ Ns" in the page, else at least 15 s), network errors, 5xx, 403, an empty chapter and a page that is not the chapter wait 2, 5, 10, 20, 30 s; 404 and the like are final. After the first setback the download goes on one chapter at a time, 1.2 to 5 s for each.
- **Last round.** Chapters that used up their tries are asked for once more at the end. The merged files are written after that, so a late chapter is in its place (and an existing file is replaced, not appended to).
- **Giving up.** Three chapters in a row without success stop the download (TTC is down), a login page stops it at once.
- **Report.** `DownloadReport`: what is missing with its reason, `setbacks` (how often TTC pushed back, by reason), `stopped`, and `absent` (numbers TTC's own list skips). The downloads page shows all of it; "Thành công" means every listed chapter is in the files.
- **Names.** `sanitize_filename` also removes control characters and cuts titles to 120 characters: Windows refuses the file otherwise, and the chapter was lost every time.

## Revenue ("Doanh thu")

Today's revenue of the active account sits in the app header on the TTC page only (`RevenueTicker`; the sync itself runs on every page) and runs up as it is read; a click opens `RevenueModal` (last 7 days, any day, hours in Vietnam time, stories). The modal is portaled to the body: the header has a `backdrop-filter`, which would make it the containing block of a `fixed` overlay.

**Source.** TTC has no revenue page: every sale is a notification in the "Tài chính" tab, `/thong-bao?type=purchase&page=N` (50 per page, newest first, server-rendered). Income reads `💰 Nhận <b>90 hoa</b> từ lượt mua chương 59 - <b>Title</b>`, for a bulk sale `… từ lượt mua 10 chương - …`, and for a gift `🎁 Nhận được <b>180,000 hoa</b> tặng cho <b>Title</b>` (a gift adds hoa but no purchase; amounts use `.` or `,`). Bulk sales and gifts can outweigh a whole day of single sales, so a day keeps their own tallies (`bulk`, `gifts`) and the modal shows them next to the total. Files of an older `LEDGER_VERSION` are ignored and rebuilt from TTC. The UI does not repeat "giờ VN" (all users are in Vietnam), but days and hours are still computed in UTC+7.

The modal has a fixed height with the day controls pinned, the top 10 stories with a "Xem thêm", and a hand-built chart (`HourChart`, no chart library: one 24-bar series; revisit if zooming or multi-series charts are needed). The story id is in the `onclick` (`/truyen/27412`). The page only shows "2 phút trước", but the id (`1793719900176_kjua`) starts with the creation time in epoch ms (it matches `time` of `/api/notifications/latest` to a few ms). The tab also lists spending ("Bạn đã đề cử … Trừ 10.000 hoa"), which is not income.

**Retention.** TTC keeps about the last 5000 notifications of an account (all types together), i.e. about a week at current volume. Older days exist only in the app's ledger, so it syncs on every start.

```
revenue/
  vnTime.ts          Vietnam days/hours (UTC+7, fixed)
  parsePurchases.ts  one page → entries {id, ts, income | null}, last page number
  ledger.ts          DayStats (hoa, count, hours[24], stories), covered spans, dayCoverage
  syncWalk.ts        walkPurchases: newest → back to the last sync (all pages on the first run)
  store.ts           files via Rust (ttc::revenue): sync.json + one file per month; commit journal
  revenueEngine.ts   per account: sync on start, then at its pace, midnight rollover; useSyncExternalStore
  revenueEngines.ts  one engine per saved account
  RevenueProvider / RevenueTicker / RevenueModal / useCountUp
  report.ts          a range of days → totals, per story, columns of a chart, order of the stories
  useRevenueDays / DailyRevenue / RevenuePage   the page "Doanh thu" (/doanh-thu)
```

- **Page "Doanh thu"** (`/doanh-thu`, sidebar, desktop): the stories of one account, or of all of them together (`mergeReports`: a day is complete only when it is for each account), over a range (7 / 30 days, this / last month, everything, or two dates), from the ledgers alone. Sortable by name, hoa, purchases and last day; a press on a story opens its own chart under the row. `engine.loadDays` reads the month files of the range. A day the app could not sync is not a day without sales: `buildReport` marks each day `full` / `partial` / `none` from the covered spans, the chart draws them apart, and the averages leave out days without data. A column is a day up to 92 days, then a week, then a month (`binsOf`).
- **Files, not `user_data.json`**: `<app data>/revenue/<username>/<YYYY-MM>.json` (daily totals, ~1–3 KB a day) and `sync.json`. `user_data.json` is read whole before the first render and rewritten on every settings change.
- **Covered spans.** `sync.json` lists the spans of time whose purchases are all counted. A walk reads from page 1 until it passes the edge of the last span (`min(last sync, newest entry seen) − 10 min` overlap; ids counted in the overlap are kept in `recentIds`, so late-listed entries are counted and nothing twice). Entries pushed to the next page by new sales while reading are skipped by id. Closing the app before midnight loses nothing: the next start reads the hole (evening, midnight, morning) and puts each sale on its own day and hour. If the list ends before the last sync (app not opened for ~a week), the time in between is lost and stays a visible gap; `dayCoverage` tells the modal which hours of a day are missing.
- **An account without sales.** TTC drops its old notifications until the list is empty, so a walk has nothing to connect to. It still counts as connected when the last sync is less than a day old and the newest notification known is more than a day old (`SURELY_LISTED_MS`); a younger one that is gone leaves a hole, as before. `closeEmptyGaps` joins, when the ledger is read, the two-minute holes that versions up to 1.8 left.
- **Exactly once.** A walk writes nothing until it is done (a walk cut short is simply done again). The commit first writes the new state plus the incomes to `sync.json` as a journal, then adds them to the month files (which remember the commit id), then clears the journal; `readSync` finishes a journal left by a crash.
- **Every account.** `RevenueEngines` (in `RevenueProvider`, driven by `ttc://accounts-changed`) keeps one `RevenueEngine` per saved account, not only the active one: TTC drops notifications after about a week, so a seldom used account would lose days. The active account is read every 2 min, the others every 10 (`setPace`), and at once when the page shows them (`refreshIfOld`). An account that is logged out is stopped; `stop` drops a running walk before it writes. The header ticker shows the active account. `ttc_fetch_purchases` takes the account explicitly.
- Read only: the walk never marks notifications read or deletes them. Turning off "mua chương" notifications on TTC, or deleting them, removes the data the ledger is built from.

## Update-Board Server ("Nổi bảng qua server")

TTC lists the stories that just got a chapter on its update board. Uploading 300 chapters at once puts a story there once; posting them bit by bit keeps it there. Per story, the sync page offers "Cách đăng": **Đăng ngay** (the normal upload) or **Nổi bảng qua server**; only one is active. For the second, NovelKit hands the story to the server `https://ttc.vn-converter.org` (repo `ttc-uploader`, a Cloudflare Worker): its original chapters (not split by word count), its settings and the TTC login. The server cuts the chapters with those settings and posts them to TTC every 12 hours, NovelKit closed or not; TTC stays the state (a chapter on TTC that differs from the server's is overwritten by it). It needs an API key issued by the server's owner: Settings → "Server nổi bảng" (`AppSettings.boardServer.apiKey`, global only, plain text in `user_data.json`; "Kiểm tra key" calls `board_me`).

```
src/features/ttc-uploader/board/        BoardProvider (App, desktop)
├── boardEngine.ts    BoardEngine: lists, locks, commands, alerts. A store for useSyncExternalStore, saved as nk_ttc_board
├── cookieSync.ts     which TTC cookies go to the server
├── boardState.ts     the 10 shared settings, mirrorPatch / diffSettings, alertsOf, the saved state
├── folderCheck.ts    checkFolder, readFolder, agreementOf (the digest)
├── client.ts         boardClient: invoke wrapper, BoardApiError, isRefusal, describeBoardError
├── format.ts         badge, next turn, texts of a push and of its risks
├── useOpenStoryRefresh.ts   asks the server every minute while a locked story is open
└── types.ts          copy of the server's shared/types.ts
BoardProvider.tsx     wires the engine to the settings, the accounts-changed and push-progress events
components/BoardBookControls.tsx   toolbar of an open story in mode "Nổi bảng qua server"
components/BoardAlerts.tsx         banner above the book list
src-tauri/src/board_server.rs      the HTTP calls, the push
```

### Flow

```
check(bookId, account)                       changes no story; a refresh it may trigger can still sync a cookie
  wait for lists of this key (refresh) → read folder (worker manifestInfo, cut with the settings the SERVER has
  for a listed story, this machine's for a new one) → (unless `same`) every chapter on TTC (fetchRemote) → compareChapters
  → invalid { reason } | same (nothing changed since this machine's last push) | ready { digest, newCount, overwrite, shrink }
  the toolbar asks first when overwrite (chapters on TTC the push replaces) or shrink (folder has fewer than the server keeps)

launch(…, digest)   ("Đưa lên server")     commands run one after another, whatever fails
  agreedFolder   lists current, folder read again, agreementOf(...) === digest, else check_again
  giveCookie     board_sync_account unless the server has the account with status ok
  createStory    POST /api/stories { account, ttcBookId, title, settings: 10 shared + initialBatch + perTurn }
                 story_exists → goes on only if the server's story is cut the same way and has no more originals than the folder
  pushFolder     board_push

push(bookId, digest)   ("Đẩy chương mới", "Quét chương mới")   the same agreedFolder, then pushFolder, no create

board_push (Rust)
  sha256 of each content → POST …/contents/check (≤10 000 hashes a call) → { missing }
  POST …/contents in batches of ≤100 items and ≤4 000 000 bytes of JSON as sent (the server takes 4 MiB); event board://push-progress after each
  POST …/originals { sourceMode, originals: [{ splitOrdinal, title, hash }] } pins the whole list
  missing_contents → start again from the check, once; 409 conflict on the pin → once more
  every call: up to 3 tries, 2 s apart, when the server was not reached, answered 5xx or the reply was lost (all are idempotent); a 4xx is final
  refused before any request: an empty folder (pinning [] would wipe the story), a title over 500 characters (title_too_long:
    the server takes no longer one; usually "Dòng đầu = tên chương" on files without a title line), a chapter that cannot fit a request alone
  a refusal about one content (details.hash: invalid_content, hash_mismatch) is told with the title of its chapter
```

- `sent` counts the texts the server lacked (equal contents are sent once), `total` all original chapters. The progress event's `total` is the texts to send, not the chapters.
- `pushed[bookId]` is the digest of the folder last pushed from this machine; it is cleared when a push starts and set when the answer comes, so a push with no answer is never taken for done. `check` says `same` only when it equals the folder's digest, the server's `originalsTotal` equals the count, and the story is not in `error`: the server may have lost a stored text, and then it needs that very folder again (the push sends only what it lacks).
- **`digest`** (`agreementOf`) = the folder (`sourceMode` + every original's ordinal, title and content, hashed by `cyrb53`: it only tells "changed", the hash the server gets is sha256 from Rust) + the six split settings the check compared with + the server's `originalsTotal` (null: not listed). It stands for everything the user agreed to. `launch` and `push` rebuild it and refuse with `check_again` when it differs, so the engine enforces the agreement, not the UI.
- The engine and the scan allow a push of a story with unsaved local settings: it sends chapters only, the server cuts with its own saved settings, and `check` compared with exactly those. The story page still blocks its "Đẩy chương mới" button while there are unsaved edits (`BoardBookControls`), so the user saves or undoes them first.
- Every command (`check` excluded) is given the key it starts with; it stops with `key_changed` when the key changes before a request or before its answer is used. Switching to another user's key replaces the stored lists (one machine belongs to one uploader).

### Lists, refresh, alerts

`board_overview` fetches `/api/stories` and `/api/accounts` together. The engine asks every `REFRESH_MS` (10 min), at start, when a story is opened (`handleSelectBook`), when a scan starts, and when the key changes (typed keys settle for 800 ms, so a half-typed key is not sent). While the page of a locked story is open, `useOpenStoryRefresh` also asks every minute, except while the window is hidden: right after a launch the server posts chapters every few minutes. Calls made while one is at work share one more question after it; an answer asked for before the lists changed (`version`) is dropped, and the engine asks again. After a successful refresh it syncs the cookies, then raises alerts.

Time limits (`board_server.rs`): 10 s to connect; 30 s in all for `board_me`, `board_overview`, `board_story_parts` and `board_history`, which the server answers by itself, so that one that hangs does not hold up a scan; 120 s for every other call (creating a story and syncing a cookie make the server ask TTC).

Alerts (`alertsOf`): an account `needs_login` ("Cần đăng nhập lại TTC", button "Đăng nhập lại"), and a story in `error` ("Nổi bảng qua server đã dừng", button "Mở truyện"; not when its account needs a login: one alert, not two). Each is shown in `BoardAlerts` while it holds, none while no API key is set; the desktop notification goes out once per alert (`alerted` is saved, also without a key; an entry leaves it when the incident is over). "Mở truyện" may have to look the story up on TTC; pressed for another alert meanwhile, the last press counts.

### Cookie sync

`CookieSync` offers the server the TTC cookies of this machine for the accounts the server already has. Only usernames pass through JS; `board_sync_account` reads the cookie in Rust and sends `{ cookie, userAgent, displayName, loggedInAt }` (`loggedInAt` only when known; if the server refuses it as a time in the future, because this machine's clock is fast, it is sent once more without it). The server checks the cookie with TTC.

| When | Sent | Not sent |
|------|------|----------|
| After every successful refresh (see above) | an account the server has, when the server marks it `needs_login` or the local `loggedInAt` is newer than the server's | the local login is `needsLogin` (TTC refused it already); the local `loggedInAt` is unknown while the server's account is ok; an account the server does not have |
| `ttc://accounts-changed` (login, switch, logout, verification) | the same rule, at once | before the first successful refresh with this key: until then the known accounts may be another user's |
| Launch (`giveCookie`) | the story's account when the server lacks it or has it not ok | the server has it ok, and the lists are for this key |

An offer is remembered as (username, `loggedInAt`) per key and made once. It counts when the server answered it (accepted, or refused with a 4xx other than 401); a lost reply, a 5xx or a 401 does not, and the next sync offers it again. Syncs run one after another, and the launch waits for the one at work (it may be bringing the same cookie).

The login moment (`TtcAccount.logged_in_at`, epoch ms, in `ttc_accounts.json`, shown to JS as `loggedInAt`) is set only by a login through the login window (`ttc_check_session`). It belongs to the cookie: verifying the same cookie keeps it, a different cookie without a login (`ttc_verify_active`, a legacy file) has none (`null`). Accounts saved before it existed have none either.

### Locks

A story is locked when `engine.lockReason(bookId) !== null`. It is the lock, not "the story is in the list", because the server may have a story this machine cannot see:

| Reason | While |
|--------|-------|
| `LAUNCH_LOCK` | a launch of the story waits or runs |
| `STORY_LOCK` | the story is in the lists (saved, so it holds offline and after a restart) |
| `MAYBE_LOCK` | `maybeOnServer`: a create got no clear refusal (lost reply, 5xx, `story_exists`), until a refresh succeeds or "Bỏ liên kết trên máy này" (`forget`, offered only when there is no key or the key is refused; when the server just does not answer, the controls say that clearing the key brings the button) |

| Who asks | Effect |
|----------|--------|
| `TtcUploaderPage` | the story opens in mode "Nổi bảng qua server" (`uploadMode = 'server'`), the other mode is disabled with the lock text, and the toolbar has no upload button |
| `BoardBookControls` | the reverse: a launch is refused while a normal upload of the story is queued or running; a listed story's push is refused while its settings have unsaved edits |
| `useSyncScan` | a listed story is compared with the server and pushed to it (rows `server-new`, `server-changed`, `server-busy`); a lock without the story listed is `invalid` with the lock text; `enqueue` asks again and skips (`locked`) a story the server took since the scan |
| `useAbandonCheck` | a listed story that is `running` is left alone; a paused, caught up or failed one is checked as usual; a lock without the story listed is left alone with its text |

Known gap: a normal upload already queued or running when a refresh finds the story on the server is not stopped (it needs a second machine to happen); the queue in the header still shows and cancels it.

Pausing or removing a story also stops a run of the server that is posting it: the server asks before each batch (up to 100 chapters) whether the story is still there and running. A batch already on its way to TTC may still land after the story is unlocked here.

### "Nổi bảng": following every story

The button on the title row of the book list (posting / total stories) opens `BoardModal`: overall progress, and per story of every account its status, original chapters on TTC out of those on the server, when the next turn comes, about how long until it runs out (`describeStory`: turns left × 12 hours), the last error, and pause / resume. "Lịch sử đăng" is `engine.history` (`board_history`), read when that tab opens and after each refresh of the lists. While the window is open the lists are refreshed at once, then every minute (`useOpenStoryRefresh`).

### "So sánh server & TTC"

Third tab of an open story, shown while the server lists it (`ServerComparisonTable`, `useServerComparison`). It reads `engine.parts` (`board_story_parts`: number, title and word count of each chapter, cut by the server with the settings saved there, also right after they changed) and the whole chapter list of TTC, and compares them with `compareChapters`, the rule the server itself decides with. `ChapterComparisonTable` is the table of this tab and of "So sánh & Upload". `comparisonText` says what follows: which chapters the server overwrites or posts next, or that it does neither because the story is paused, stopped, caught up or without a login. Both lists are read when the tab opens, on "Làm mới", and when the story in the server's lists changed (posted, pushed, settings); a list that cannot be read is an error, never an empty list. Edits in the toolbar that are not saved on the server are not in it.

### What came before: the drip from this machine

Versions 1.5 to 1.8 had "Nổi trên bảng cập nhật": a scheduler in the app posted one chapter of one story every few minutes, only while NovelKit was open and without an API key. The server replaced it. Its plans stay in the user data store (`nk_ttc_drip`) and nothing runs them: `EndedDripNotice` lists them above the book list (how far each got, "Mở truyện", "Đã qua server" for a locked one) and `EndedDripReminder` (App, desktop) sends one desktop notification per start (stories locked by the server are not counted), until "Đã hiểu" removes the key. Nothing is moved to the server by itself: it needs a key, and a pace chosen per story. "Quét chương mới" uploads all the remaining chapters of such a story at once, so until the notice is dismissed it does not preselect it and says why.

### Settings: three copies

A story's settings live in three places, and the difference between them is what the toolbar shows:

| Copy | Where | Written by |
|------|-------|------------|
| Server value | `StoryView.settings` in the engine's lists (`nk_ttc_board`) | the server's answers only |
| Local working copy | the per-book settings (`splitter`: `maxWords`, `minWords`, `roundUp`; `ttcUploader`: the other seven of `SHARED_FIELDS`), what the upload toolbar edits | the user, and the engine mirroring the server (`mirrorPatch`) |
| Unsaved edit | the local copy where it differs from the server value (`diffSettings`); for `initialBatch` / `perTurn`, which exist only on the server, the state of `BoardBookControls` (`paceEdits`) | the user |

- The server's values are the story's real ones. A story seen for the first time takes all ten as per-book values (also the equal ones), so a later change of a global setting is not mistaken for an edit of it. After that the local copy takes only the fields the server changed, and not a field with an unsaved edit (it differs from what the server gave last). While a save is on its way (`saving`), a value that comes back as sent is the server taking it, so the local copy is not overwritten with it.
- Sent only by "Lưu lên server" (`saveSettings`: the changed fields, `PUT …/settings`). A change of a split field (`SPLIT_FIELDS`) always asks first, whatever `originalsOnTtc` says, because it recuts everything and overwrites the chapters on TTC that differ. "Hoàn tác" (`undoSettings`) puts the server's values over the local copy.
- Removing a story ("Gỡ khỏi server": chapters on TTC stay) or finding that it left the lists (removed on the web, 404) writes the last server values over unsaved edits: a later normal upload must cut like what is on TTC.
- "Sắp xếp" and "Dòng đầu = tên chương" (`localSortMode`, `fileFirstLineTitle`) are not server settings: they decide how the folder is read into originals, and a change means the folder has to be pushed again.

### Copies of the ttc-uploader repo

The server cuts the originals itself, with its own copy of the splitting code. The two sides must give the same chapters, in the same order and numbered the same way, or chapter numbers shift on TTC and the chapters in between are overwritten.

| NovelKit | ttc-uploader | Source |
|----------|--------------|--------|
| `chapter-splitter/utils/splitter.ts` (every part carries `chapterIndex`, the source chapter) | `shared/split/splitter.ts` | NovelKit |
| `text-formatter/utils/formatter.ts`, `shared/utils/regex.ts` | `shared/split/formatter.ts`, `regex.ts` | NovelKit |
| `utils/localChapters.ts`: `parseLocalChapters`, `applyChapterPrices` | `shared/split/oracle.ts` (tests only: the answer the server's cut is compared with) | NovelKit |
| `utils/syncCompare.ts`: `compareChapters` | `shared/sync/compare.ts` (reshaped) | NovelKit |
| `utils/originals.ts`: `readOriginals`, `naturalTitleSort` | `shared/split/originals.ts` | NovelKit |
| `board/types.ts` | `shared/types.ts` | ttc-uploader |

After a change, make it in the other repo too and run its tests from PowerShell (`npm test`); `shared/split/equivalence.test.ts` cuts the same folders with the server's `planParts` and with `parseLocalChapters` and compares every part. The headers of the copies name the commit they were taken from.

`readOriginals` runs the real splitter with splitting off, so each part is a whole chapter, and strips the blanks a chapter's text starts with. The server takes a text only when `formatText` changes nothing in it; `formatText` leaves the U+3000 or NBSP indent of a paragraph (the rule in Chinese novel files) alone except at the very start of the text it is given, so the first paragraph of a chapter would differ between the folder and the chapter alone. A first paragraph without its indent is the one difference from what a normal upload of the same folder sends; titles, numbers and word counts are the same. `splitOrdinal` is the position in the folder before sorting by name (`splitFromChapter` is compared with it). In name mode (`localSortMode: 'name'`) `parseLocalChapters` and the server both sort whole chapters by `naturalTitleSort` and only then lay out their parts; sorting the parts one by one would interleave the parts of two chapters of the same title.

### Related files

| File | Purpose |
|------|---------|
| `board/boardEngine.ts` | lists, locks, commands, refresh, alerts |
| `board/folderCheck.ts`, `utils/originals.ts` | what a push would do; the folder as originals and its digest (worker: `manifest`, `manifestInfo`) |
| `components/BoardBookControls.tsx` | launch, push, save, pause, remove; asks before anything destructive |
| `components/BookCard.tsx` | "Qua server" badge and the story's status |
| `src-tauri/src/board_server.rs` | the commands and the push |
| `features/settings/components/BoardServerSettingsSection.tsx` | the API key |

## Mèo Truyện ("Đăng lên Mèo Truyện")

Female stories ("Nữ" in TTC's list, `gender`) get a "Mèo Truyện" button on their card: the story and the chapters of its folder go to meotruyen.com, a romance reading site, as a **draft** published from that site's edit page. The site's import API is the one its own `npm run import` uses (meotruyen repo, `docs/import-format.md`); no zip is built: the same content is sent as JSON.

```
MeoTruyenModal → useMeoTruyenUpload (meotruyen/)
  on open, side by side:
    meotruyen_genres (/api/genres: 11 genres, ~280 tags) ┐
    fetchSourceBook(chinese_link): the source's labels   ┴→ aiPickMeo (ai.ts): genres, tags, editor's note
                                                            + matchSourceTags: tags named exactly by a label
    folder (worker parse, book settings)                  → ParsedChapter[]
    TTC poster (ttc_proxy_image) → cover.ts: centre 3:4, JPEG 600×800 ≤300 KB + 180×240 ≤60 KB
  buildMeoImport (buildImport.ts): TTC story + chapters + picks → open body, chapter texts, problems
  send (importJob.ts runMeoImport): meotruyen_import_open → 409 duplicate_book? → meotruyen_import_send
        (batches ≤100 chapters, ≤4 MB, 3 tries) → meotruyen_import_finalize → MeoLink saved (nk_meotruyen_links, by TTC story id)

MeoResyncModal → useMeoResync ("Sync Mèo Truyện" on the book list, only when this account has linked stories)
  rows: the account's stories with a MeoLink; the user ticks, nothing is ticked at first
  run, one story at a time: meotruyen_genres (once) → folder → cover → buildMeoImport(saved picks)
        → runMeoImport(ownBookId = link.bookId) → MeoLink updated (chapters, date)
```

- **Fields.** Title, Chinese title (required: the site checks duplicates on it and on the source link), author, original author, source link (`chinese_link`, dropped with a warning when it is not http/https), synopsis (TTC's `description` as is), status (`full` → `completed`), `appId` = TTC story id. Translator is left empty: the site uses the token owner's name. The model only picks genres and tags (slugs of the live list; a name is matched too, anything else dropped) and writes the editor's note (≤300 characters, editable). A refusal by the provider's content filter is retried without the synopsis, as in the create-story fill.
- **Source labels.** The book is read again from its source site (`fetchSourceBook`, the reader of the create-story fill: JJWXC and BookQQ through their JSON APIs, Qidian through `m.qidian.com`, the others through their pages). Its labels, with a compound category split (`原创-言情-架空历史-爱情-女主`), go into the prompt, and the site's genres and tags are listed with their Chinese names (`meotruyen/zhNames.ts`, copied from the meotruyen repo's `data/genres.sql`: the site's tags were made from JJWXC-style labels). Tags whose Chinese name is exactly a label are picked without the model (`matchSourceTags`; with JJWXC almost every label matches) and added to its picks; with no model configured they are the only picks. A source that cannot be read only leaves the model with the TTC data.
- **The site's rules, copied.** `meotruyen/rules.ts` copies `formatChapterFile`, the limits and `chapterBatches` from the meotruyen repo (`shared/import.ts`, `shared/text.ts`), so the text sent is exactly what the site's importer would send, and every problem shows before a job is opened: chapters numbered 1..N without a gap (a folder with "bỏ qua N chương đầu" cannot go), no empty chapter, ≤200 KB each, titles ≤200 characters, at least one genre. Keep the copy in step when the site changes those rules.
- **Duplicates and updates.** A story imported before is remembered (`MeoLink`: book id, slug, picks, chapters, date) and its button shows a check. Sending again reuses its picks without asking the model, and when the site answers `duplicate_book` with that same book and nothing to lose (`chaptersDeleted` 0) it is overwritten without a question: chapters with the same number are replaced, new ones added, comments kept. Any other duplicate (or one that would delete chapters) is shown with what an overwrite would cost, and only an explicit "Ghi đè truyện này" sends it.
- **Token.** `AppSettings.meoTruyen.token` (Cài đặt → Mèo Truyện); empty = the `MEOTRUYEN_TOKEN` environment variable, read by Rust. `src-tauri/src/meotruyen.rs` fixes the origin (`https://meotruyen.com`), puts the token in the `Authorization` header only (never in a URL or an error), checks job ids before they go into a path, and returns the site's `{ status, code, message, details }` as the error. The site answers a bad, expired or revoked token with a plain 404.
- **Bulk re-sync ("Sync Mèo Truyện").** For stories re-translated after their import: a list of the account's linked stories (title, chapters sent last time, date of the last sync, link to the site's edit page), ticked by hand. Each ticked story is sent exactly as "Mèo Truyện ✓" on its card sends it (saved picks, no model), one after another. Whatever would need a question is skipped with the reason and left for the card: no folder, an unreadable folder, a poster that cannot be made into a cover (a story with no poster goes without one, as from the card), problems found by `buildMeoImport`, an update that would delete chapters, a duplicate that is another book. A book gone from the site is imported again as a new draft (as from the card) and the row says so. A failure moves on to the next story. "Dừng" stops at once (the job being sent is never finalized, so that book stays as it was); while running, the modal does not close. Spec: `docs/superpowers/specs/2026-12-03-meotruyen-bulk-resync-design.md`.
- **Failures.** A 400 lists every problem the site found. A batch or the finalize is tried 3 times on a network error or a 5xx; a failure after that leaves the job open on the site (it expires after 24 hours) and nothing changed: sending again starts over. A finalize that answers `import_closed` with status `done` means an earlier try created the book and only its reply was lost.

## Request Identity (User-Agent)

TTC checks the requests of its chapter upload (`/luu-cac-chuong`) and create-story pages, in order: IP limits; a User-Agent that looks like a real browser; a Referer, if sent, of the upload page; CSRF and Origin; per-account limits; the upload token; at most 100 chapters per request. NovelKit's old User-Agent (`Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36`, cut before the browser tokens) is what that filter catches.

- At startup, before the first render, `main.tsx` sends `navigator.userAgent` to `ttc_set_user_agent` (`utils/userAgent.ts`). On Windows that is WebView2, i.e. Edge/Chromium, the same engine as the TTC login window, so the session cookie and the requests come from one browser identity.
- `is_browser_user_agent` accepts it only if it is `Mozilla/5.0 (…)` with a `Chrome/`, `Firefox/` or `Safari/` token, printable ASCII, 40–512 bytes. Otherwise (the macOS WKWebView reports no `Safari/` token) `FALLBACK_USER_AGENT`, a complete Chrome string for the platform, stays in use.
- Every TTC request takes its User-Agent from `ttc::client::user_agent(&app)`; never hard-code one. An upload job reads it once and sends the same one for the upload page and every batch.
- The other checks were already met: batch posts carry `Origin` = the TTC origin, `Referer` = `/dang-chuong/{id}`, `x-csrf-token` and `x-upload-nonce` from that page, and at most 100 chapters (`chunks(100)`). The create-story post sends `Origin` and `Referer` = `/dang-truyen` with the form's `_csrf`.
- NovelKit does not enforce TTC's rate limits itself; the upload loop still waits when TTC answers "chờ Ns" or HTTP 429.

## Known Limitations

1. **Session expiry**: No auto-refresh — an expired account is marked "Cần đăng nhập lại" and the user logs in again from the banner
2. **Chapter parsing**: Only detects "Chương N:" heading format
3. **Cover crop**: Uses canvas-based cropping (no rotation support in output)
4. **Download ordering**: Multi-threaded downloads may write chunks out-of-order for "single" mode
5. **Upload queue is in-memory only**: Pending jobs are lost on app restart
6. **AI key storage**: the AI API key is kept with the other settings in `user_data.json` in the app data dir (plain text, this machine only)
7. **Source sites can change**: the AI fill reads unsigned web pages/endpoints; a layout or anti-bot change on Fanqie / QQ / Qidian breaks that source until its parser is updated
8. **Update-board server, two machines**: the lists are refreshed every 10 minutes (every minute while a locked story is open) and when a story or a scan is opened, with no request before each push. Two machines pushing the same story within minutes can replace each other's chapters; a normal upload already queued when a refresh finds the story on the server is not stopped
9. **Update-board server, one user per machine**: switching to another API key replaces the stored lists, and with them the locks of the first user's stories

