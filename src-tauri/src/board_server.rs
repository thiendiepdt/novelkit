//! The update-board server (ttc.vn-converter.org): accounts, stories, and the push of
//! chapter texts that the server uploads to TTC on a schedule.
//!
//! The API key goes to one place only: the `Authorization: Bearer` header of requests to
//! the origin (fixed here). It is never put in a URL, an error message or a log line. The
//! TTC cookie is read in Rust (`board_sync_account` takes only the username) and is sent
//! to the server only; it never reaches the webview. Nothing here derives `Debug` on, or
//! logs, a value that holds the key or the cookie.
//!
//! Requests go through a client that follows no redirect: a 307/308 would carry the cookie
//! body to whatever host it names, and a 301/302 turns a POST into a GET that could pass
//! for a success. A 3xx is an error (`bad_response`).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::future::Future;
use std::sync::OnceLock;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::net::describe_request_error;
use crate::ttc::client::user_agent;
use crate::ttc::session::TtcSession;

pub const BOARD_ORIGIN: &str = "https://ttc.vn-converter.org";
/// Replaces the origin in debug builds only (for testing against a local server).
pub const ORIGIN_ENV: &str = "NOVELKIT_BOARD_ORIGIN";

/// Creating a story and syncing a cookie make the server call TTC: give it time.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(120);
/// The lists and the owner of the key come from the server alone, without TTC: when it takes
/// longer, it hangs, and a scan or the start of the app waits for them.
const READ_TIMEOUT: Duration = Duration::from_secs(30);
/// For every call: a server that does not even take the connection is not there.
const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
/// The server accepts 100 items and 4 MiB (4 194 304 bytes) per request.
const PUSH_MAX_ITEMS: usize = 100;
/// Ours is lower than the server's: a safety margin for the JSON the server measures.
const PUSH_MAX_BODY: usize = 4_000_000;
/// Hashes per check request. The server only limits the body (4 MiB); this keeps a story of
/// tens of thousands of chapters far from it (a hash is about 67 bytes: 10 000 are ~670 KB).
const CHECK_MAX_HASHES: usize = 10_000;
/// Longest chapter title the server takes, in UTF-16 units (it is JavaScript).
const TITLE_MAX: usize = 500;
/// Characters of a title that an error shows.
const TITLE_SHOWN: usize = 80;
const MAX_ATTEMPTS: u32 = 3;
const RETRY_DELAY: Duration = Duration::from_secs(2);
const PROGRESS_EVENT: &str = "board://push-progress";

/// A failed call, shaped like the server's `{ error: { code, message, details } }`.
/// `status` is 0 when the server was not reached at all.
#[derive(Debug, Serialize, PartialEq)]
pub struct BoardError {
    pub status: u16,
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<Value>,
}

impl BoardError {
    fn new(status: u16, code: &str, message: impl Into<String>) -> Self {
        Self {
            status,
            code: code.to_string(),
            message: message.into(),
            details: None,
        }
    }
}

/// One original chapter of a push.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OriginalInput {
    pub split_ordinal: u32,
    pub title: String,
    pub content: String,
}

/// What a finished push returns to the frontend.
#[derive(Debug, Serialize, PartialEq)]
pub struct PushResult {
    pub story: Value,
    pub sent: usize,
    pub total: usize,
}

fn sha256_hex(text: &str) -> String {
    use sha2::{Digest, Sha256};
    use std::fmt::Write;
    Sha256::digest(text.as_bytes())
        .iter()
        .fold(String::with_capacity(64), |mut out, b| {
            write!(out, "{:02x}", b).ok();
            out
        })
}

/// The key as given, checked. Errors never contain it. Not trimmed: a pasted key with a
/// stray space or newline is refused, since it could not go into a header as it is.
fn resolve_key(given: &str) -> Result<String, BoardError> {
    if given.trim().is_empty() {
        return Err(BoardError::new(
            0,
            "no_key",
            "Chưa có khoá kết nối server nổi bảng: nhập ở Cài đặt → Server nổi bảng.",
        ));
    }
    if !given.chars().all(|c| c.is_ascii_graphic()) {
        return Err(BoardError::new(
            0,
            "bad_key",
            "Khoá kết nối có ký tự lạ (khoảng trắng, xuống dòng...).",
        ));
    }
    Ok(given.to_string())
}

/// The server's origin: fixed, except that a debug build takes `NOVELKIT_BOARD_ORIGIN`.
fn pick_origin(debug: bool, env: Option<&str>) -> String {
    if debug {
        if let Some(origin) = env.map(str::trim).filter(|o| !o.is_empty()) {
            return origin.trim_end_matches('/').to_string();
        }
    }
    BOARD_ORIGIN.to_string()
}

fn origin() -> String {
    pick_origin(
        cfg!(debug_assertions),
        std::env::var(ORIGIN_ENV).ok().as_deref(),
    )
}

/// The `data` of a reply, or its `error` as a `BoardError`.
fn parse_reply(status: u16, body: &str) -> Result<Value, BoardError> {
    let bad = || {
        BoardError::new(
            status,
            "bad_response",
            format!(
                "Server nổi bảng trả dữ liệu không đọc được (HTTP {}).",
                status
            ),
        )
    };
    let parsed: Value = serde_json::from_str(body).map_err(|_| bad())?;
    if let Some(error) = parsed.get("error").filter(|e| !e.is_null()) {
        return Err(BoardError {
            status,
            code: error
                .get("code")
                .and_then(Value::as_str)
                .unwrap_or("unknown")
                .to_string(),
            message: error
                .get("message")
                .and_then(Value::as_str)
                .map(str::to_string)
                .unwrap_or_else(|| format!("HTTP {}", status)),
            details: error.get("details").cloned().filter(|d| !d.is_null()),
        });
    }
    parsed
        .get("data")
        .cloned()
        .filter(|d| !d.is_null())
        .ok_or_else(bad)
}

