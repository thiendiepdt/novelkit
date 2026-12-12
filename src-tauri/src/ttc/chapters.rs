use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{AppHandle, Emitter, Listener};
use tokio::fs::OpenOptions;
use tokio::io::AsyncWriteExt;
use tokio::time::sleep;

use super::client::{get_client, get_session_for, get_ttc_base, user_agent};
use super::types::*;
use super::utils::sanitize_filename;

// ─── Fetch Chapters Command ───────────────────────────────

#[tauri::command]
pub async fn ttc_fetch_chapters(
    app: AppHandle,
    book_id: i64,
    page: Option<i64>,
    limit: Option<i64>,
    account: Option<String>,
) -> Result<TtcChaptersResponse, String> {
    let session = get_session_for(&app, account.as_deref())?;

    let page = page.unwrap_or(1);
    let limit = limit.unwrap_or(50);
    let base_url = get_ttc_base(&app).await?;
    let url = format!(
        "{}/api/get-chapters/{}?page={}&limit={}",
        base_url, book_id, page, limit
    );

    let client = get_client(&app);
    let resp = client
        .get(&url)
        .header("Cookie", format!("session={}", session))
        .header("User-Agent", user_agent(&app))
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }

    let text = resp
        .text()
        .await
        .map_err(|e| format!("Read error: {}", e))?;

    let body: TtcChaptersResponse = serde_json::from_str(&text).map_err(|e| {
        let preview = &text[..text.len().min(500)];
        log::error!("Chapter API parse error: {}. Raw: {}", e, preview);
        format!("Parse error: {}. Response: {}", e, preview)
    })?;

    Ok(body)
}

// ─── Read Folder Files Command (For Splitter) ───────────────

/// Read every .txt file in the folder (natural-sorted by the first number in
/// the file name) and return them individually so the frontend can either
/// concatenate them or treat each file as one chapter.
#[tauri::command]
pub async fn ttc_read_folder_files(folder_path: String) -> Result<Vec<FolderFile>, String> {
    let dir = std::fs::read_dir(&folder_path).map_err(|e| format!("Cannot read folder: {}", e))?;

    let mut files: Vec<String> = dir
        .filter_map(|entry| {
            let entry = entry.ok()?;
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(".txt") {
                Some(name)
            } else {
                None
            }
        })
        .collect();

    // Natural sort: extract first number and sort by it
    let num_re = Regex::new(r"\d+").unwrap();
    files.sort_by(|a, b| {
        let num_a = num_re
            .captures(a)
            .and_then(|c| c[0].parse::<i64>().ok())
            .unwrap_or(i64::MAX);
        let num_b = num_re
            .captures(b)
            .and_then(|c| c[0].parse::<i64>().ok())
            .unwrap_or(i64::MAX);
        if num_a != num_b {
            num_a.cmp(&num_b)
        } else {
            a.cmp(b)
        }
    });

    let mut result = Vec::with_capacity(files.len());
    for file_name in files {
        let file_path = Path::new(&folder_path).join(&file_name);
        if let Ok(text) = std::fs::read_to_string(&file_path) {
            result.push(FolderFile { name: file_name, text });
        }
    }

    Ok(result)
}

// ─── CSRF & Upload Nonce Helper ────────────────────────────

/// Attempts at loading `/dang-chuong/{id}` before giving up on a transient failure.
const TOKEN_ATTEMPTS: u64 = 3;

/// Load the upload form for its tokens. TTC sometimes answers this page with a 5xx
/// (several jobs started back to back, e.g. "Check vô hố"), so transient failures
/// (connection error, 5xx, 429) are retried with a growing pause.
async fn ttc_fetch_upload_tokens(
    client: &reqwest::Client,
    base_url: &str,
    session: &str,
    user_agent: &str,
    book_id: i64,
    cancel: Option<&AtomicBool>,
) -> Result<(String, String), String> {
    let mut attempt = 1;
    loop {
        match ttc_fetch_upload_tokens_once(client, base_url, session, user_agent, book_id).await {
            Ok(tokens) => return Ok(tokens),
            Err((msg, transient)) if transient && attempt < TOKEN_ATTEMPTS => {
                log::warn!(
                    "Token fetch for book {} failed (attempt {}/{}): {}",
                    book_id,
                    attempt,
                    TOKEN_ATTEMPTS,
                    msg
                );
                // Sleep in 1s steps so a cancel is seen within a second.
                for _ in 0..3 * attempt {
                    if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
                        return Err("Bị hủy bởi người dùng".to_string());
                    }
                    sleep(std::time::Duration::from_secs(1)).await;
                }
                if cancel.is_some_and(|c| c.load(Ordering::SeqCst)) {
                    return Err("Bị hủy bởi người dùng".to_string());
                }
                attempt += 1;
            }
            Err((msg, transient)) => {
                log::warn!("Token fetch for book {} failed: {}", book_id, msg);
                return Err(if transient && attempt > 1 {
                    format!("{} (đã thử {} lần)", msg, attempt)
                } else {
                    msg
                });
            }
        }
    }
}

