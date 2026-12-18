# Proxy for "Đăng truyện mới": send the create-story form through a proxy

Date: 2026-12-18. Asked by the owner in chat: TTC rate-limits the creation of new stories per
IP, so they want NovelKit to send that request through a proxy they pay for (a rotating
residential HTTP proxy: every request leaves from another IP).

## Goal

A global setting holds a proxy address and an on/off switch. While it is on, the request that
creates the story on TTC (step 3 below) goes through the proxy; nothing else does.

Creating a story is four requests, all on the shared TTC client today:

1. open `/dang-truyen` (form, CSRF token, option lists);
2. the copyright check (`/api/check-copyright`);
3. **the create-story form, `POST /dang-truyen` (`ttc_create_story`)**;
4. the cover upload (`/upload-anh-bia/{id}`).

Only step 3 uses the proxy (owner's choice: that is where the limit bites, and the cover is the
heavy request on a proxy billed by traffic).

Non-goals: no proxy for any other TTC request (chapters, covers, lists, login); no SOCKS (needs
another reqwest feature); no "check proxy" button; no per-book proxy.

Anti-goals: the proxy's username or password appearing anywhere but the setting itself (repo,
tests, docs, logs, error texts: this repo is public); a create request that silently goes
direct while the owner turned the proxy on (it would hit the limit the proxy is there to avoid).

## Approaches considered

1. Proxy on the shared TTC client. Dropped: every TTC request would go through it.
2. Proxy for the whole create flow (steps 1–4). Dropped by the owner: only step 3.
3. **Chosen**: `ttc_create_story` takes an optional proxy and builds a client with it for that
   one request; every other command keeps the shared client.

## Decided

- **Setting**: `AppSettings.ttcProxy = { enabled: boolean; url: string }`, global only, default
  `{ enabled: false, url: '' }`, merged with defaults like `boardServer`. Stored where the other
  keys are (local app settings), never in the repo.
- **Settings UI**: Settings → TTC Uploader, a block "Proxy khi tạo truyện mới" after the
  per-book items, saying it is shared by every story: a toggle "Dùng proxy khi tạo truyện mới"
  and a secret text field "Địa chỉ proxy", placeholder `http://tên:mật-khẩu@máy:cổng`. A text
  under the field says when the address cannot be used (not `http://` / `https://`, no host).
- **Address**: `http://` or `https://`, a host, optional port, optional `user:password@`
  (percent-encoded characters allowed). Trimmed.
- **Create modal**: while the proxy is on, a line near the submit button: "Gửi form tạo truyện
  qua proxy {host}" (host only). On but empty or unusable: the line says so ("Proxy đang bật
  nhưng địa chỉ không dùng được: sửa hoặc tắt ở Cài đặt → TTC Uploader") and the submit button is
  disabled with that line as its reason.
- **Rust**: `ttc_create_story(app, fields, proxy: Option<String>)`. With a proxy: validate it,
  build a client with `reqwest::Proxy::all` (basic auth from the URL), same headers and body as
  today. A send failure through the proxy reads "Không gửi được form tạo truyện qua proxy {host}:
  {reason}. Kiểm tra proxy hoặc tắt nó ở Cài đặt → TTC Uploader." A proxy refusal (HTTP 407 or a
  failed CONNECT) says the proxy refused the login. Every error text is scrubbed of the address
  and its userinfo before it leaves Rust.
- **No fallback**: a proxy error is shown; the request is not retried direct.
- **Tests**: address parsing and scrubbing (Rust); a local listener posing as the proxy proves
  the POST goes through it with `Proxy-Authorization` (Rust); settings merge, settings block,
  the proxy passed to `ttc_create_story`, the modal line and the disabled submit (TS). Test
  addresses are made up (`user:pass@127.0.0.1`), never the owner's.
- **Real check**: with the owner's proxy, read-only requests only. Creating a real story on TTC
  through it is done by the owner, or by Claude after asking.
- **Docs**: the guide ("Đăng truyện mới, để AI điền hồ sơ"), `AGENTS.md`,
  `docs/ttc_uploader_tech.md`.

## Left to the builder

Names of helpers, where the scrubbing lives, the exact Vietnamese wording of the reason a
proxy error carries.

## Open risk

The session cookie is sent from the proxy's IP while every other request comes from the
owner's. If TTC ties a session to its IP, the first create through the proxy will fail; the
fix would then be to send steps 1–3 through the proxy, which is a new request to the owner.