fn client_builder() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .http1_allow_obsolete_multiline_headers_in_responses(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(CONNECT_TIMEOUT)
}

/// The client of the server: built once, follows no redirect (see the module comment).
fn board_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        client_builder()
            .build()
            .expect("failed to initialize the board HTTP client")
    })
}

async fn call(
    method: reqwest::Method,
    path: &str,
    key: &str,
    body: Option<&Value>,
) -> Result<Value, BoardError> {
    call_at(&origin(), REQUEST_TIMEOUT, method, path, key, body).await
}

/// A GET that the server answers by itself (see `READ_TIMEOUT`).
async fn read(path: &str, key: &str) -> Result<Value, BoardError> {
    call_at(
        &origin(),
        READ_TIMEOUT,
        reqwest::Method::GET,
        path,
        key,
        None,
    )
    .await
}

/// `limit` covers the whole call, from connecting to the last byte of the answer.
async fn call_at(
    origin: &str,
    limit: Duration,
    method: reqwest::Method,
    path: &str,
    key: &str,
    body: Option<&Value>,
) -> Result<Value, BoardError> {
    let mut request = board_client()
        .request(method, format!("{}{}", origin, path))
        .timeout(limit)
        .header("Accept", "application/json")
        .header(
            "User-Agent",
            concat!("NovelKit/", env!("CARGO_PKG_VERSION")),
        )
        .bearer_auth(key);
    if let Some(body) = body {
        request = request.json(body);
    }
    let response = request.send().await.map_err(|e| {
        BoardError::new(
            0,
            "network",
            format!(
                "Không kết nối được server nổi bảng: {}.",
                describe_request_error(&e)
            ),
        )
    })?;
    let status = response.status().as_u16();
    if (300..400).contains(&status) {
        return Err(BoardError::new(
            status,
            "bad_response",
            format!("Server nổi bảng chuyển hướng yêu cầu (HTTP {}).", status),
        ));
    }
    let text = response.text().await.map_err(|e| {
        BoardError::new(
            status,
            "network",
            format!(
                "Không đọc được trả lời của server nổi bảng: {}.",
                describe_request_error(&e)
            ),
        )
    })?;
    parse_reply(status, &text)
}

/// Body of `PUT /api/accounts/{username}`. `loggedInAt` only when it is known.
fn sync_body(
    cookie: &str,
    user_agent: &str,
    display_name: &str,
    logged_in_at: Option<i64>,
) -> Value {
    let mut body = serde_json::json!({
        "cookie": cookie,
        "userAgent": user_agent,
        "displayName": display_name,
    });
    if let Some(at) = logged_in_at {
        body["loggedInAt"] = at.into();
    }
    body
}

/// Send the cookie. When the server finds `loggedInAt` in the future (this machine's clock
/// runs fast), send it once more without it: the server then takes its own time.
async fn sync_with<F, Fut>(call: F, username: &str, mut body: Value) -> Result<Value, BoardError>
where
    F: Fn(reqwest::Method, String, Value) -> Fut,
    Fut: Future<Output = Result<Value, BoardError>>,
{
    let path = account_path(username, "");
    match call(reqwest::Method::PUT, path.clone(), body.clone()).await {
        Err(e)
            if e.status == 400
                && e.code == "invalid_request"
                && e.details
                    .as_ref()
                    .and_then(|d| d.get("field"))
                    .and_then(Value::as_str)
                    == Some("loggedInAt") =>
        {
            if let Some(map) = body.as_object_mut() {
                map.remove("loggedInAt");
            }
            call(reqwest::Method::PUT, path, body).await
        }
        other => other,
    }
}

/// One call, tried up to `MAX_ATTEMPTS` times when the server was not reached (status 0)
/// or failed (5xx), or the reply was lost on the way. Every push call is idempotent. A 4xx is the answer and is not retried.
async fn with_retry<F, Fut>(
    call: &F,
    method: reqwest::Method,
    path: &str,
    body: Value,
    retry_delay: Duration,
) -> Result<Value, BoardError>
where
    F: Fn(reqwest::Method, String, Value) -> Fut,
    Fut: Future<Output = Result<Value, BoardError>>,
{
    let mut attempt = 1;
    loop {
        match call(method.clone(), path.to_string(), body.clone()).await {
            Err(e)
                if (e.status == 0 || e.status >= 500 || e.code == "network")
                    && attempt < MAX_ATTEMPTS =>
            {
                attempt += 1;
                if !retry_delay.is_zero() {
                    tokio::time::sleep(retry_delay).await;
                }
            }
            other => return other,
        }
    }
}

/// A chapter's title for an error, cut when it is long: it may be a whole paragraph.
fn shown_title(title: &str) -> String {
    let mut chars = title.chars();
    let mut shown: String = chars.by_ref().take(TITLE_SHOWN).collect();
    if chars.next().is_some() {
        shown.push('…');
    }
    shown
}

/// Say which chapter a refusal is about when the server names its content (`details.hash`).
fn name_chapter(
    mut error: BoardError,
    originals: &[OriginalInput],
    hashes: &[String],
) -> BoardError {
    let chapter = error
        .details
        .as_ref()
        .and_then(|d| d.get("hash"))
        .and_then(Value::as_str)
        .and_then(|hash| hashes.iter().position(|h| h == hash));
    if let Some(i) = chapter {
        error.message = format!(
            "Chương \"{}\": {}",
            shown_title(&originals[i].title),
            error.message
        );
    }
    error
}

