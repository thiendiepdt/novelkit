# Proxy for the create-story form: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While the owner turned it on, the `POST /dang-truyen` of "Đăng truyện mới" goes through an HTTP(S) proxy set in Settings; nothing else does.

**Architecture:** `ttc_create_story` takes an optional proxy address and, when given one, builds a one-off reqwest client with `Proxy::all` for that request; a new `ttc/proxy.rs` parses the address and scrubs it out of error texts. A global setting `ttcProxy { enabled, url }` feeds a small TS helper that the create hook and modal use to pass the address, show the host, or block the submit.

**Tech Stack:** Tauri 2, Rust (reqwest 0.13, rustls), React 19, TypeScript, Vitest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-18-ttc-create-story-proxy-design.md`

## Global Constraints

- Only `ttc_create_story` (step 3) may use the proxy. `ttc_fetch_html`, `ttc_upload_cover`, the edge lookup and every other command keep the shared client.
- No real proxy address anywhere in the repo (code, tests, docs, commit messages). Test addresses are made up: `user:pass@127.0.0.1`, `proxy.example`.
- The address and its username / password never appear in an error text, a log line or the UI; the UI shows the host only.
- Proxy on but address empty or unusable: the create request is not sent at all (never silently direct).
- Accepted address: trimmed; scheme `http` or `https`; a host; optional port; optional `user:password@` (percent-encoded allowed). Anything else is unusable.
- Copy, verbatim:
  - `PROXY_BAD` = `Địa chỉ proxy không dùng được: cần dạng http://tên:mật-khẩu@máy:cổng.`
  - modal, on: `Gửi form tạo truyện qua proxy {host}`
  - modal, unusable: `Proxy đang bật nhưng địa chỉ không dùng được: sửa hoặc tắt ở Cài đặt → TTC Uploader.`
  - Rust, send failed: `Không gửi được form tạo truyện qua proxy {host}: {reason}. Kiểm tra proxy hoặc tắt nó ở Cài đặt → TTC Uploader.`
  - Rust, proxy refused login: `Proxy {host} từ chối đăng nhập (sai tên hoặc mật khẩu proxy). Kiểm tra proxy hoặc tắt nó ở Cài đặt → TTC Uploader.`
  - Rust, unusable address: same text as `PROXY_BAD`.
- NovelKit checks (AGENTS.md): `npm run lint`, `npx tsc --noEmit -p tsconfig.app.json`, `npx tsc --noEmit -p tsconfig.node.json`, `npm test`; Rust: `cargo test --lib ttc::` from `src-tauri` (drive C: is nearly full: no full builds, run one suite at a time).
- No push, release or version bump.

## Review Focus

1. A password with `@` or `:` typed percent-encoded (`p%40ss`) must still log in: the proxy receives `Proxy-Authorization: Basic base64("user:p@ss")`. Pinned in Task 1.
2. An address pasted with spaces or a newline around it works. Pinned in Task 1 (Rust) and Task 2 (helper).
3. Proxy on with an empty address: submit disabled with the reason, `ttc_create_story` never called. Pinned in Task 3.
4. Proxy not reachable (connection refused): the error names the host and contains neither username nor password. Pinned in Task 1.
5. Proxy answers 407: the "từ chối đăng nhập" text, not TTC's "dữ liệu không mong đợi". Pinned in Task 1.

---

### Task 1: Rust — `ttc_create_story` through an optional proxy

**Files:**
- Create: `src-tauri/src/ttc/proxy.rs` (with its `#[cfg(test)] mod tests`)
- Modify: `src-tauri/src/ttc/mod.rs` (`pub mod proxy;`), `src-tauri/src/ttc/books.rs`, `src-tauri/src/ttc/client.rs`

**Interfaces:**
- Produces (Tauri): `ttc_create_story(fields: [string, string][], proxy: string | null)`; `null` or blank = direct, as today.
- Produces (Rust):
  - `client.rs`: `pub fn http_client_builder() -> reqwest::ClientBuilder` (the obsolete-multiline option), used by `build_http_client` and by the proxy client.
  - `proxy.rs`: `pub struct ParsedProxy { pub url: reqwest::Url, pub host: String }`; `pub fn parse_proxy(input: &str) -> Result<ParsedProxy, String>`; `pub fn client_through(proxy: &ParsedProxy) -> Result<reqwest::Client, String>`; `pub fn scrub(text: &str, proxy: &ParsedProxy) -> String` (replaces the whole address, the username and the password, encoded and decoded, with `***`); `pub fn describe_send_error(e: &reqwest::Error, proxy: &ParsedProxy) -> String` (walks `source()`, picks the 407 / proxy-auth text or the send-failed text with the scrubbed chain as `{reason}`).
  - `books.rs`: `async fn create_story_with(client: &reqwest::Client, base_url: &str, session: &str, user_agent: &str, fields: Vec<(String, String)>, proxy: Option<&ParsedProxy>) -> Result<TtcCreateStoryResponse, String>` holds today's request and answer handling, plus: proxy send error → `describe_send_error`; proxy and HTTP 407 → refused-login text. `ttc_create_story` parses the optional address, picks `client_through` or `get_client`, and calls it.

