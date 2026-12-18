use regex::Regex;
use tauri::AppHandle;

use super::client::{get_client, get_session, get_ttc_base, user_agent};
use super::proxy::{client_through, describe_send_error, parse_proxy, refused_login, scrub, ParsedProxy};
use super::types::{TtcBooksResponse, TtcCreateStoryResponse};

// ─── Fetch Books Command ──────────────────────────────────

#[tauri::command]
pub async fn ttc_fetch_books(
    app: AppHandle,
    page: Option<i64>,
    limit: Option<i64>,
    keyword: Option<String>,
    status: Option<String>,
) -> Result<TtcBooksResponse, String> {
    let session = get_session(&app)?;

    let page = page.unwrap_or(1);
    let limit = limit.unwrap_or(20);
    let keyword = keyword.unwrap_or_default();
    let status = status.unwrap_or_else(|| "ongoing".to_string());
    let base_url = get_ttc_base(&app).await?;
    let url = format!(
        "{}/my-stories?keyword={}&status={}&page={}&limit={}&sortBy=updated_at&sortDir=desc&ajax=true",
        base_url,
        urlencoding::encode(&keyword),
        urlencoding::encode(&status),
        page,
        limit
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

    let body: TtcBooksResponse = resp
        .json()
        .await
        .map_err(|e| format!("Parse error: {}", e))?;

    Ok(body)
}

// ─── Fetch HTML Command ──────────────────────────────────

#[tauri::command]
pub async fn ttc_fetch_html(app: AppHandle, path: String) -> Result<String, String> {
    let session = get_session(&app)?;

    let base_url = get_ttc_base(&app).await?;
    let url = format!("{}{}", base_url, path);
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

    resp.text()
        .await
        .map_err(|e| format!("Text parse failed: {}", e))
}

// ─── Submit Multipart Command ───────────────────────────────

#[tauri::command]
pub async fn ttc_submit_multipart(
    app: AppHandle,
    path: String,
    fields: Vec<(String, String)>,
) -> Result<String, String> {
    let session = get_session(&app)?;

    let base_url = get_ttc_base(&app).await?;
    let url = format!("{}{}", base_url, path);

    let mut form = reqwest::multipart::Form::new();
    for (k, v) in fields {
        form = form.text(k, v);
    }

    let client = get_client(&app);
    let resp = client
        .post(&url)
        .header("Cookie", format!("session={}", session))
        .header("User-Agent", user_agent(&app))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Submit failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }

    resp.text()
        .await
        .map_err(|e| format!("Response parse failed: {}", e))
}

// ─── Create Story Command ─────────────────────────────────

/// TTC answers the create form with JSON when asked to (`Accept: application/json`):
/// `{ success, message?, redirectUrl? }`. Anything else (usually the HTML login page
/// after the session expired) is reported as an error instead of a silent success.
fn parse_create_story_response(status: u16, body: &str) -> Result<TtcCreateStoryResponse, String> {
    serde_json::from_str::<TtcCreateStoryResponse>(body).map_err(|_| {
        format!(
            "TTC trả về dữ liệu không mong đợi (HTTP {}). Có thể phiên đăng nhập đã hết hạn, hãy đăng nhập lại.",
            status
        )
    })
}

/// Send the create-story form with `client` and read TTC's answer. `proxy` is the one `client`
/// goes through, if any: its failures are told as the proxy's, never quoting its address.
async fn create_story_with(
    client: &reqwest::Client,
    base_url: &str,
    session: &str,
    user_agent: &str,
    fields: Vec<(String, String)>,
    proxy: Option<&ParsedProxy>,
) -> Result<TtcCreateStoryResponse, String> {
    let url = format!("{}/dang-truyen", base_url);

    let mut form = reqwest::multipart::Form::new();
    for (k, v) in fields {
        form = form.text(k, v);
    }

    let resp = client
        .post(&url)
        .header("Cookie", format!("session={}", session))
        .header("User-Agent", user_agent)
        .header("Accept", "application/json")
        .header("Origin", base_url)
        .header("Referer", &url)
        .multipart(form)
        .send()
        .await
        .map_err(|e| match proxy {
            Some(proxy) => describe_send_error(&e, proxy),
            None => format!("Không gửi được yêu cầu đăng truyện: {}", e),
        })?;

    let status = resp.status().as_u16();
    if let (Some(proxy), 407) = (proxy, status) {
        return Err(refused_login(proxy));
    }
    let body = resp.text().await.map_err(|e| {
        let text = format!("Không đọc được phản hồi của TTC: {}", e);
        proxy.map_or_else(|| text.clone(), |proxy| scrub(&text, proxy))
    })?;

    parse_create_story_response(status, &body).map_err(|text| match proxy {
        // Not JSON through a proxy: a challenge page for its IP, or TTC not taking the session
        // from another IP, as likely as an expired login.
        Some(proxy) => format!(
            "TTC trả về dữ liệu không mong đợi khi gửi qua proxy {} (HTTP {}): có thể TTC chặn IP của proxy hoặc không nhận phiên đăng nhập từ IP khác. Thử tắt proxy ở Cài đặt → TTC Uploader; vẫn lỗi thì đăng nhập lại.",
            proxy.host, status
        ),
        None => text,
    })
}