/// Cut the contents into requests of at most `PUSH_MAX_ITEMS` items and `PUSH_MAX_BODY`
/// bytes of JSON (measured as sent: escaped, wrapper included). `chapter_titles[i]` names
/// `contents[i]` for the error of one that cannot fit alone.
fn batch_contents(
    contents: &[(String, &str)],
    chapter_titles: &[&str],
) -> Result<Vec<Vec<Value>>, BoardError> {
    // `{"items":[]}`: 12 bytes.
    const WRAPPER: usize = 12;
    let mut batches: Vec<Vec<Value>> = Vec::new();
    let mut current: Vec<Value> = Vec::new();
    let mut size = WRAPPER;
    for (i, (hash, content)) in contents.iter().enumerate() {
        let item = serde_json::json!({ "hash": hash, "content": content });
        let item_size = serde_json::to_vec(&item)
            .map(|v| v.len())
            .unwrap_or(usize::MAX);
        if WRAPPER.saturating_add(item_size) > PUSH_MAX_BODY {
            return Err(BoardError::new(
                0,
                "chapter_too_large",
                format!(
                    "Chương \"{}\" quá lớn ({} byte), vượt giới hạn gửi lên server nổi bảng.",
                    shown_title(chapter_titles[i]),
                    item_size
                ),
            ));
        }
        // +1 for the comma between items.
        let extra = item_size + usize::from(!current.is_empty());
        if !current.is_empty() && (current.len() >= PUSH_MAX_ITEMS || size + extra > PUSH_MAX_BODY)
        {
            batches.push(std::mem::take(&mut current));
            size = WRAPPER;
        }
        size += item_size + usize::from(!current.is_empty());
        current.push(item);
    }
    if !current.is_empty() {
        batches.push(current);
    }
    Ok(batches)
}

/// How a round of the push ended: finished, or to be done again from the check.
enum Round {
    Done(Value),
    /// The server lost contents it had acknowledged: start again from the check.
    Restart,
}

/// The push: ask which contents the server lacks, send those in batches, then pin the
/// list of original chapters. `call` carries the requests (a closure so tests need no
/// HTTP); `progress(sent, to_send)` is called after each batch of contents.
async fn push_with<F, Fut, P>(
    call: F,
    story_id: i64,
    source_mode: &str,
    originals: &[OriginalInput],
    retry_delay: Duration,
    mut progress: P,
) -> Result<PushResult, BoardError>
where
    F: Fn(reqwest::Method, String, Value) -> Fut,
    Fut: Future<Output = Result<Value, BoardError>>,
    P: FnMut(usize, usize),
{
    if originals.is_empty() {
        // Pinning an empty list would wipe the story's chapters on the server.
        return Err(BoardError::new(
            0,
            "no_chapters",
            "Folder không có chương nào để đẩy lên server",
        ));
    }
    for o in originals {
        let length = o.title.encode_utf16().count();
        if length > TITLE_MAX {
            return Err(BoardError::new(
                0,
                "title_too_long",
                format!(
                    "Tên chương \"{}\" dài {} ký tự, server nổi bảng chỉ nhận tối đa {}. Nếu đang bật \"Dòng đầu = tên chương\" thì dòng đầu của mỗi file phải là tên chương, không phải nội dung.",
                    shown_title(&o.title),
                    length,
                    TITLE_MAX
                ),
            ));
        }
    }
    let base = format!("/api/stories/{}", story_id);
    let hashes: Vec<String> = originals.iter().map(|o| sha256_hex(&o.content)).collect();

    // Distinct contents in order of first appearance, with the title of that chapter.
    let mut seen = std::collections::HashSet::new();
    let mut unique: Vec<(String, &str)> = Vec::new();
    let mut titles: Vec<&str> = Vec::new();
    for (o, hash) in originals.iter().zip(&hashes) {
        if seen.insert(hash.as_str()) {
            unique.push((hash.clone(), o.content.as_str()));
            titles.push(o.title.as_str());
        }
    }
    // Refuse before any request when one chapter cannot fit a request on its own.
    batch_contents(&unique, &titles)?;

    let pinned: Vec<Value> = originals
        .iter()
        .zip(&hashes)
        .map(|(o, hash)| {
            serde_json::json!({
                "splitOrdinal": o.split_ordinal,
                "title": o.title,
                "hash": hash,
            })
        })
        .collect();
    let pin_body = serde_json::json!({ "sourceMode": source_mode, "originals": pinned });

    let mut sent = 0usize;
    let mut restarted = false;
    let mut pinned_again = false;
    loop {
        let round = async {
            let mut missing: std::collections::HashSet<String> = std::collections::HashSet::new();
            for chunk in unique.chunks(CHECK_MAX_HASHES) {
                let body = serde_json::json!({
                    "hashes": chunk.iter().map(|(h, _)| h).collect::<Vec<_>>()
                });
                let reply = with_retry(
                    &call,
                    reqwest::Method::POST,
                    &format!("{}/contents/check", base),
                    body,
                    retry_delay,
                )
                .await?;
                for h in reply
                    .get("missing")
                    .and_then(Value::as_array)
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                {
                    missing.insert(h.to_string());
                }
            }
            let to_send: Vec<(String, &str)> = unique
                .iter()
                .filter(|(h, _)| missing.contains(h))
                .cloned()
                .collect();
            let to_send_titles: Vec<&str> = unique
                .iter()
                .zip(&titles)
                .filter(|((h, _), _)| missing.contains(h))
                .map(|(_, t)| *t)
                .collect();
            let planned = sent + to_send.len();
            for batch in batch_contents(&to_send, &to_send_titles)? {
                let count = batch.len();
                with_retry(
                    &call,
                    reqwest::Method::POST,
                    &format!("{}/contents", base),
                    serde_json::json!({ "items": batch }),
                    retry_delay,
                )
                .await?;
                sent += count;
                progress(sent, planned);
            }

            loop {
                match with_retry(
                    &call,
                    reqwest::Method::POST,
                    &format!("{}/originals", base),
                    pin_body.clone(),
                    retry_delay,
                )
                .await
                {
                    Ok(story) => return Ok(Round::Done(story)),
                    Err(e) if e.code == "missing_contents" && !restarted => {
                        restarted = true;
                        return Ok(Round::Restart);
                    }
                    Err(e) if e.status == 409 && e.code == "conflict" && !pinned_again => {
                        pinned_again = true;
                    }
                    Err(e) => return Err(e),
                }
            }
        }
        .await
        .map_err(|e| name_chapter(e, originals, &hashes))?;
        match round {
            Round::Done(story) => {
                return Ok(PushResult {
                    story,
                    sent,
                    total: originals.len(),
                })
            }
            Round::Restart => continue,
        }
    }
}

