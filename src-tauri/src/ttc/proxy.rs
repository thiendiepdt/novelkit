//! The proxy of "Đăng truyện mới": only the create-story form (`ttc_create_story`) goes through it.
//!
//! The address carries the proxy's login, so it never leaves this module whole: errors name the
//! host only, and every text that may quote it is scrubbed.

use std::time::Duration;

use super::client::http_client_builder;

/// Said of an address that cannot be used; never quotes it.
pub const PROXY_BAD: &str = "Địa chỉ proxy không dùng được: cần dạng http://tên:mật-khẩu@máy:cổng.";

/// A usable proxy address.
pub struct ParsedProxy {
    pub url: reqwest::Url,
    /// What may be shown of it.
    pub host: String,
}

/// `http://` or `https://`, a host, optional port and login; surrounding spaces are ignored.
/// Nothing after the port: a password typed raw with `/`, `?` or `#` would otherwise turn the
/// user name into the host (and show it).
pub fn parse_proxy(input: &str) -> Result<ParsedProxy, String> {
    let bad = || PROXY_BAD.to_string();
    let url = reqwest::Url::parse(input.trim()).map_err(|_| bad())?;
    if !matches!(url.scheme(), "http" | "https")
        || url.path() != "/"
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err(bad());
    }
    let host = url
        .host_str()
        .filter(|host| !host.is_empty())
        .ok_or_else(bad)?
        .to_string();
    Ok(ParsedProxy { url, host })
}

/// A percent-encoded part of the address, decoded (as typed when it holds `@` or `:`).
fn decoded(part: &str) -> String {
    urlencoding::decode(part)
        .map(|text| text.into_owned())
        .unwrap_or_else(|_| part.to_string())
}

/// `text` without the address and its login, encoded or decoded.
pub fn scrub(text: &str, proxy: &ParsedProxy) -> String {
    let user = proxy.url.username();
    let password = proxy.url.password().unwrap_or("");
    let mut secrets: Vec<String> = vec![proxy.url.as_str().to_string()];
    for part in [user, password] {
        if !part.is_empty() {
            secrets.push(part.to_string());
            secrets.push(decoded(part));
        }
    }
    // Longest first: a short secret inside a longer one must not leave the rest behind.
    secrets.sort_by_key(|secret| std::cmp::Reverse(secret.len()));
    secrets.into_iter().fold(text.to_string(), |text, secret| {
        text.replace(&secret, "***")
    })
}

/// Time to reach the proxy, and for the whole create request through it: a proxy that takes
/// the connection and stalls must not leave the create form waiting for ever.
const PROXY_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const PROXY_TIMEOUT: Duration = Duration::from_secs(90);

/// A client that sends everything through `proxy`, with its login as basic auth (decoded).
pub fn client_through(proxy: &ParsedProxy) -> Result<reqwest::Client, String> {
    client_through_with(proxy, PROXY_CONNECT_TIMEOUT, PROXY_TIMEOUT)
}

/// `client_through` with its own time limits.
pub fn client_through_with(
    proxy: &ParsedProxy,
    connect: Duration,
    total: Duration,
) -> Result<reqwest::Client, String> {
    let mut bare = proxy.url.clone();
    // Cannot fail on an http(s) URL with a host.
    let _ = bare.set_username("");
    let _ = bare.set_password(None);
    let mut target = reqwest::Proxy::all(bare.as_str()).map_err(|_| PROXY_BAD.to_string())?;
    let user = decoded(proxy.url.username());
    let password = proxy.url.password().map(decoded);
    if !user.is_empty() || password.is_some() {
        target = target.basic_auth(&user, password.as_deref().unwrap_or(""));
    }
    http_client_builder()
        .proxy(target)
        .connect_timeout(connect)
        .timeout(total)
        .build()
        .map_err(|e| {
            scrub(
                &format!("Không tạo được kết nối qua proxy {}: {}", proxy.host, e),
                proxy,
            )
        })
}

/// Said when the proxy refuses its login (HTTP 407).
pub fn refused_login(proxy: &ParsedProxy) -> String {
    format!(
        "Proxy {} từ chối đăng nhập (sai tên hoặc mật khẩu proxy). Kiểm tra proxy hoặc tắt nó ở Cài đặt → TTC Uploader.",
        proxy.host
    )
}

/// Why the create-story form could not be sent through `proxy`, with every cause in the chain.
pub fn describe_send_error(error: &reqwest::Error, proxy: &ParsedProxy) -> String {
    let mut chain = error.to_string();
    let mut source = std::error::Error::source(error);
    while let Some(cause) = source {
        chain.push_str(": ");
        chain.push_str(&cause.to_string());
        source = cause.source();
    }
    let lower = chain.to_ascii_lowercase();
    // An https target (TTC) meets the 407 in the CONNECT, as an error rather than a response:
    // "tunnel error: proxy authorization required".
    if lower.contains("407")
        || lower.contains("proxy authentication")
        || lower.contains("proxy authorization")
    {
        return refused_login(proxy);
    }
    format!(
        "Không gửi được form tạo truyện qua proxy {}: {}. Kiểm tra proxy hoặc tắt nó ở Cài đặt → TTC Uploader.",
        proxy.host,
        scrub(&chain, proxy)
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_an_address_with_login_and_port() {
        let proxy = parse_proxy("http://user:pass@127.0.0.1:8080").unwrap();
        assert_eq!(proxy.host, "127.0.0.1");
        assert_eq!(proxy.url.port(), Some(8080));
    }

    #[test]
    fn takes_a_trailing_slash() {
        assert_eq!(
            parse_proxy("http://u:p@proxy.example:823/").unwrap().host,
            "proxy.example"
        );
    }

    #[test]
    fn trims_a_pasted_address() {
        let proxy = parse_proxy("  https://proxy.example:823\n").unwrap();
        assert_eq!(proxy.host, "proxy.example");
    }

    #[test]
    fn refuses_what_is_not_an_http_proxy() {
        for input in [
            "",
            "127.0.0.1:8080",
            "socks5://u:p@h:1",
            "ftp://h",
            "http://",
            // A password typed raw with "/" after digits: the user would become the host.
            "http://user:12345/abc@proxy.example:823",
            "http://proxy.example:823/path",
            "http://proxy.example:823?x=1",
            "http://proxy.example:823#f",
        ] {
            let error = parse_proxy(input)
                .err()
                .unwrap_or_else(|| panic!("{input:?} was accepted"));
            assert_eq!(error, PROXY_BAD, "for {input:?}");
        }
    }

    #[test]
    fn scrubs_the_address_and_its_login() {
        let address = "http://user:p%40ss@127.0.0.1:9";
        let proxy = parse_proxy(address).unwrap();
        let text = format!("failed at {address}: user=user password=p%40ss decoded=p@ss");
        let scrubbed = scrub(&text, &proxy);
        for secret in [address, "user", "p%40ss", "p@ss"] {
            assert!(
                !scrubbed.contains(secret),
                "{secret:?} is still in {scrubbed:?}"
            );
        }
    }
}