- [ ] **Step 1: Failing tests in `proxy.rs`**
  - `parses_an_address_with_login_and_port`: `parse_proxy("http://user:pass@127.0.0.1:8080")` → host `127.0.0.1`.
  - `trims_a_pasted_address`: `"  https://proxy.example:823\n"` → host `proxy.example`.
  - `refuses_what_is_not_an_http_proxy`: each of `""`, `"127.0.0.1:8080"`, `"socks5://u:p@h:1"`, `"ftp://h"`, `"http://"` → `Err(PROXY_BAD)`, and the error never contains the input.
  - `scrubs_the_address_and_its_login`: for `http://user:p%40ss@127.0.0.1:9` the scrubbed text of a message that contains the address, `user`, `p%40ss` and `p@ss` contains none of them.
- [ ] **Step 2: Failing tests in `books.rs` with a local `TcpListener` posing as the proxy** (pattern: `a_redirect_is_an_error_and_is_not_followed` in `board_server.rs`; `tauri::async_runtime::block_on`; target base `http://ttc.invalid`, so the proxy gets the absolute-form request):
  - `the_create_form_goes_through_the_proxy_with_its_login`: address `http://user:p%40ss@127.0.0.1:{port}`; the listener reads the request and answers `200` with `{"success":true,"redirectUrl":"/upload-anh-bia/5"}`. Assert the request line starts with `POST http://ttc.invalid/dang-truyen`, headers contain `proxy-authorization: Basic dXNlcjpwQHNz` and `cookie: session=sess` (case-insensitive), and the result has `redirect_url == Some("/upload-anh-bia/5")`.
  - `a_proxy_that_refuses_the_login_says_so`: listener answers `HTTP/1.1 407 Proxy Authentication Required` → `Err` equal to the refused-login text with host `127.0.0.1`.
  - `an_unreachable_proxy_names_its_host_and_hides_the_login`: bind, read the port, drop the listener → `Err` starts with `Không gửi được form tạo truyện qua proxy 127.0.0.1` and contains neither `user` nor `pass`.
  - `without_a_proxy_nothing_changes`: `create_story_with(.., None)` against a local listener as the target base → same parse as before (keep the existing `create_story_tests` green).
- [ ] **Step 3: Run, expect FAIL** — `cd src-tauri && cargo test --lib ttc::` → the new tests fail to compile / fail.
- [ ] **Step 4: Implement** the interfaces above. Register nothing new in `lib.rs` (same command name).
- [ ] **Step 5: Run, expect PASS** — `cargo test --lib ttc::`, then `cargo test --lib board_server` (the shared builder change).
- [ ] **Step 6: Commit** — `feat(ttc): proxy tuỳ chọn cho bước gửi form tạo truyện (Rust)`.

### Task 2: TS — the setting, its block in Settings, and the helper

**Files:**
- Create: `src/features/ttc-uploader/proxy.ts`, `src/features/ttc-uploader/proxy.test.ts`, `src/features/settings/components/TtcProxySettingsSection.tsx`, `src/features/settings/components/TtcProxySettingsSection.test.tsx`
- Modify: `src/features/settings/types.ts`, `src/features/settings/context/SettingsContext.tsx` (both merges), `src/features/settings/components/SettingsItem.tsx` (`SettingsToggle` gets optional `label?: string` → `aria-label`, and `aria-pressed={checked}`), `src/features/settings/SettingsPage.tsx` (render the block at the end of `case 'ttcUploader'`)

**Interfaces:**
- Produces: `interface TtcProxySettings { enabled: boolean; url: string }`; `AppSettings.ttcProxy` (global only), default `{ enabled: false, url: '' }`.
- Produces (`proxy.ts`): `PROXY_BAD` (copy above); `proxyHost(url: string): string | null` (trim, `new URL`, protocol `http:`/`https:`, non-empty hostname; else null); `type CreateStoryProxy = { kind: 'off' } | { kind: 'on'; url: string; host: string } | { kind: 'bad' }`; `createStoryProxy(s: TtcProxySettings): CreateStoryProxy` (off when disabled whatever the address; on with the trimmed address; bad when enabled and the address is empty or unusable).
- Produces (UI): `TtcProxySettingsSection({ value: TtcProxySettings; onChange: (patch: Partial<TtcProxySettings>) => void })` — sub-heading `Proxy khi tạo truyện mới`; note `Dùng chung cho mọi truyện. Chỉ bước gửi form tạo truyện đi qua proxy; mở form, kiểm bản quyền, ảnh bìa và đẩy chương vẫn đi thẳng.`; item `Dùng proxy khi tạo truyện mới` with a `SettingsToggle` labelled the same; item `Địa chỉ proxy` (description `Dạng http://tên:mật-khẩu@máy:cổng hoặc https://…. Chỉ lưu trên máy này.`) with a secret `SettingsText`, placeholder `http://tên:mật-khẩu@máy:cổng`, trimmed on change; under it `PROXY_BAD` in crimson when the address is non-empty and `proxyHost` is null.