// ─── Commands ──────────────────────────────────────────────

/// Path of a story action; only "pause" and "resume" exist.
fn action_path(story_id: i64, action: &str) -> Result<String, BoardError> {
    match action {
        "pause" | "resume" => Ok(id_path(story_id, &format!("/{}", action))),
        _ => Err(BoardError::new(0, "bad_action", "Thao tác không hợp lệ.")),
    }
}

/// The request of `board_story_resync`: a chapter number asks for the repost, none cancels it.
fn resync_request(story_id: i64, from: Option<i64>) -> (reqwest::Method, String, Option<Value>) {
    let path = id_path(story_id, "/resync");
    match from {
        Some(from) => (
            reqwest::Method::POST,
            path,
            Some(serde_json::json!({ "from": from })),
        ),
        None => (reqwest::Method::DELETE, path, None),
    }
}

fn id_path(story_id: i64, rest: &str) -> String {
    format!("/api/stories/{}{}", story_id, rest)
}

fn account_path(username: &str, rest: &str) -> String {
    format!("/api/accounts/{}{}", urlencoding::encode(username), rest)
}

/// Who the key belongs to (`/api/me`).
#[tauri::command]
pub async fn board_me(api_key: String) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    read("/api/me", &key).await
}

/// Stories and accounts of the key's owner, fetched together.
#[tauri::command]
pub async fn board_overview(api_key: String) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    let (stories, accounts) =
        futures::join!(read("/api/stories", &key), read("/api/accounts", &key));
    Ok(serde_json::json!({ "stories": stories?, "accounts": accounts? }))
}

/// The latest posts of every story of the key's owner, newest first.
#[tauri::command]
pub async fn board_history(api_key: String) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    read("/api/history?limit=100", &key).await
}

/// The chapters of a story as the server posts them, for the comparison with TTC.
#[tauri::command]
pub async fn board_story_parts(api_key: String, story_id: i64) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    read(&id_path(story_id, "/parts"), &key).await
}

/// The originals the server leaves out for being too short; an older server has no such route.
#[tauri::command]
pub async fn board_story_skipped(api_key: String, story_id: i64) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    read(&id_path(story_id, "/skipped"), &key).await
}

/// Give the server the cookie of a logged-in TTC account. Only the username comes from
/// the frontend: the cookie is read here and goes nowhere else.
#[tauri::command]
pub async fn board_sync_account(
    app: AppHandle,
    api_key: String,
    username: String,
) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    let account = app
        .state::<TtcSession>()
        .account_for(&username)
        .map_err(|message| BoardError::new(0, "no_account", message))?;
    let body = sync_body(
        &account.cookie,
        &user_agent(&app),
        &account.display_name,
        account.logged_in_at,
    );
    drop(account);
    sync_with(
        |method, path, body| {
            let key = &key;
            async move { call(method, &path, key, Some(&body)).await }
        },
        &username,
        body,
    )
    .await
}

/// Minutes between the posts of two stories of one TTC account.
#[tauri::command]
pub async fn board_set_story_gap(
    api_key: String,
    username: String,
    story_gap_minutes: u32,
) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    let body = serde_json::json!({ "storyGapMinutes": story_gap_minutes });
    call(
        reqwest::Method::PUT,
        &account_path(&username, "/settings"),
        &key,
        Some(&body),
    )
    .await
}

#[tauri::command]
pub async fn board_create_story(api_key: String, input: Value) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    call(reqwest::Method::POST, "/api/stories", &key, Some(&input)).await
}

#[tauri::command]
pub async fn board_update_settings(
    api_key: String,
    story_id: i64,
    settings: Value,
) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    let body = serde_json::json!({ "settings": settings });
    call(
        reqwest::Method::PUT,
        &id_path(story_id, "/settings"),
        &key,
        Some(&body),
    )
    .await
}

/// `action` is "pause" or "resume"; anything else is refused without a request.
#[tauri::command]
pub async fn board_story_action(
    api_key: String,
    story_id: i64,
    action: String,
) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    let path = action_path(story_id, &action)?;
    call(
        reqwest::Method::POST,
        &path,
        &key,
        Some(&serde_json::json!({})),
    )
    .await
}

/// Ask the server to post the chapters on TTC again from chapter `from` (`Some`), or take the
/// request back (`None`). Answers with the refreshed story.
#[tauri::command]
pub async fn board_story_resync(
    api_key: String,
    story_id: i64,
    from: Option<i64>,
) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    let (method, path, body) = resync_request(story_id, from);
    call(method, &path, &key, body.as_ref()).await
}

#[tauri::command]
pub async fn board_remove_story(api_key: String, story_id: i64) -> Result<Value, BoardError> {
    let key = resolve_key(&api_key)?;
    call(reqwest::Method::DELETE, &id_path(story_id, ""), &key, None).await
}