/// One attempt; the error carries whether it is worth retrying.
async fn ttc_fetch_upload_tokens_once(
    client: &reqwest::Client,
    base_url: &str,
    session: &str,
    user_agent: &str,
    book_id: i64,
) -> Result<(String, String), (String, bool)> {
    let url = format!("{}/dang-chuong/{}", base_url, book_id);
    let resp = client
        .get(&url)
        .header("Cookie", format!("session={}", session))
        .header("User-Agent", user_agent)
        .send()
        .await
        .map_err(|e| (format!("Lỗi kết nối khi lấy Token: {}", e), true))?;

    let status = resp.status();
    if !status.is_success() {
        let body = resp.text().await.unwrap_or_default();
        log::warn!(
            "GET /dang-chuong/{} -> HTTP {}: {}",
            book_id,
            status,
            truncate_chars(body.trim(), 500)
        );
        let transient =
            status.is_server_error() || status == reqwest::StatusCode::TOO_MANY_REQUESTS;
        return Err((
            format!("Lỗi {} khi lấy Token", describe_http_failure(status, &body)),
            transient,
        ));
    }

    let html = resp
        .text()
        .await
        .map_err(|e| (format!("Lỗi đọc HTML: {}", e), true))?;

    let csrf_token = Regex::new(r#"name="?_csrf"?\s+value="([^"]+)""#)
        .unwrap()
        .captures(&html)
        .map(|caps| caps[1].to_string())
        .ok_or_else(|| {
            (
                "Không tìm thấy _csrf token trên trang đăng chương".to_string(),
                false,
            )
        })?;

    let upload_nonce = Regex::new(r#"name="?_upload_nonce"?\s+value="([^"]+)""#)
        .unwrap()
        .captures(&html)
        .map(|caps| caps[1].to_string())
        .ok_or_else(|| {
            (
                "Không tìm thấy _upload_nonce trên trang đăng chương".to_string(),
                false,
            )
        })?;

    Ok((csrf_token, upload_nonce))
}

// ─── Upload Chapters Command ──────────────────────────────

#[tauri::command]
pub async fn ttc_upload_chapters(
    app: AppHandle,
    options: UploadOptions,
    job_id: String,
) -> Result<(), String> {
    let session = get_session_for(&app, options.account.as_deref())?;

    let chapters: Vec<&ParsedChapter> = options.chapters.iter().collect();

    let total = chapters.len();
    let delay = options.delay_ms.unwrap_or(1000);
    let price = options.price.unwrap_or(0);
    let unlock_timer = options.unlock_timer.clone().unwrap_or_default();
    let client = get_client(&app);
    let base_url = get_ttc_base(&app).await?;
    // One browser identity for the whole job: the upload page and every batch posted from it.
    let ua = user_agent(&app);

    // Fetch Tokens
    let (mut csrf_token, upload_nonce) =
        match ttc_fetch_upload_tokens(&client, &base_url, &session, &ua, options.book_id, None)
            .await
        {
            Ok(tokens) => tokens,
            Err(e) => return Err(e),
        };

    // Cancellation support
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let cancel_flag_clone = Arc::clone(&cancel_flag);
    let cancel_event_name = format!("ttc://cancel-upload-{}", job_id);

    let _cancel_listener = app.listen(cancel_event_name, move |_| {
        cancel_flag_clone.store(true, Ordering::SeqCst);
    });

    let mut success_count = 0usize;
    let mut fail_count = 0usize;
    let mut current_nonce = upload_nonce;

    for (chunk_idx, chunk) in chapters.chunks(100).enumerate() {
        if cancel_flag.load(Ordering::SeqCst) {
            log::info!("Upload job {} cancelled by user", job_id);
            return Err("Bị hủy bởi người dùng".to_string());
        }

        let chunk_size = chunk.len();
        // Emit progress
        app.emit(
            "ttc://upload-progress",
            UploadProgressEvent {
                job_id: Some(job_id.clone()),
                current: success_count + fail_count,
                total,
                current_title: format!("Đang up batch {} ({} chương)", chunk_idx + 1, chunk_size),
                success: success_count,
                failed: fail_count,
                status: "uploading".into(),
                message: None,
            },
        )
        .ok();

        let mut payload_chapters = Vec::new();
        for chapter in chunk {
            payload_chapters.push(UploadChapterItem {
                index: chapter.index,
                title: chapter.title.clone(),
                content: chapter.content.clone(),
                word_count: chapter.word_count,
                price: chapter.price.unwrap_or(price),
                link: String::new(),
            });
        }

        let payload = UploadChapterPayload {
            chapters: payload_chapters,
            upload_type: "normal".into(),
            scheduled_at: String::new(),
            unlock_timer: unlock_timer.clone(),
            serial_mode: false,
            serial_first_at: String::new(),
            serial_chunks_per_day: 5,
        };

        let url = format!("{}/luu-cac-chuong/{}", base_url, options.book_id);

        // Every way out of this loop is decided here: `Some(reason)` is a failed batch that
        // aborts the job, `None` is a posted batch. Cancellation returns early. No other exit.
        let mut refetches = 0u32;
        let mut waits = 0u32;
        let batch_failure: Option<String> = loop {
            // No request is sent after a cancel (also covers a cancel during a token refetch).
            if cancel_flag.load(Ordering::SeqCst) {
                log::info!("Upload job {} cancelled by user", job_id);
                return Err("Bị hủy bởi người dùng".to_string());
            }
            let resp = match client
                .post(&url)
                .header("Cookie", format!("session={}", session))
                .header("User-Agent", &ua)
                .header("Origin", &base_url)
                .header(
                    "Referer",
                    format!("{}/dang-chuong/{}", base_url, options.book_id),
                )
                .header("x-csrf-token", &csrf_token)
                .header("x-upload-nonce", &current_nonce)
                .json(&payload)
                .send()
                .await
            {
                Ok(resp) => resp,
                Err(e) => {
                    log::error!("Upload error for batch {}: {}", chunk_idx + 1, e);
                    break Some(format!(
                        "{}: Lỗi kết nối - {}",
                        chapter_range_label(chunk),
                        e
                    ));
                }
            };

            let status = resp.status();
            // A body lost mid-read is a lost answer: never count it as posted.
            let body_text = match resp.text().await {
                Ok(text) => text,
                Err(e) => {
                    log::error!("Reading the reply of batch {} failed: {}", chunk_idx + 1, e);
                    break Some(format!(
                        "{}: Lỗi đọc câu trả lời của TTC",
                        chapter_range_label(chunk)
                    ));
                }
            };

            match read_batch_reply(status, &body_text) {
                BatchReply::Posted { nonce } => {
                    success_count += chunk_size;
                    if let Some(new_nonce) = nonce {
                        current_nonce = new_nonce;
                    }
                    break None;
                }
                BatchReply::Wait(wait_secs) => {
                    if waits >= WAIT_MAX {
                        break Some(format!(
                            "{}: TTC vẫn bắt chờ sau {} lần",
                            chapter_range_label(chunk),
                            WAIT_MAX
                        ));
                    }
                    waits += 1;

                    let (title, message) = if status.is_success() {
                        log::warn!("Bị giới hạn tốc độ. Chờ {}s...", wait_secs);
                        (
                            format!("Tạm dừng chờ {}s...", wait_secs),
                            extract_server_message(&body_text),
                        )
                    } else {
                        log::warn!("HTTP {}. Chờ {}s...", status.as_u16(), wait_secs);
                        (
                            format!("HTTP {} - Tạm dừng chờ {}s...", status.as_u16(), wait_secs),
                            Some("Đang đăng chương quá nhanh".to_string()),
                        )
                    };
                    app.emit(
                        "ttc://upload-progress",
                        UploadProgressEvent {
                            job_id: Some(job_id.clone()),
                            current: success_count + fail_count,
                            total,
                            current_title: title,
                            success: success_count,
                            failed: fail_count,
                            status: "uploading".into(),
                            message,
                        },
                    )
                    .ok();

                    for _ in 0..wait_secs.saturating_add(2) {
                        if cancel_flag.load(Ordering::SeqCst) {
                            return Err("Bị hủy bởi người dùng".to_string());
                        }
                        tokio::time::sleep(std::time::Duration::from_secs(1)).await;
                    }
                }
                BatchReply::TokenRejected => {
                    let detail = describe_rejection(status, &body_text);
                    if refetches >= TOKEN_REFETCH_MAX {
                        log::warn!(
                            "Batch {}: TTC keeps rejecting the upload tokens: {}",
                            chunk_idx + 1,
                            detail
                        );
                        break Some(format!(
                            "{}: TTC liên tục từ chối token ({})",
                            chapter_range_label(chunk),
                            detail
                        ));
                    }
                    refetches += 1;
                    log::warn!(
                        "Batch {}: TTC rejected the upload tokens ({}), fetching new ones ({}/{})",
                        chunk_idx + 1,
                        detail,
                        refetches,
                        TOKEN_REFETCH_MAX
                    );
                    match ttc_fetch_upload_tokens(
                        &client,
                        &base_url,
                        &session,
                        &ua,
                        options.book_id,
                        Some(&cancel_flag),
                    )
                    .await
                    {
                        Ok((new_csrf, new_nonce)) => {
                            csrf_token = new_csrf;
                            current_nonce = new_nonce;
                        }
                        Err(e) => {
                            if cancel_flag.load(Ordering::SeqCst) {
                                return Err("Bị hủy bởi người dùng".to_string());
                            }
                            break Some(format!("{}: {}", chapter_range_label(chunk), e));
                        }
                    }
                }
                BatchReply::Refused(reason) => {
                    log::warn!("Upload failed for batch {}: {}", chunk_idx + 1, reason);
                    break Some(format!("{}: {}", chapter_range_label(chunk), reason));
                }
            }
        };
        if batch_failure.is_some() {
            fail_count += chunk_size;
        }

        // One failed batch aborts the whole book: report the reason and stop.
        if let Some(reason) = batch_failure {
            log::warn!(
                "Upload job {} stopped at batch {}: {}",
                job_id,
                chunk_idx + 1,
                reason
            );
            app.emit(
                "ttc://upload-progress",
                UploadProgressEvent {
                    job_id: Some(job_id.clone()),
                    current: success_count + fail_count,
                    total,
                    current_title: format!("Dừng tại batch {}", chunk_idx + 1),
                    success: success_count,
                    failed: fail_count,
                    status: "error".into(),
                    message: Some(reason.clone()),
                },
            )
            .ok();
            return Err(reason);
        }

        // Delay between chunks (except last)
        if chunk_idx < chapters.len() / 100 {
            for _ in 0..(delay / 100).max(1) {
                if cancel_flag.load(Ordering::SeqCst) {
                    return Err("Bị hủy bởi người dùng".to_string());
                }
                tokio::time::sleep(std::time::Duration::from_millis(100)).await;
            }
        }
    }

    // Emit final progress
    app.emit(
        "ttc://upload-progress",
        UploadProgressEvent {
            job_id: Some(job_id.clone()),
            current: total,
            total,
            current_title: String::new(),
            success: success_count,
            failed: fail_count,
            status: "done".into(),
            message: Some(format!(
                "Hoàn tất: {} thành công, {} thất bại",
                success_count, fail_count
            )),
        },
    )
    .ok();

    Ok(())
}

// ─── Batch reply decision ─────────────────────────────────

/// Fresh upload tokens fetched for one batch before it fails.
const TOKEN_REFETCH_MAX: u32 = 2;
/// "Please wait Ns" answers tolerated for one batch before it fails.
const WAIT_MAX: u32 = 3;

/// What TTC's answer to one posted batch means.
#[derive(Debug, PartialEq)]
enum BatchReply {
    /// Batch accepted; `nonce: None` keeps the current upload nonce.
    Posted { nonce: Option<String> },
    /// TTC asks to wait this many seconds, then retry.
    Wait(u64),
    /// CSRF token or upload nonce rejected: fetch new ones and retry.
    TokenRejected,
    /// TTC refused the batch for good; the text is the reason.
    Refused(String),
}

/// Decide what a batch answer means. Same rules as the server's `isTokenRejection` /
/// `parseWaitSeconds`; a 2xx that is not JSON counts as posted.
fn read_batch_reply(status: reqwest::StatusCode, body: &str) -> BatchReply {
    if status.is_success() {
        // After a session expires TTC answers with its login page as a 200.
        if body.trim_start().starts_with('<') {
            return BatchReply::Refused(
                "TTC trả về trang web thay vì kết quả, có thể phiên đăng nhập đã hết hạn".into(),
            );
        }
        let json = match serde_json::from_str::<serde_json::Value>(body) {
            Ok(v) if v.is_object() => v,
            // Empty or plain text: posted, as before.
            _ => return BatchReply::Posted { nonce: None },
        };
        // A JSON object is posted only on an explicit `success: true`.
        if json.get("success").and_then(|s| s.as_bool()) == Some(true) {
            let nonce = json.get("newNonce").and_then(|n| n.as_str()).map(str::to_string);
            return BatchReply::Posted { nonce };
        }
        let message = json
            .get("message")
            .and_then(|m| m.as_str())
            .unwrap_or_default()
            .to_string();
        if let Some(secs) = parse_wait_seconds(&message) {
            return BatchReply::Wait(secs);
        }
        if is_token_rejection(status, &message) {
            return BatchReply::TokenRejected;
        }
        // Never fall back to the raw body: it may carry a nonce.
        return BatchReply::Refused(if message.trim().is_empty() {
            "TTC từ chối khối chương".to_string()
        } else {
            message
        });
    }

    // Error bodies may carry only a `message` (no `success`), so don't go through the struct.
    let message = extract_message_field(body).unwrap_or_default();
    let wait_source = if status == reqwest::StatusCode::TOO_MANY_REQUESTS || body.contains("quá nhanh") {
        format!("{} {}", message, body)
    } else {
        message.clone()
    };
    if let Some(secs) = parse_wait_seconds(&wait_source) {
        return BatchReply::Wait(secs);
    }
    if is_token_rejection(status, &message) {
        return BatchReply::TokenRejected;
    }
    BatchReply::Refused(describe_http_failure(status, body))
}

/// Status and message of a rejection for the log and the final error (never tokens).
fn describe_rejection(status: reqwest::StatusCode, body: &str) -> String {
    if status.is_success() {
        match extract_server_message(body) {
            Some(msg) => format!("HTTP {} - {}", status.as_u16(), msg),
            None => format!("HTTP {}", status.as_u16()),
        }
    } else {
        describe_http_failure(status, body)
    }
}

/// Seconds from "chờ Ns" in TTC's text.
fn parse_wait_seconds(text: &str) -> Option<u64> {
    let caps = Regex::new(r"chờ\s+(\d+)s").unwrap().captures(text)?;
    Some(caps[1].parse().unwrap_or(60))
}

fn is_token_rejection(status: reqwest::StatusCode, message: &str) -> bool {
    status.as_u16() == 403
        || status.as_u16() == 419
        || Regex::new(r"(?i)csrf|nonce|token").unwrap().is_match(message)
}

// ─── Upload failure helpers ───────────────────────────────

/// Human-readable chapter range for a batch, e.g. "Chương 1–100" or "Chương 7".
fn chapter_range_label(chunk: &[&ParsedChapter]) -> String {
    match (chunk.first(), chunk.last()) {
        (Some(first), Some(last)) if first.index != last.index => {
            format!("Chương {}–{}", first.index, last.index)
        }
        (Some(first), _) => format!("Chương {}", first.index),
        _ => "Batch".to_string(),
    }
}

/// Truncate to `max` characters (not bytes, so multi-byte Vietnamese stays intact).
fn truncate_chars(s: &str, max: usize) -> String {
    let mut out: String = s.chars().take(max).collect();
    if s.chars().count() > max {
        out.push('…');
    }
    out
}

/// Pull `message` out of a TTC JSON error body, if the body is JSON.
fn extract_server_message(body: &str) -> Option<String> {
    extract_message_field(body).filter(|m| !m.trim().is_empty())
}

/// The `message` string of a JSON object body, whatever other fields it has.
fn extract_message_field(body: &str) -> Option<String> {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()?
        .get("message")?
        .as_str()
        .map(str::to_string)
}

/// Describe a non-2xx response: prefer TTC's JSON `message`, otherwise the
/// status line (HTML error pages are not worth showing to the user).
fn describe_http_failure(status: reqwest::StatusCode, body: &str) -> String {
    if let Some(msg) = extract_server_message(body) {
        return format!("HTTP {} - {}", status.as_u16(), msg);
    }
    let trimmed = body.trim();
    // HTML pages and JSON without a message are not worth showing (JSON may carry a nonce).
    let is_json = serde_json::from_str::<serde_json::Value>(trimmed).is_ok_and(|v| v.is_object() || v.is_array());
    if trimmed.is_empty() || trimmed.starts_with('<') || is_json {
        format!("HTTP {}", status)
    } else {
        format!("HTTP {} - {}", status.as_u16(), truncate_chars(trimmed, 200))
    }
}

#[cfg(test)]
mod upload_failure_tests {
    use super::*;

    fn ch(index: usize) -> ParsedChapter {
        ParsedChapter {
            index,
            title: String::new(),
            content: String::new(),
            word_count: 0,
            file_name: String::new(),
            price: None,
        }
    }

    #[test]
    fn range_label_for_multi_chapter_batch() {
        let (a, b) = (ch(1), ch(100));
        assert_eq!(chapter_range_label(&[&a, &b]), "Chương 1–100");
    }

    #[test]
    fn range_label_for_single_chapter_batch() {
        let a = ch(7);
        assert_eq!(chapter_range_label(&[&a]), "Chương 7");
    }

    #[test]
    fn extracts_message_from_ttc_json_error() {
        let body = r#"{"success":false,"message":"⚠️ Tiêu đề chương có từ ngữ vi phạm (đĩ). Vui lòng chỉnh sửa!"}"#;
        assert_eq!(
            extract_server_message(body).as_deref(),
            Some("⚠️ Tiêu đề chương có từ ngữ vi phạm (đĩ). Vui lòng chỉnh sửa!")
        );
    }

    #[test]
    fn html_body_yields_no_message() {
        assert!(extract_server_message("<html><body>Forbidden</body></html>").is_none());
    }

    #[test]
    fn http_failure_prefers_json_message() {
        let body = r#"{"success":false,"message":"Sách không tồn tại"}"#;
        assert_eq!(
            describe_http_failure(reqwest::StatusCode::BAD_REQUEST, body),
            "HTTP 400 - Sách không tồn tại"
        );
    }

    #[test]
    fn http_failure_with_html_body_shows_status_only() {
        assert_eq!(
            describe_http_failure(reqwest::StatusCode::FORBIDDEN, "<html>nope</html>"),
            "HTTP 403 Forbidden"
        );
    }

    #[test]
    fn truncate_counts_chars_not_bytes() {
        assert_eq!(truncate_chars("đĩ chương", 3), "đĩ …");
        assert_eq!(truncate_chars("ok", 10), "ok");
    }

    fn reply(code: u16, body: &str) -> BatchReply {
        read_batch_reply(reqwest::StatusCode::from_u16(code).unwrap(), body)
    }

    #[test]
    fn reply_posted_with_new_nonce() {
        assert_eq!(
            reply(200, r#"{"success":true,"newNonce":"n2"}"#),
            BatchReply::Posted { nonce: Some("n2".into()) }
        );
    }

    #[test]
    fn reply_plain_2xx_counts_as_posted() {
        assert_eq!(reply(200, ""), BatchReply::Posted { nonce: None });
        assert_eq!(reply(200, "OK"), BatchReply::Posted { nonce: None });
    }

    #[test]
    fn reply_html_2xx_is_a_refusal() {
        let expected = BatchReply::Refused(
            "TTC trả về trang web thay vì kết quả, có thể phiên đăng nhập đã hết hạn".into(),
        );
        assert_eq!(reply(200, "<html>"), expected);
        assert_eq!(reply(200, "  \n<!DOCTYPE html>"), expected);
    }

    #[test]
    fn reply_2xx_object_without_success_true_is_never_posted() {
        assert_eq!(reply(200, r#"{"message":"Vui lòng chờ 45s"}"#), BatchReply::Wait(45));
        assert_eq!(reply(200, r#"{"message":"CSRF token sai"}"#), BatchReply::TokenRejected);
        assert_eq!(
            reply(200, r#"{"error":"boom"}"#),
            BatchReply::Refused("TTC từ chối khối chương".into())
        );
        assert_eq!(
            reply(200, r#"{"success":false,"message":{"a":1}}"#),
            BatchReply::Refused("TTC từ chối khối chương".into())
        );
        assert_eq!(
            reply(200, r#"{"success":false,"newNonce":5}"#),
            BatchReply::Refused("TTC từ chối khối chương".into())
        );
        assert_eq!(
            reply(200, r#"{"success":"true"}"#),
            BatchReply::Refused("TTC từ chối khối chương".into())
        );
    }

    #[test]
    fn reply_success_with_non_string_nonce_keeps_nonce() {
        assert_eq!(
            reply(200, r#"{"success":true,"newNonce":5}"#),
            BatchReply::Posted { nonce: None }
        );
    }

    #[test]
    fn reply_refusal_never_echoes_the_raw_body() {
        let r = reply(200, r#"{"success":false,"newNonce":"SECRET"}"#);
        assert!(!format!("{:?}", r).contains("SECRET"));
        let r = reply(500, r#"{"newNonce":"SECRET"}"#);
        assert_eq!(r, BatchReply::Refused("HTTP 500 Internal Server Error".into()));
    }

    #[test]
    fn reply_wait_from_json_message() {
        assert_eq!(
            reply(200, r#"{"success":false,"message":"Vui lòng chờ 45s"}"#),
            BatchReply::Wait(45)
        );
    }

    #[test]
    fn reply_wait_from_429_body() {
        assert_eq!(reply(429, "Đăng quá nhanh, chờ 30s"), BatchReply::Wait(30));
    }

    #[test]
    fn reply_token_rejections() {
        assert_eq!(
            reply(200, r#"{"success":false,"message":"Upload nonce không hợp lệ"}"#),
            BatchReply::TokenRejected
        );
        assert_eq!(reply(403, "<html>"), BatchReply::TokenRejected);
        assert_eq!(reply(419, ""), BatchReply::TokenRejected);
        assert_eq!(
            reply(400, r#"{"message":"CSRF token sai"}"#),
            BatchReply::TokenRejected
        );
    }

    #[test]
    fn reply_refused() {
        assert_eq!(
            reply(200, r#"{"success":false,"message":"Chương trùng"}"#),
            BatchReply::Refused("Chương trùng".into())
        );
        assert_eq!(
            reply(500, "<html>"),
            BatchReply::Refused("HTTP 500 Internal Server Error".into())
        );
    }

    #[test]
    fn reply_wait_wins_over_token_words() {
        assert_eq!(
            reply(200, r#"{"success":false,"message":"token: chờ 5s"}"#),
            BatchReply::Wait(5)
        );
    }
}

// ─── Download Chapter Command ─────────────────────────────

#[tauri::command]
pub async fn ttc_download_chapter(
    app: AppHandle,
    book_id: i64,
    chapter_number: i64,
    account: Option<String>,
) -> Result<DownloadedChapter, String> {
    let session = get_session_for(&app, account.as_deref())?;

    let base_url = get_ttc_base(&app).await?;
    let url = format!("{}/sua-chuong/{}/{}", base_url, book_id, chapter_number);

    let client = get_client(&app);
    let resp = client
        .get(&url)
        .header("Cookie", format!("session={}", session))
        .header("User-Agent", user_agent(&app))
        .send()
        .await
        .map_err(|e| format!("Request failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }

    let html = resp
        .text()
        .await
        .map_err(|e| format!("Read error: {}", e))?;

    // Parse the HTML document
    let document = scraper::Html::parse_document(&html);

    // Extract title from: <input ... name="title" ... value="...">
    let title_selector = scraper::Selector::parse("input[name='title']").unwrap();
    let title = document
        .select(&title_selector)
        .next()
        .and_then(|el| el.value().attr("value"))
        .map(|s| s.to_string())
        .ok_or("Không tìm thấy tiêu đề chương trong trang sửa chương")?;

    // Extract content from: <textarea ... name="content" ...>...</textarea>
    let content_selector = scraper::Selector::parse("textarea[name='content']").unwrap();
    let mut content = document
        .select(&content_selector)
        .next()
        .map(|el| el.text().collect::<String>())
        .ok_or("Không tìm thấy nội dung chương trong trang sửa chương")?;

    // Normalize HTML line breaks
    content = content
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</p><p>", "\n\n")
        .replace("<p>", "")
        .replace("</p>", "\n");

    Ok(DownloadedChapter { title, content })
}

// ─── Download All Chapters Command ────────────────────────

#[tauri::command]
pub async fn ttc_download_all_chapters(
    app: AppHandle,
    options: DownloadAllOptions,
    job_id: String,
) -> Result<(), String> {
    let cancel_flag = Arc::new(AtomicBool::new(false));
    let cancel_flag_clone = cancel_flag.clone();

    let event_name = format!("ttc://cancel-download-{}", job_id);
    let event_id = app.listen(event_name.clone(), move |_| {
        cancel_flag_clone.store(true, Ordering::SeqCst);
    });

    let app_clone = app.clone();
    let emit = move |event: DownloadAllProgressEvent| {
        let _ = app_clone.emit("ttc://download-all-progress", event);
    };

    emit(DownloadAllProgressEvent {
        current: 0,
        total: 0,
        current_title: "Đang lấy danh sách chương...".to_string(),
        success: 0,
        failed: 0,
        status: "fetching_list".to_string(),
        message: None,
    });

    // 1. Fetch all chapters
    let mut all_chapters = Vec::new();
    let mut current_page = 1;
    let mut total_pages = 1;

    while current_page <= total_pages {
        if cancel_flag.load(Ordering::SeqCst) {
            app.unlisten(event_id);
            return Err("Bị hủy bởi người dùng".into());
        }

        match ttc_fetch_chapters(app.clone(), options.book_id, Some(current_page), Some(100), options.account.clone()).await
        {
            Ok(resp) => {
                total_pages = resp.total_pages;
                all_chapters.extend(resp.chapters);
                current_page += 1;
            }
            Err(e) => {
                return Err(format!(
                    "Lỗi khi lấy danh sách chương trang {}: {}",
                    current_page, e
                ));
            }
        }
    }

    let total = all_chapters.len();
    if total == 0 {
        return Err("Không tìm thấy chương nào để tải.".to_string());
    }

    all_chapters.sort_by_key(|chapter| chapter.chapter_number);

    let mut success_count = 0;
    let mut failed_count = 0;
    let delay = std::time::Duration::from_millis(options.delay_ms.unwrap_or(100));
    let chunk_size = options.chunk_size.unwrap_or(100) as usize;

    let thread_count = options.threads.unwrap_or(1).max(1).min(5) as usize;
    let indexed_chapters: Vec<(usize, &TtcChapter)> = all_chapters.iter().enumerate().collect();

    for chunk in indexed_chapters.chunks(thread_count) {
        if cancel_flag.load(Ordering::SeqCst) {
            app.unlisten(event_id);
            return Err("Bị hủy bởi người dùng".into());
        }

        let mut futures = Vec::new();

        for (i, ch) in chunk {
            emit(DownloadAllProgressEvent {
                current: *i,
                total,
                current_title: ch.title.clone(),
                success: success_count,
                failed: failed_count,
                status: "downloading".to_string(),
                message: None,
            });

            let app_clone = app.clone();
            let book_id = options.book_id;
            let chapter_number = ch.chapter_number;
            let account = options.account.clone();

            futures.push(async move {
                let res = ttc_download_chapter(app_clone, book_id, chapter_number, account).await;
                (*i, (*ch).clone(), res)
            });
        }

        let results = futures::future::join_all(futures).await;

        for (i, ch, result) in results {
            match result {
                Ok(downloaded) => {
                    let content_to_write =
                        format!("{}\n\n{}\n\n", downloaded.title, downloaded.content);

                    let file_path = match options.mode.as_str() {
                        "single" => PathBuf::from(&options.save_dir),
                        "split" => {
                            let name = format!(
                                "Chương {:04} - {}.txt",
                                ch.chapter_number,
                                sanitize_filename(&ch.title)
                            );
                            Path::new(&options.save_dir).join(name)
                        }
                        "chunked" => {
                            let chunk_index = i / chunk_size;
                            let start_chap = chunk_index * chunk_size + 1;
                            let end_chap = std::cmp::min((chunk_index + 1) * chunk_size, total);
                            let name = format!(
                                "{} ({} - {}).txt",
                                sanitize_filename(&options.book_title),
                                start_chap,
                                end_chap
                            );
                            Path::new(&options.save_dir).join(name)
                        }
                        _ => return Err(format!("Chế độ tải không hợp lệ: {}", options.mode)),
                    };

                    let mut file_opts = OpenOptions::new();
                    file_opts.create(true).append(true);
                    if options.mode == "split" {
                        file_opts.write(true).truncate(true).append(false);
                    }

                    match file_opts.open(&file_path).await {
                        Ok(mut f) => {
                            if let Err(e) = f.write_all(content_to_write.as_bytes()).await {
                                failed_count += 1;
                                log::error!("Write error: {}", e);
                            } else {
                                success_count += 1;
                            }
                        }
                        Err(e) => {
                            failed_count += 1;
                            log::error!("File open error: {}", e);
                        }
                    }
                }
                Err(e) => {
                    failed_count += 1;
                    log::error!("Download chapter {} error: {}", ch.chapter_number, e);
                }
            }
        }

        sleep(delay).await;
    }

    emit(DownloadAllProgressEvent {
        current: total,
        total,
        current_title: "".to_string(),
        success: success_count,
        failed: failed_count,
        status: "done".to_string(),
        message: Some(format!(
            "Hoàn tất: {} thành công, {} thất bại",
            success_count, failed_count
        )),
    });

    app.unlisten(event_id);
    Ok(())
}