- [ ] **Step 1: Failing tests**
  - `proxy.test.ts`: `createStoryProxy({ enabled: false, url: 'http://u:p@h:1' })` → off; `({ enabled: true, url: ' http://u:p@proxy.example:823 \n' })` → `{ kind: 'on', url: 'http://u:p@proxy.example:823', host: 'proxy.example' }`; enabled with `''`, `'proxy.example:823'`, `'socks5://h:1'` → bad.
  - `TtcProxySettingsSection.test.tsx` (harness like `BoardServerSettingsSection.test.tsx`): the address input is `type="password"` and a pasted `'  http://u:p@h:1 \n'` reaches `onChange({ url: 'http://u:p@h:1' })`; the toggle (by its label) sends `{ enabled: true }`; `PROXY_BAD` shows for `'h:1'`, not for `'http://u:p@h:1'` nor for `''`.
  - Settings merge: saved settings without `ttcProxy` read back as `{ enabled: false, url: '' }` (in the existing settings context test file if there is one, else in the section test through `SettingsProvider`).
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/features/ttc-uploader/proxy.test.ts src/features/settings`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS**, then `npx tsc --noEmit -p tsconfig.app.json` (every `AppSettings` literal needs `ttcProxy`).
- [ ] **Step 5: Commit** — `feat(settings): cài đặt proxy khi tạo truyện mới`.

### Task 3: TS — the create flow uses it; guide and docs

**Files:**
- Modify: `src/features/ttc-uploader/createBookApi.ts` (+ its test), `src/features/ttc-uploader/hooks/useCreateBook.ts`, `src/features/ttc-uploader/components/CreateBookModal.tsx` (+ its test), `src/features/guide/topics/ToolsTopic.tsx`, `AGENTS.md`, `docs/ttc_uploader_tech.md`

**Interfaces:**
- Consumes: `createStoryProxy`, `CreateStoryProxy` (Task 2); `ttc_create_story(fields, proxy)` (Task 1).
- Produces: `submitCreateBook(csrfToken: string, data: CreateBookData, proxy: string | null = null)` → `invoke('ttc_create_story', { fields, proxy })`; `useCreateBook()` also returns `proxy: CreateStoryProxy`; `submit` refuses (sets the modal-unusable text as `error`, returns null, calls nothing) when `proxy.kind === 'bad'`.
- Modal: in the footer, left of the buttons, a line with an id: on → `Gửi form tạo truyện qua proxy {host}`; bad → the unusable text, and the submit button is disabled with `aria-describedby` pointing at it. Off → no line.

- [ ] **Step 1: Failing tests** in `CreateBookModal.test.tsx` (settings put in `localStorage` like `setAiKey`):
  - proxy on with `http://user:pass@proxy.example:823`: the footer says `Gửi form tạo truyện qua proxy proxy.example`, no text on the page contains `pass`; after submit, `ttc_create_story` got `proxy: 'http://user:pass@proxy.example:823'`; `ttc_fetch_html` and `ttc_upload_cover` calls have no `proxy` key.
  - proxy on with an empty address: submit button disabled, its `aria-describedby` element reads the unusable text, `ttc_create_story` never called.
  - default settings: `ttc_create_story` got `proxy: null`, no proxy line.
  - `createBookApi.test.ts`: update any expectation of the `ttc_create_story` arguments to include `proxy`.
- [ ] **Step 2: Run, expect FAIL** — `npx vitest run src/features/ttc-uploader`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Docs.** Guide, section "Đăng truyện mới, để AI điền hồ sơ": a `Note` — `TTC giới hạn việc tạo truyện mới theo IP. Có proxy thì bật ở Cài đặt → TTC Uploader → Proxy khi tạo truyện mới: chỉ bước gửi form tạo truyện đi qua proxy.` `AGENTS.md`: `ttc_create_story` takes an optional `proxy` (only that POST uses it; `ttc/proxy.rs` parses and scrubs it), the `ttcProxy` global setting. `docs/ttc_uploader_tech.md`: the submit line and one decision row (why only step 3, no fallback, scrubbing).
- [ ] **Step 6: Full checks** — lint, both `tsc`, `npm test`, `cargo test --lib ttc::`, one at a time.
- [ ] **Step 7: Commit** — `feat(ttc): tạo truyện mới qua proxy khi bật trong cài đặt; hướng dẫn`.

### After the tasks

Real check with the owner's proxy, read-only (no TTC session): none needed beyond what Task 1's tests prove, unless the owner asks; creating a real story on TTC through it is the owner's call.