/// Push the chapters of a story; emits `board://push-progress` after each batch.
#[tauri::command]
pub async fn board_push(
    app: AppHandle,
    api_key: String,
    story_id: i64,
    source_mode: String,
    originals: Vec<OriginalInput>,
) -> Result<PushResult, BoardError> {
    let key = resolve_key(&api_key)?;
    push_with(
        |method, path, body| {
            let key = &key;
            async move { call(method, &path, key, Some(&body)).await }
        },
        story_id,
        &source_mode,
        &originals,
        RETRY_DELAY,
        |sent, total| {
            app.emit(
                PROGRESS_EVENT,
                serde_json::json!({ "storyId": story_id, "sent": sent, "total": total }),
            )
            .ok();
        },
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::Method;
    use serde_json::json;
    use std::collections::HashSet;
    use std::future::{ready, Ready};
    use std::sync::Mutex;

    fn orig(n: u32, title: &str, content: &str) -> OriginalInput {
        OriginalInput {
            split_ordinal: n,
            title: title.into(),
            content: content.into(),
        }
    }

    /// An in-memory server: remembers the contents it stored and every request it got.
    #[derive(Default)]
    struct Fake {
        stored: Mutex<HashSet<String>>,
        log: Mutex<Vec<(String, String, Value)>>,
        /// Scripted failures, popped per path suffix before the normal handling.
        failures: Mutex<Vec<(String, BoardError)>>,
    }

    impl Fake {
        fn fail_once(&self, suffix: &str, error: BoardError) {
            self.failures.lock().unwrap().push((suffix.into(), error));
        }

        fn handle(&self, method: Method, path: String, body: Value) -> Result<Value, BoardError> {
            self.log
                .lock()
                .unwrap()
                .push((method.to_string(), path.clone(), body.clone()));
            {
                let mut failures = self.failures.lock().unwrap();
                if let Some(i) = failures
                    .iter()
                    .position(|(s, _)| path.ends_with(s.as_str()))
                {
                    return Err(failures.remove(i).1);
                }
            }
            if path.ends_with("/contents/check") {
                let stored = self.stored.lock().unwrap();
                let missing: Vec<&Value> = body["hashes"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|h| !stored.contains(h.as_str().unwrap()))
                    .collect();
                Ok(json!({ "missing": missing }))
            } else if path.ends_with("/contents") {
                let items = body["items"].as_array().unwrap();
                let mut stored = self.stored.lock().unwrap();
                for it in items {
                    stored.insert(it["hash"].as_str().unwrap().to_string());
                }
                Ok(json!({ "stored": items.len() }))
            } else if path.ends_with("/originals") {
                Ok(json!({ "id": 7, "originals": body["originals"] }))
            } else {
                panic!("unexpected {}", path)
            }
        }

        fn call(&self) -> impl Fn(Method, String, Value) -> Ready<Result<Value, BoardError>> + '_ {
            move |m, p, b| ready(self.handle(m, p, b))
        }

        fn paths(&self) -> Vec<String> {
            self.log
                .lock()
                .unwrap()
                .iter()
                .map(|(_, p, _)| p.clone())
                .collect()
        }

        fn count(&self, suffix: &str) -> usize {
            self.paths().iter().filter(|p| p.ends_with(suffix)).count()
        }

        fn bodies(&self, suffix: &str) -> Vec<Value> {
            self.log
                .lock()
                .unwrap()
                .iter()
                .filter(|(_, p, _)| p.ends_with(suffix))
                .map(|(_, _, b)| b.clone())
                .collect()
        }
    }

    fn run(
        fake: &Fake,
        originals: &[OriginalInput],
        progress: impl FnMut(usize, usize),
    ) -> Result<PushResult, BoardError> {
        tauri::async_runtime::block_on(push_with(
            fake.call(),
            7,
            "headings",
            originals,
            Duration::ZERO,
            progress,
        ))
    }

    #[test]
    fn sha256_of_a_is_known() {
        assert_eq!(
            sha256_hex("a"),
            "ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb"
        );
    }

    #[test]
    fn sends_only_missing_contents_once_and_pins_every_original() {
        let fake = Fake::default();
        fake.stored.lock().unwrap().insert(sha256_hex("old"));
        let originals = vec![
            orig(1, "A", "same"),
            orig(2, "B", "old"),
            orig(3, "C", "same"),
            orig(4, "D", "new"),
        ];
        let mut events = Vec::new();
        let result = run(&fake, &originals, |s, t| events.push((s, t))).unwrap();

        let sent: Vec<String> = fake.bodies("/contents")[0]["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|i| i["content"].as_str().unwrap().to_string())
            .collect();
        assert_eq!(sent, vec!["same", "new"]);
        assert_eq!((result.sent, result.total), (2, 4));
        assert_eq!(events, vec![(2, 2)]);

        let pinned = &fake.bodies("/originals")[0];
        assert_eq!(pinned["sourceMode"], "headings");
        let pinned = pinned["originals"].as_array().unwrap();
        let ords: Vec<u64> = pinned
            .iter()
            .map(|o| o["splitOrdinal"].as_u64().unwrap())
            .collect();
        assert_eq!(ords, vec![1, 2, 3, 4]);
        assert_eq!(pinned[2]["hash"], json!(sha256_hex("same")));
        assert_eq!(pinned[1]["title"], "B");
        assert_eq!(result.story["id"], 7);
    }

    #[test]
    fn small_contents_go_in_batches_of_100() {
        let fake = Fake::default();
        let originals: Vec<_> = (1..=250)
            .map(|i| orig(i, "t", &format!("chapter {i}")))
            .collect();
        let mut events = Vec::new();
        let result = run(&fake, &originals, |s, t| events.push((s, t))).unwrap();
        let sizes: Vec<usize> = fake
            .bodies("/contents")
            .iter()
            .map(|b| b["items"].as_array().unwrap().len())
            .collect();
        assert_eq!(sizes, vec![100, 100, 50]);
        assert_eq!(events, vec![(100, 250), (200, 250), (250, 250)]);
        assert_eq!(result.sent, 250);
    }

    #[test]
    fn big_contents_keep_every_body_under_the_limit_after_escaping() {
        let fake = Fake::default();
        // Raw, three of these fit a request (2.7 MB); escaped (`\"`), each is 1.8 MB and
        // only two fit. A raw-length measure would send bodies over the limit.
        let big = |c: char| format!("{}{}", c, "\"".repeat(900_000));
        let originals: Vec<_> = ('a'..='j')
            .enumerate()
            .map(|(i, c)| orig(i as u32 + 1, "t", &big(c)))
            .collect();
        run(&fake, &originals, |_, _| {}).unwrap();
        let bodies = fake.bodies("/contents");
        assert!(bodies.len() >= 5);
        for body in &bodies {
            assert!(serde_json::to_vec(body).unwrap().len() <= 4_000_000);
        }
        let total: usize = bodies
            .iter()
            .map(|b| b["items"].as_array().unwrap().len())
            .sum();
        assert_eq!(total, 10);
    }

    #[test]
    fn a_chapter_over_the_limit_stops_before_originals() {
        let fake = Fake::default();
        let originals = vec![
            orig(1, "Ok", "fine"),
            orig(2, "Chương khổng lồ", &"x".repeat(4_100_000)),
        ];
        let error = run(&fake, &originals, |_, _| {}).unwrap_err();
        assert_eq!(error.code, "chapter_too_large");
        assert!(error.message.contains("Chương khổng lồ"));
        assert_eq!(fake.count("/originals"), 0);
    }

    #[test]
    fn server_errors_are_retried_three_times_and_client_errors_are_not() {
        let fake = Fake::default();
        for _ in 0..2 {
            fake.fail_once("/contents/check", BoardError::new(0, "network", "x"));
        }
        fake.fail_once("/contents", BoardError::new(503, "unavailable", "x"));
        run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap();
        assert_eq!(fake.count("/contents/check"), 3);
        assert_eq!(fake.count("/contents"), 2);
    }

    #[test]
    fn gives_up_after_three_attempts() {
        let fake = Fake::default();
        for _ in 0..5 {
            fake.fail_once("/contents/check", BoardError::new(500, "internal", "x"));
        }
        let error = run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap_err();
        assert_eq!(error.status, 500);
        assert_eq!(fake.count("/contents/check"), 3);
    }

    #[test]
    fn client_errors_are_not_retried() {
        let fake = Fake::default();
        fake.fail_once("/contents/check", BoardError::new(404, "not_found", "x"));
        let error = run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap_err();
        assert_eq!(error.code, "not_found");
        assert_eq!(fake.count("/contents/check"), 1);
    }

    #[test]
    fn missing_contents_restarts_from_check_exactly_once() {
        let fake = Fake::default();
        fake.fail_once("/originals", BoardError::new(400, "missing_contents", "x"));
        run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap();
        assert_eq!(fake.count("/contents/check"), 2);
        assert_eq!(fake.count("/originals"), 2);

        let again = Fake::default();
        again.fail_once("/originals", BoardError::new(400, "missing_contents", "x"));
        again.fail_once("/originals", BoardError::new(400, "missing_contents", "x"));
        let error = run(&again, &[orig(1, "A", "a")], |_, _| {}).unwrap_err();
        assert_eq!(error.code, "missing_contents");
        assert_eq!(again.count("/contents/check"), 2);
    }

    #[test]
    fn conflict_pins_again_exactly_once() {
        let fake = Fake::default();
        fake.fail_once("/originals", BoardError::new(409, "conflict", "x"));
        run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap();
        assert_eq!(fake.count("/originals"), 2);
        assert_eq!(fake.count("/contents/check"), 1);

        let again = Fake::default();
        again.fail_once("/originals", BoardError::new(409, "conflict", "x"));
        again.fail_once("/originals", BoardError::new(409, "conflict", "x"));
        let error = run(&again, &[orig(1, "A", "a")], |_, _| {}).unwrap_err();
        assert_eq!(error.code, "conflict");
        assert_eq!(again.count("/originals"), 2);
    }

    #[test]
    fn keys_are_checked_and_never_echoed() {
        assert_eq!(resolve_key("").unwrap_err().code, "no_key");
        assert_eq!(resolve_key("   ").unwrap_err().code, "no_key");
        for bad in ["ten: Ab", "ten:Ab\n", "ten:\tAb", "tên:Ab"] {
            let error = resolve_key(bad).unwrap_err();
            assert_eq!(error.code, "bad_key");
            assert!(!error.message.contains(bad.trim()));
        }
        assert_eq!(resolve_key("ten:Ab_c-1").unwrap(), "ten:Ab_c-1");
    }

    #[test]
    fn the_origin_variable_only_counts_in_debug_builds() {
        assert_eq!(
            pick_origin(false, Some("http://localhost:8787")),
            BOARD_ORIGIN
        );
        assert_eq!(pick_origin(true, None), BOARD_ORIGIN);
        assert_eq!(pick_origin(true, Some("  ")), BOARD_ORIGIN);
        assert_eq!(
            pick_origin(true, Some("http://localhost:8787/")),
            "http://localhost:8787"
        );
    }

    #[test]
    fn reply_data_and_errors() {
        assert_eq!(
            parse_reply(200, r#"{"data":{"id":1}}"#).unwrap(),
            json!({"id":1})
        );
        let error = parse_reply(
            400,
            r#"{"error":{"code":"invalid_request","message":"Sai","details":{"field":"x"}}}"#,
        )
        .unwrap_err();
        assert_eq!(error.status, 400);
        assert_eq!(error.code, "invalid_request");
        assert_eq!(error.message, "Sai");
        assert_eq!(error.details, Some(json!({"field":"x"})));
        assert_eq!(
            parse_reply(502, "<html>Bad gateway</html>")
                .unwrap_err()
                .code,
            "bad_response"
        );
        assert_eq!(
            parse_reply(200, r#"{"ok":true}"#).unwrap_err().code,
            "bad_response"
        );
        assert_eq!(
            serde_json::to_value(BoardError::new(0, "network", "x")).unwrap(),
            json!({"status":0,"code":"network","message":"x"})
        );
    }

    #[test]
    fn an_account_name_cannot_change_the_path() {
        assert_eq!(
            account_path("a/b c?", "/settings"),
            "/api/accounts/a%2Fb%20c%3F/settings"
        );
    }

    #[test]
    fn sync_body_has_logged_in_at_only_when_known() {
        let with = sync_body("c", "ua", "Name", Some(1_700_000_000_000));
        assert_eq!(
            with,
            json!({"cookie":"c","userAgent":"ua","displayName":"Name","loggedInAt":1_700_000_000_000i64})
        );
        let without = sync_body("c", "ua", "Name", None);
        assert!(without.get("loggedInAt").is_none());
    }

    #[test]
    fn a_fast_clock_resends_the_cookie_without_logged_in_at() {
        let calls = Mutex::new(Vec::<(String, Value)>::new());
        let call = |m: Method, p: String, b: Value| {
            let mut calls = calls.lock().unwrap();
            calls.push((format!("{} {}", m, p), b.clone()));
            ready(if b.get("loggedInAt").is_some() {
                Err(BoardError {
                    status: 400,
                    code: "invalid_request".into(),
                    message: "x".into(),
                    details: Some(json!({"field":"loggedInAt"})),
                })
            } else {
                Ok(json!({"username":"u"}))
            })
        };
        let body = sync_body("c", "ua", "N", Some(1_700_000_000_000));
        let reply = tauri::async_runtime::block_on(sync_with(call, "u v", body)).unwrap();
        assert_eq!(reply["username"], "u");
        let calls = calls.lock().unwrap();
        assert_eq!(calls.len(), 2);
        assert_eq!(calls[0].0, "PUT /api/accounts/u%20v");
        assert!(calls[1].1.get("loggedInAt").is_none());
        assert_eq!(calls[1].1["cookie"], "c");
    }

    #[test]
    fn other_sync_errors_are_not_retried() {
        let n = Mutex::new(0);
        let call = |_m: Method, _p: String, _b: Value| {
            *n.lock().unwrap() += 1;
            ready(Err::<Value, _>(BoardError::new(
                400,
                "invalid_request",
                "x",
            )))
        };
        let body = sync_body("c", "ua", "N", Some(1_700_000_000_000));
        assert!(tauri::async_runtime::block_on(sync_with(call, "u", body)).is_err());
        assert_eq!(*n.lock().unwrap(), 1);
    }

    #[test]
    fn a_lost_reply_is_retried_in_a_push() {
        let fake = Fake::default();
        fake.fail_once("/contents/check", BoardError::new(200, "network", "x"));
        run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap();
        assert_eq!(fake.count("/contents/check"), 2);
    }

    #[test]
    fn an_empty_list_is_refused_before_any_request() {
        let fake = Fake::default();
        let error = run(&fake, &[], |_, _| {}).unwrap_err();
        assert_eq!(error.code, "no_chapters");
        assert_eq!(
            error.message,
            "Folder không có chương nào để đẩy lên server"
        );
        assert!(fake.paths().is_empty());
    }

    #[test]
    fn conflict_then_missing_contents_then_success() {
        let fake = Fake::default();
        fake.fail_once("/originals", BoardError::new(409, "conflict", "x"));
        fake.fail_once("/originals", BoardError::new(400, "missing_contents", "x"));
        let result = run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap();
        assert_eq!(result.story["id"], 7);
        assert_eq!(fake.count("/contents/check"), 2);
        assert_eq!(fake.count("/originals"), 3);
    }

    #[test]
    fn a_refused_content_names_its_chapter() {
        for code in ["invalid_content", "hash_mismatch"] {
            let fake = Fake::default();
            let refusal = BoardError {
                details: Some(json!({ "hash": sha256_hex("b") })),
                ..BoardError::new(400, code, "Nội dung bị từ chối")
            };
            fake.fail_once("/contents", refusal);
            let originals = [orig(1, "A", "a"), orig(2, "Chương 2: Hai", "b")];
            let error = run(&fake, &originals, |_, _| {}).unwrap_err();
            assert_eq!(
                error.message,
                "Chương \"Chương 2: Hai\": Nội dung bị từ chối"
            );
            assert_eq!((error.status, error.code.as_str()), (400, code));
            assert_eq!(error.details, Some(json!({ "hash": sha256_hex("b") })));
        }
    }

    #[test]
    fn a_refusal_about_no_known_chapter_keeps_its_words() {
        for details in [None, Some(json!({ "hash": "0" })), Some(json!({}))] {
            let fake = Fake::default();
            let refusal = BoardError {
                details,
                ..BoardError::new(400, "invalid_content", "Nội dung bị từ chối")
            };
            fake.fail_once("/contents", refusal);
            let error = run(&fake, &[orig(1, "A", "a")], |_, _| {}).unwrap_err();
            assert_eq!(error.message, "Nội dung bị từ chối");
        }
    }

    #[test]
    fn a_title_over_the_limit_is_refused_before_any_request() {
        let fake = Fake::default();
        let long = format!("Hắn mở mắt{}", "ra".repeat(250));
        let error = run(&fake, &[orig(1, "A", "a"), orig(2, &long, "b")], |_, _| {}).unwrap_err();
        assert_eq!((error.status, error.code.as_str()), (0, "title_too_long"));
        assert!(error.message.contains("\"Hắn mở mắtrara"));
        assert!(error.message.contains("510 ký tự"));
        assert!(error.message.contains("Dòng đầu = tên chương"));
        assert!(error.message.chars().count() < 350, "{}", error.message);
        assert!(fake.paths().is_empty());
    }

    #[test]
    fn titles_are_measured_like_the_server_does() {
        // JavaScript counts UTF-16 units: an accented letter is one, an emoji two.
        let fake = Fake::default();
        run(&fake, &[orig(1, &"ế".repeat(500), "a")], |_, _| {}).unwrap();
        run(&fake, &[orig(1, &"😀".repeat(250), "a")], |_, _| {}).unwrap();
        let error = run(&fake, &[orig(1, &"😀".repeat(251), "a")], |_, _| {}).unwrap_err();
        assert_eq!(error.code, "title_too_long");
    }

    #[test]
    fn long_titles_are_cut_in_every_error_that_names_a_chapter() {
        let title = "ế".repeat(400);
        let shown = format!("\"{}…\"", "ế".repeat(80));

        let refused = Fake::default();
        refused.fail_once(
            "/contents",
            BoardError {
                details: Some(json!({ "hash": sha256_hex("a") })),
                ..BoardError::new(400, "invalid_content", "x")
            },
        );
        let error = run(&refused, &[orig(1, &title, "a")], |_, _| {}).unwrap_err();
        assert_eq!(error.message, format!("Chương {}: x", shown));

        let huge = "x".repeat(4_100_000);
        let error = run(&Fake::default(), &[orig(1, &title, &huge)], |_, _| {}).unwrap_err();
        assert_eq!(error.code, "chapter_too_large");
        assert!(error.message.contains(&shown));
    }

    #[test]
    fn a_missing_key_sends_the_user_to_the_right_settings() {
        let error = resolve_key("").unwrap_err();
        assert!(error.message.contains("Cài đặt → Server nổi bảng"));
    }

    /// A server that takes a request and never answers, until the client gives up.
    fn hanging_server() -> (String, std::thread::JoinHandle<()>) {
        use std::io::Read;
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut conn, _) = listener.accept().unwrap();
            let mut buf = [0u8; 8192];
            while matches!(conn.read(&mut buf), Ok(n) if n > 0) {}
        });
        (origin, server)
    }

    #[test]
    fn a_server_that_hangs_is_given_up_after_the_limit_of_the_call() {
        let (origin, server) = hanging_server();
        let started = std::time::Instant::now();
        let limit = Duration::from_millis(300);
        let error = tauri::async_runtime::block_on(call_at(
            &origin,
            limit,
            Method::GET,
            "/api/stories",
            "key",
            None,
        ))
        .unwrap_err();
        assert!(started.elapsed() >= limit);
        assert!(started.elapsed() < Duration::from_secs(10));
        assert_eq!((error.status, error.code.as_str()), (0, "network"));
        assert!(error.message.contains("hết thời gian chờ"));
        server.join().unwrap();
    }

    #[test]
    fn connecting_is_given_up_long_before_a_slow_answer() {
        // A host that does not answer at all cannot be had in a test: look at the setting.
        let client = format!("{:?}", client_builder());
        assert!(client.contains("connect_timeout: 10s"), "{}", client);
        assert_eq!(READ_TIMEOUT, Duration::from_secs(30));
        assert_eq!(REQUEST_TIMEOUT, Duration::from_secs(120));
    }

    #[test]
    fn only_pause_and_resume_make_a_path() {
        assert_eq!(action_path(5, "pause").unwrap(), "/api/stories/5/pause");
        assert_eq!(action_path(5, "resume").unwrap(), "/api/stories/5/resume");
        for bad in ["", "delete", "pause/../x", "Pause"] {
            assert_eq!(action_path(5, bad).unwrap_err().code, "bad_action");
        }
    }

    #[test]
    fn a_resync_is_asked_with_a_post_and_taken_back_with_a_delete() {
        let (method, path, body) = resync_request(5, Some(30));
        assert_eq!(method, Method::POST);
        assert_eq!(path, "/api/stories/5/resync");
        assert_eq!(body, Some(json!({ "from": 30 })));
        let (method, path, body) = resync_request(5, None);
        assert_eq!(method, Method::DELETE);
        assert_eq!(path, "/api/stories/5/resync");
        assert_eq!(body, None);
    }

    #[test]
    fn a_redirect_is_an_error_and_is_not_followed() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let target = TcpListener::bind("127.0.0.1:0").unwrap();
        target.set_nonblocking(true).unwrap();
        let first = TcpListener::bind("127.0.0.1:0").unwrap();
        let location = format!("http://{}/stolen", target.local_addr().unwrap());
        let origin = format!("http://{}", first.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            let (mut conn, _) = first.accept().unwrap();
            let mut buf = [0u8; 8192];
            let _ = conn.read(&mut buf);
            let body = r#"{"data":{"id":1}}"#;
            let reply = format!(
                "HTTP/1.1 307 Temporary Redirect\r\nLocation: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                location,
                body.len(),
                body
            );
            conn.write_all(reply.as_bytes()).unwrap();
        });
        let error = tauri::async_runtime::block_on(call_at(
            &origin,
            REQUEST_TIMEOUT,
            Method::PUT,
            "/api/accounts/u",
            "key",
            Some(&json!({"cookie":"secret"})),
        ))
        .unwrap_err();
        server.join().unwrap();
        assert_eq!(error.code, "bad_response");
        assert_eq!(error.status, 307);
        assert!(
            target.accept().is_err(),
            "the redirect target got a request"
        );
    }
}