/// Submit TTC's "Đăng Truyện Mới" form (`POST /dang-truyen`, multipart, text fields only).
/// The cover is uploaded afterwards with `ttc_upload_cover`, like the site's own flow.
///
/// `proxy` (blank or absent: direct) is used for this one request only: TTC limits the stories
/// created from one IP, and nothing else of the flow needs another IP.
#[tauri::command]
pub async fn ttc_create_story(
    app: AppHandle,
    fields: Vec<(String, String)>,
    proxy: Option<String>,
) -> Result<TtcCreateStoryResponse, String> {
    let session = get_session(&app)?;
    let proxy = match proxy.as_deref().map(str::trim).filter(|p| !p.is_empty()) {
        Some(address) => Some(parse_proxy(address)?),
        None => None,
    };

    let base_url = get_ttc_base(&app).await?;
    let client = match &proxy {
        Some(proxy) => client_through(proxy)?,
        None => get_client(&app),
    };
    create_story_with(&client, &base_url, &session, &user_agent(&app), fields, proxy.as_ref()).await
}

// ─── Delete Story Command ─────────────────────────────────

/// The session's CSRF token. `/my-stories` does not carry one, so it is read from the
/// create-story form, which every logged-in account can open.
fn extract_csrf_token(html: &str) -> Option<String> {
    Regex::new(r#"name="?_csrf"?\s+value="([^"]+)""#)
        .unwrap()
        .captures(html)
        .map(|caps| caps[1].to_string())
}

/// One flash message of a TTC page: `window.PAGE_DATA = { successMsg: "..." | null, ... }`.
fn page_data_message(html: &str, key: &str) -> Option<String> {
    let pattern = format!(r#"{}:\s*("(?:[^"\\]|\\.)*")"#, regex::escape(key));
    let caps = Regex::new(&pattern).ok()?.captures(html)?;
    // The value is a JS string literal; JSON decoding handles its escapes.
    serde_json::from_str::<String>(&caps[1])
        .ok()
        .map(|message| message.trim().to_string())
        .filter(|message| !message.is_empty())
}

/// TTC answers a delete with a redirect to `/my-stories` and reports the outcome there as a
/// flash message. `Ok(Some(msg))` = TTC confirmed, `Ok(None)` = the page said nothing either
/// way (the caller should re-check the list), `Err(msg)` = TTC refused.
fn interpret_delete_result(status: u16, html: &str) -> Result<Option<String>, String> {
    if let Some(message) = page_data_message(html, "errorMsg") {
        return Err(message);
    }
    if let Some(message) = page_data_message(html, "successMsg") {
        return Ok(Some(message));
    }
    if (200..300).contains(&status) {
        return Ok(None);
    }
    Err(format!(
        "TTC từ chối yêu cầu xóa truyện (HTTP {}). Có thể phiên đăng nhập đã hết hạn, hãy đăng nhập lại.",
        status
    ))
}

/// Delete one of the account's stories (`POST /xoa-truyen/{id}`).
///
/// The site no longer shows a button for this, but the route is still served; TTC itself
/// decides whether the story may be deleted and its answer is passed on unchanged.
/// Irreversible: the frontend must confirm with the user first.
#[tauri::command]
pub async fn ttc_delete_story(app: AppHandle, book_id: i64) -> Result<Option<String>, String> {
    let session = get_session(&app)?;
    let base_url = get_ttc_base(&app).await?;
    let client = get_client(&app);
    let cookie = format!("session={}", session);

    let form_page = client
        .get(format!("{}/dang-truyen", base_url))
        .header("Cookie", &cookie)
        .header("User-Agent", user_agent(&app))
        .send()
        .await
        .map_err(|e| format!("Không lấy được token từ TTC: {}", e))?
        .text()
        .await
        .map_err(|e| format!("Không đọc được trang TTC: {}", e))?;
    let csrf_token = extract_csrf_token(&form_page).ok_or_else(|| {
        "Không tìm thấy token CSRF trên TTC (có thể phiên đăng nhập đã hết hạn)".to_string()
    })?;

    // reqwest follows the 302 to /my-stories as a GET on the same host (headers kept),
    // so the response read below is the landing page that carries the flash message.
    let resp = client
        .post(format!("{}/xoa-truyen/{}", base_url, book_id))
        .header("Cookie", &cookie)
        .header("User-Agent", user_agent(&app))
        .header("Origin", &base_url)
        .header("Referer", format!("{}/my-stories", base_url))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(format!("_csrf={}", urlencoding::encode(&csrf_token)))
        .send()
        .await
        .map_err(|e| format!("Không gửi được yêu cầu xóa truyện: {}", e))?;

    let status = resp.status().as_u16();
    let html = resp
        .text()
        .await
        .map_err(|e| format!("Không đọc được phản hồi của TTC: {}", e))?;

    interpret_delete_result(status, &html)
}

// ─── Upload Cover Command ─────────────────────────────────

#[tauri::command]
pub async fn ttc_upload_cover(
    app: AppHandle,
    book_id: i64,
    image_bytes: Vec<u8>,
    mime_type: String,
) -> Result<String, String> {
    let session = get_session(&app)?;

    let ext = match mime_type.as_str() {
        "image/png" => "png",
        "image/jpeg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "jpg",
    };

    let file_name = format!("cover.{}", ext);

    let part = reqwest::multipart::Part::bytes(image_bytes)
        .file_name(file_name)
        .mime_str(&mime_type)
        .map_err(|e| format!("Lỗi tạo part: {}", e))?;

    let form = reqwest::multipart::Form::new().part("poster", part);

    let base_url = get_ttc_base(&app).await?;
    let url = format!("{}/upload-anh-bia/{}", base_url, book_id);
    let client = get_client(&app);
    let resp = client
        .post(&url)
        .header("Cookie", format!("session={}", session))
        .header("User-Agent", user_agent(&app))
        .multipart(form)
        .send()
        .await
        .map_err(|e| format!("Upload failed: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }

    resp.text()
        .await
        .map_err(|e| format!("Response parse failed: {}", e))
}

#[cfg(test)]
mod create_story_tests {
    use super::*;

    #[test]
    fn parses_success_with_redirect_to_cover_page() {
        let resp = parse_create_story_response(200, r#"{"success":true,"redirectUrl":"/upload-anh-bia/12345"}"#).unwrap();
        assert!(resp.success);
        assert_eq!(resp.redirect_url.as_deref(), Some("/upload-anh-bia/12345"));
        assert_eq!(resp.message, None);
    }

    #[test]
    fn parses_server_rejection_even_on_error_status() {
        let resp = parse_create_story_response(400, r#"{"success":false,"message":"Truyện đã tồn tại"}"#).unwrap();
        assert!(!resp.success);
        assert_eq!(resp.message.as_deref(), Some("Truyện đã tồn tại"));
    }

    #[test]
    fn html_response_is_an_error_not_a_silent_success() {
        let err = parse_create_story_response(200, "<!DOCTYPE html><html>login</html>").unwrap_err();
        assert!(err.contains("HTTP 200"));
        assert!(err.contains("đăng nhập"));
    }

    use super::super::client::http_client_builder;
    use super::super::proxy::client_through_with;
    use std::time::{Duration, Instant};

    const CREATED: &str = r#"{"success":true,"redirectUrl":"/upload-anh-bia/5"}"#;
    const REFUSED_LOGIN: &str =
        "Proxy 127.0.0.1 từ chối đăng nhập (sai tên hoặc mật khẩu proxy). Kiểm tra proxy hoặc tắt nó ở Cài đặt → TTC Uploader.";

    fn ok_json(body: &str) -> String {
        format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        )
    }

    fn fields() -> Vec<(String, String)> {
        vec![("_csrf".into(), "tok".into()), ("title".into(), "Truyện thử".into())]
    }

    /// A server on 127.0.0.1 (a proxy, or TTC itself) that answers one request with `reply` and
    /// hands back the request it got; "" when nothing connected within 10 s.
    fn one_shot_server(reply: String) -> (u16, std::thread::JoinHandle<String>) {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        listener.set_nonblocking(true).unwrap();
        let handle = std::thread::spawn(move || {
            let deadline = Instant::now() + Duration::from_secs(10);
            let mut conn = loop {
                match listener.accept() {
                    Ok((conn, _)) => break conn,
                    Err(_) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(20)),
                    Err(_) => return String::new(),
                }
            };
            conn.set_nonblocking(false).unwrap();
            conn.set_read_timeout(Some(Duration::from_millis(300))).unwrap();
            let mut got = Vec::new();
            let mut buf = [0u8; 8192];
            while let Ok(n) = conn.read(&mut buf) {
                if n == 0 {
                    break;
                }
                got.extend_from_slice(&buf[..n]);
            }
            conn.write_all(reply.as_bytes()).unwrap();
            String::from_utf8_lossy(&got).into_owned()
        });
        (port, handle)
    }

    /// Value of the first header `name` of a raw request, any case.
    fn header<'a>(request: &'a str, name: &str) -> Option<&'a str> {
        request.lines().find_map(|line| {
            let (key, value) = line.split_once(':')?;
            key.eq_ignore_ascii_case(name).then(|| value.trim())
        })
    }

    #[test]
    fn the_create_form_goes_through_the_proxy_with_its_login() {
        let (port, proxy_side) = one_shot_server(ok_json(CREATED));
        let proxy = parse_proxy(&format!("http://user:p%40ss@127.0.0.1:{port}")).unwrap();
        let client = client_through(&proxy).unwrap();
        let created = tauri::async_runtime::block_on(create_story_with(
            &client,
            "http://ttc.invalid",
            "sess",
            "UA",
            fields(),
            Some(&proxy),
        ))
        .unwrap();
        let request = proxy_side.join().unwrap();
        assert!(request.starts_with("POST http://ttc.invalid/dang-truyen "), "{request}");
        // base64("user:p@ss"): the percent-encoded password is sent decoded.
        assert_eq!(header(&request, "proxy-authorization"), Some("Basic dXNlcjpwQHNz"));
        assert_eq!(header(&request, "cookie"), Some("session=sess"));
        assert_eq!(created.redirect_url.as_deref(), Some("/upload-anh-bia/5"));
    }

    #[test]
    fn a_proxy_that_refuses_the_login_says_so() {
        let (port, proxy_side) = one_shot_server(
            "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"proxy\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                .to_string(),
        );
        let proxy = parse_proxy(&format!("http://user:pass@127.0.0.1:{port}")).unwrap();
        let client = client_through(&proxy).unwrap();
        let error = tauri::async_runtime::block_on(create_story_with(
            &client,
            "http://ttc.invalid",
            "sess",
            "UA",
            fields(),
            Some(&proxy),
        ))
        .unwrap_err();
        proxy_side.join().unwrap();
        assert_eq!(error, REFUSED_LOGIN);
    }

    #[test]
    fn a_proxy_that_refuses_the_login_of_a_tunnel_says_so() {
        // TTC is https: the client asks the proxy for a CONNECT tunnel, and a 407 there comes
        // back as an error ("tunnel error: proxy authorization required"), not as a response.
        let (port, proxy_side) = one_shot_server(
            "HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm=\"proxy\"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                .to_string(),
        );
        let proxy = parse_proxy(&format!("http://user:pass@127.0.0.1:{port}")).unwrap();
        let client = client_through(&proxy).unwrap();
        let error = tauri::async_runtime::block_on(create_story_with(
            &client,
            "https://ttc.invalid",
            "sess",
            "UA",
            fields(),
            Some(&proxy),
        ))
        .unwrap_err();
        let request = proxy_side.join().unwrap();
        assert!(request.starts_with("CONNECT ttc.invalid:443 "), "{request}");
        assert_eq!(error, REFUSED_LOGIN);
    }

    #[test]
    fn a_stalled_proxy_ends_in_an_error_instead_of_waiting_forever() {
        use std::time::Duration;
        // Takes the connection and never answers.
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let holder = std::thread::spawn(move || {
            let conn = listener.accept().ok();
            std::thread::sleep(Duration::from_secs(4));
            drop(conn);
        });
        let proxy = parse_proxy(&format!("http://user:pass@127.0.0.1:{port}")).unwrap();
        let client = client_through_with(&proxy, Duration::from_secs(1), Duration::from_secs(1)).unwrap();
        let outcome = tauri::async_runtime::block_on(async {
            // Made inside the runtime: a tokio timer needs one.
            tokio::time::timeout(
                Duration::from_secs(3),
                create_story_with(&client, "http://ttc.invalid", "sess", "UA", fields(), Some(&proxy)),
            )
            .await
        });
        holder.join().unwrap();
        let error = outcome.expect("the request still waits after 3 s").unwrap_err();
        assert!(error.starts_with("Không gửi được form tạo truyện qua proxy 127.0.0.1: "), "{error}");
    }

    #[test]
    fn an_unexpected_answer_through_the_proxy_points_at_the_proxy() {
        // A challenge page, or a login page because TTC ties the session to its IP.
        let html = "<!DOCTYPE html><html>login</html>";
        let (port, proxy_side) = one_shot_server(format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            html.len(),
            html
        ));
        let proxy = parse_proxy(&format!("http://user:pass@127.0.0.1:{port}")).unwrap();
        let client = client_through(&proxy).unwrap();
        let error = tauri::async_runtime::block_on(create_story_with(
            &client,
            "http://ttc.invalid",
            "sess",
            "UA",
            fields(),
            Some(&proxy),
        ))
        .unwrap_err();
        proxy_side.join().unwrap();
        assert!(error.contains("qua proxy 127.0.0.1 (HTTP 200)"), "{error}");
        assert!(error.contains("tắt proxy"), "{error}");
    }

    #[test]
    fn an_unreachable_proxy_names_its_host_and_hides_the_login() {
        let port = std::net::TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
        let proxy = parse_proxy(&format!("http://user:pass@127.0.0.1:{port}")).unwrap();
        let client = client_through(&proxy).unwrap();
        let error = tauri::async_runtime::block_on(create_story_with(
            &client,
            "http://ttc.invalid",
            "sess",
            "UA",
            fields(),
            Some(&proxy),
        ))
        .unwrap_err();
        assert!(error.starts_with("Không gửi được form tạo truyện qua proxy 127.0.0.1: "), "{error}");
        assert!(error.ends_with(". Kiểm tra proxy hoặc tắt nó ở Cài đặt → TTC Uploader."), "{error}");
        assert!(!error.contains("user") && !error.contains("pass"), "{error}");
    }

    #[test]
    fn without_a_proxy_nothing_changes() {
        let (port, ttc_side) = one_shot_server(ok_json(CREATED));
        let client = http_client_builder().build().unwrap();
        let created = tauri::async_runtime::block_on(create_story_with(
            &client,
            &format!("http://127.0.0.1:{port}"),
            "sess",
            "UA",
            fields(),
            None,
        ))
        .unwrap();
        let request = ttc_side.join().unwrap();
        assert!(request.starts_with("POST /dang-truyen "), "{request}");
        assert_eq!(header(&request, "proxy-authorization"), None);
        assert_eq!(header(&request, "cookie"), Some("session=sess"));
        assert_eq!(created.redirect_url.as_deref(), Some("/upload-anh-bia/5"));
    }
}

#[cfg(test)]
mod delete_story_tests {
    use super::*;

    const LANDING: &str = r#"<script>
window.PAGE_DATA = Object.assign(window.PAGE_DATA || {}, {
    socketUsername: "thiendiepdt",
    successMsg: SUCCESS,
    errorMsg: ERROR,
    dbDown: false
});
</script>"#;

    fn landing(success: &str, error: &str) -> String {
        LANDING.replace("SUCCESS", success).replace("ERROR", error)
    }

    #[test]
    fn extracts_csrf_token_from_the_story_form() {
        let html = r#"<form id="storyForm"><input type="hidden" name="_csrf" value="1a3e4b82481b"></form>"#;
        assert_eq!(extract_csrf_token(html).as_deref(), Some("1a3e4b82481b"));
        assert_eq!(extract_csrf_token("<html>login</html>"), None);
    }

    #[test]
    fn error_flash_is_a_refusal_with_the_message_of_ttc() {
        // Captured from the live site for a story id that does not exist.
        let html = landing("null", r#""❌ Không tìm thấy truyện trên hệ thống!""#);
        assert_eq!(
            interpret_delete_result(200, &html),
            Err("❌ Không tìm thấy truyện trên hệ thống!".to_string())
        );
    }

    #[test]
    fn success_flash_confirms_the_delete() {
        let html = landing(r#""Đã xóa truyện \"A\" thành công""#, "null");
        assert_eq!(
            interpret_delete_result(200, &html),
            Ok(Some("Đã xóa truyện \"A\" thành công".to_string()))
        );
    }

    #[test]
    fn no_flash_on_a_served_page_is_unknown_not_success() {
        assert_eq!(interpret_delete_result(200, &landing("null", "null")), Ok(None));
    }

    #[test]
    fn error_status_without_a_message_is_a_refusal() {
        let err = interpret_delete_result(403, "Forbidden").unwrap_err();
        assert!(err.contains("HTTP 403"));
    }
}
