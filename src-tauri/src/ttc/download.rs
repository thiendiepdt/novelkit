//! "Tải toàn bộ chương": every chapter of a story, saved as .txt.
//!
//! TTC serves about 120 chapter pages a minute to a reader, then refuses every one for the rest of
//! that minute (HTTP 429, "Bạn đang đọc quá nhanh"). The download stays below that, and any chapter
//! that fails all the same is tried again, slower, and once more at the end. What is still missing
//! then is named with its reason: a download never passes for complete when it is not.

use std::collections::BTreeMap;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Listener};

use super::chapters::{fetch_chapter, parse_wait_seconds, ttc_fetch_chapters};
use super::types::*;
use super::utils::sanitize_filename;

/// Chapters asked for at the same time: helps when TTC answers slowly, never against its limit.
const TOGETHER: usize = 3;
/// One chapter in this time, on average: 100 a minute. Measured: refused after 120 within a minute
/// (2026-12-12). The rest is left to what else runs on the account, in the app and in a browser.
const CHAPTER_EVERY: Duration = Duration::from_millis(600);
/// Waits between the tries of one chapter. TTC's own "chờ Ns" goes before them.
const BACKOFF: [Duration; 5] = [
    Duration::from_secs(2),
    Duration::from_secs(5),
    Duration::from_secs(10),
    Duration::from_secs(20),
    Duration::from_secs(30),
];
/// When TTC says "too fast" without saying for how long, at least this.
const THROTTLED_WAIT: Duration = Duration::from_secs(15);
/// Longest wait taken from TTC's text.
const MAX_WAIT: Duration = Duration::from_secs(300);
/// Time for one chapter once TTC has pushed back: doubled each time, within these.
const SLOW_MIN: Duration = Duration::from_millis(1000);
const SLOW_MAX: Duration = Duration::from_millis(5000);
/// Rest before the chapters that failed are tried a last time.
const LAST_ROUND_REST: Duration = Duration::from_secs(15);
/// Chapters in a row given up on after all their tries: TTC is down, not one chapter broken.
const MAX_GIVEN_UP_IN_A_ROW: usize = 3;
/// Chapters per page of the list, as the rest of the app asks for them.
const LIST_PAGE: i64 = 1000;

// ─── One chapter ───────────────────────────────────────────

/// Why a chapter could not be read.
#[derive(Debug, Clone, PartialEq)]
pub enum ChapterError {
    /// TTC asks to slow down, for this many seconds when it says so.
    Throttled(Option<u64>, String),
    /// May work the next time: network, 5xx, a page that is not the chapter.
    Transient(String),
    /// Will not change.
    Final(String),
    /// The session is over: no other chapter can be read either.
    LoggedOut,
}

impl ChapterError {
    pub fn message(&self) -> String {
        match self {
            Self::Throttled(_, reason) | Self::Transient(reason) | Self::Final(reason) => {
                reason.clone()
            }
            Self::LoggedOut => "Phiên đăng nhập TTC đã hết hạn".to_string(),
        }
    }
}

/// What the reply for the edit page of a chapter means.
///
/// @param path - where the request ended up
/// @param retry_after - the header of that name
pub fn read_chapter_reply(
    status: reqwest::StatusCode,
    path: &str,
    retry_after: Option<&str>,
    body: &str,
) -> Result<DownloadedChapter, ChapterError> {
    if path.starts_with("/login") || status == reqwest::StatusCode::UNAUTHORIZED {
        return Err(ChapterError::LoggedOut);
    }
    if status.is_success() {
        if let Some(chapter) = parse_chapter_page(body) {
            return Ok(chapter);
        }
        // Not the edit page. Its text is only looked at now: a chapter may well say "chờ 5s".
        return Err(match wait_asked_for(retry_after, body) {
            Some(secs) => ChapterError::Throttled(Some(secs), "TTC bắt chờ".to_string()),
            None if body.contains("quá nhanh") => {
                ChapterError::Throttled(None, "TTC bắt chờ".to_string())
            }
            None => ChapterError::Transient("TTC trả trang không có nội dung chương".to_string()),
        });
    }
    let reason = format!("HTTP {}", status.as_u16());
    Err(match status.as_u16() {
        429 => ChapterError::Throttled(wait_asked_for(retry_after, body), reason),
        // 403 also comes from the filter in front of TTC, and goes away.
        403 | 408 | 500..=599 => ChapterError::Transient(reason),
        _ => ChapterError::Final(reason),
    })
}

/// Seconds that TTC asks to wait, from the header or else from the text of its page.
fn wait_asked_for(retry_after: Option<&str>, body: &str) -> Option<u64> {
    if let Some(secs) = retry_after.and_then(|value| value.trim().parse().ok()) {
        return Some(secs);
    }
    // The number may stand in a tag of its own.
    let tags = regex::Regex::new(r"<[^>]*>").unwrap();
    parse_wait_seconds(&tags.replace_all(body, ""))
}

/// Title and text of the edit page; None when it is another page.
fn parse_chapter_page(html: &str) -> Option<DownloadedChapter> {
    let document = scraper::Html::parse_document(html);
    let title_selector = scraper::Selector::parse("input[name='title']").unwrap();
    let title = document
        .select(&title_selector)
        .next()?
        .value()
        .attr("value")?
        .to_string();
    let content_selector = scraper::Selector::parse("textarea[name='content']").unwrap();
    let content = document
        .select(&content_selector)
        .next()?
        .text()
        .collect::<String>()
        // Normalize HTML line breaks
        .replace("<br>", "\n")
        .replace("<br/>", "\n")
        .replace("<br />", "\n")
        .replace("</p><p>", "\n\n")
        .replace("<p>", "")
        .replace("</p>", "\n");
    Some(DownloadedChapter { title, content })
}

// ─── All of them ───────────────────────────────────────────

/// A chapter that is not in the saved files.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MissingChapter {
    pub chapter_number: i64,
    pub title: String,
    pub reason: String,
}

/// What a download ended with.
#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DownloadReport {
    pub total: usize,
    pub success: usize,
    pub missing: Vec<MissingChapter>,
    /// How often TTC pushed back, by reason ("HTTP 429": 12), also where a later try worked.
    pub setbacks: BTreeMap<String, u32>,
    /// Why it ended before the last chapter was tried.
    pub stopped: Option<String>,
    /// Numbers that TTC's own list skips: not lost here, TTC does not have them.
    pub absent: Vec<i64>,
}

struct Outcome {
    texts: Vec<Option<DownloadedChapter>>,
    missing: Vec<MissingChapter>,
    setbacks: BTreeMap<String, u32>,
    stopped: Option<String>,
}

#[derive(Debug, PartialEq)]
struct Cancelled;

enum GivenUp {
    Cancelled,
    LoggedOut,
    Failed(Failure),
}

struct Failure {
    reason: String,
    /// It may work later: not for a chapter that does not exist, or a file that cannot be written.
    passing: bool,
}

/// What the download is doing, for the progress line.
enum Step<'a> {
    /// Chapters done with, the one at work.
    Chapter(usize, &'a str),
    Waiting(Duration, &'a str),
}

/// Read every chapter, patiently.
///
/// @param now - time since some start
/// @param pause - waits; resolves to false when the user cancelled meanwhile
/// @param save - called once for each chapter that was read, not in order; an Err keeps it missing
async fn download_chapters<F, Fut, P, PFut>(
    chapters: &[TtcChapter],
    now: impl Fn() -> Duration,
    fetch: F,
    pause: P,
    tell: impl Fn(Step<'_>),
    save: impl Fn(usize, &DownloadedChapter) -> Result<(), String>,
) -> Result<Outcome, Cancelled>
where
    F: Fn(i64) -> Fut,
    Fut: Future<Output = Result<DownloadedChapter, ChapterError>>,
    P: Fn(Duration) -> PFut,
    PFut: Future<Output = bool>,
{
    let setbacks: Mutex<BTreeMap<String, u32>> = Mutex::new(BTreeMap::new());
    let pushed_back = AtomicBool::new(false);

    // One chapter with all its tries.
    let read = |i: usize| {
        let (fetch, pause, tell) = (&fetch, &pause, &tell);
        let (setbacks, pushed_back) = (&setbacks, &pushed_back);
        let chapter = &chapters[i];
        async move {
            let mut tries = 0;
            loop {
                let error = match fetch(chapter.chapter_number).await {
                    Ok(text) if text.content.trim().is_empty() && chapter.word_count > 0 => {
                        ChapterError::Transient("TTC trả chương trống".to_string())
                    }
                    Ok(text) => return Ok(text),
                    Err(ChapterError::LoggedOut) => return Err(GivenUp::LoggedOut),
                    Err(ChapterError::Final(reason)) => {
                        return Err(GivenUp::Failed(Failure {
                            reason,
                            passing: false,
                        }))
                    }
                    Err(e) => e,
                };
                let reason = error.message();
                *setbacks.lock().unwrap().entry(reason.clone()).or_insert(0) += 1;
                pushed_back.store(true, Ordering::SeqCst);
                let Some(backoff) = BACKOFF.get(tries).copied() else {
                    return Err(GivenUp::Failed(Failure {
                        reason,
                        passing: true,
                    }));
                };
                tries += 1;
                let wait = match error {
                    // One second more: TTC rounds its own count down.
                    ChapterError::Throttled(Some(secs), _) => {
                        backoff.max(Duration::from_secs(secs + 1)).min(MAX_WAIT)
                    }
                    ChapterError::Throttled(None, _) => backoff.max(THROTTLED_WAIT),
                    _ => backoff,
                };
                tell(Step::Waiting(wait, &reason));
                if !pause(wait).await {
                    return Err(GivenUp::Cancelled);
                }
            }
        }
    };

    let mut texts: Vec<Option<DownloadedChapter>> = vec![None; chapters.len()];
    let mut failures: BTreeMap<usize, Failure> = BTreeMap::new();
    let mut stopped: Option<String> = None;
    let (mut every, mut together) = (CHAPTER_EVERY, TOGETHER);
    let mut given_up_in_a_row = 0;

    let mut next = 0;
    'all: while next < chapters.len() {
        let end = (next + together).min(chapters.len());
        let began = now();
        tell(Step::Chapter(next, &chapters[next].title));
        let results = futures::future::join_all((next..end).map(&read)).await;
        for (i, result) in (next..end).zip(results) {
            match result {
                Ok(text) => {
                    given_up_in_a_row = 0;
                    match save(i, &text) {
                        Ok(()) => texts[i] = Some(text),
                        Err(reason) => {
                            failures.insert(
                                i,
                                Failure {
                                    reason,
                                    passing: false,
                                },
                            );
                        }
                    }
                }
                Err(GivenUp::Cancelled) => return Err(Cancelled),
                Err(GivenUp::LoggedOut) => {
                    stopped = Some(ChapterError::LoggedOut.message());
                    break 'all;
                }
                Err(GivenUp::Failed(failure)) => {
                    log::warn!(
                        "Download chapter {} error: {}",
                        chapters[i].chapter_number,
                        failure.reason
                    );
                    if failure.passing {
                        given_up_in_a_row += 1;
                    }
                    if given_up_in_a_row >= MAX_GIVEN_UP_IN_A_ROW {
                        stopped = Some(format!(
                            "TTC liên tục không trả chương ({})",
                            failure.reason
                        ));
                    }
                    failures.insert(i, failure);
                    if stopped.is_some() {
                        break 'all;
                    }
                }
            }
        }
        // The requests themselves took a part of the time that these chapters are due.
        let due = every * (end - next) as u32;
        let mut rest = due.saturating_sub(now().saturating_sub(began));
        next = end;
        // TTC pushed back: one chapter at a time from now on, and slower.
        if pushed_back.swap(false, Ordering::SeqCst) {
            together = 1;
            every = (every * 2).clamp(SLOW_MIN, SLOW_MAX);
            rest = every;
        }
        if next < chapters.len() && !pause(rest).await {
            return Err(Cancelled);
        }
    }

    // A last round for what failed on the way: whatever troubled TTC then may be over.
    let again: Vec<usize> = failures
        .iter()
        .filter(|(_, failure)| failure.passing)
        .map(|(&i, _)| i)
        .collect();
    if stopped.is_none() && !again.is_empty() {
        tell(Step::Waiting(
            LAST_ROUND_REST,
            "nghỉ trước khi tải lại chương thiếu",
        ));
        if !pause(LAST_ROUND_REST).await {
            return Err(Cancelled);
        }
        for i in again {
            tell(Step::Chapter(chapters.len(), &chapters[i].title));
            match read(i).await {
                Ok(text) => match save(i, &text) {
                    Ok(()) => texts[i] = Some(text),
                    Err(reason) => {
                        failures.insert(
                            i,
                            Failure {
                                reason,
                                passing: false,
                            },
                        );
                    }
                },
                Err(GivenUp::Cancelled) => return Err(Cancelled),
                Err(GivenUp::LoggedOut) => {
                    stopped = Some(ChapterError::LoggedOut.message());
                    break;
                }
                Err(GivenUp::Failed(failure)) => {
                    failures.insert(i, failure);
                }
            }
            if !pause(every).await {
                return Err(Cancelled);
            }
        }
    }

    let missing = chapters
        .iter()
        .enumerate()
        .filter(|(i, _)| texts[*i].is_none())
        .map(|(i, chapter)| MissingChapter {
            chapter_number: chapter.chapter_number,
            title: chapter.title.clone(),
            reason: failures
                .remove(&i)
                .map_or_else(|| "chưa tải tới".to_string(), |failure| failure.reason),
        })
        .collect();
    Ok(Outcome {
        texts,
        missing,
        setbacks: setbacks.into_inner().unwrap(),
        stopped,
    })
}

// ─── Files ─────────────────────────────────────────────────

/// Numbers of a story that the list skips ("1, 2, 4" skips 3): TTC does not have them.
fn gaps_in(chapters: &[TtcChapter]) -> Vec<i64> {
    chapters
        .windows(2)
        .flat_map(|pair| pair[0].chapter_number + 1..pair[1].chapter_number)
        .collect()
}

/// File of one chapter, in mode "split".
fn chapter_file(dir: &Path, chapter: &TtcChapter) -> PathBuf {
    dir.join(format!(
        "Chương {:04} - {}.txt",
        chapter.chapter_number,
        sanitize_filename(&chapter.title)
    ))
}

fn chapter_text(chapter: &DownloadedChapter) -> String {
    format!("{}\n\n{}\n\n", chapter.title, chapter.content)
}

/// The files of the other two modes, with the chapters that each holds.
fn merged_files(
    options: &DownloadAllOptions,
    total: usize,
) -> Vec<(PathBuf, std::ops::Range<usize>)> {
    if options.mode == "single" {
        return vec![(PathBuf::from(&options.save_dir), 0..total)];
    }
    let size = options.chunk_size.unwrap_or(100).max(1) as usize;
    (0..total)
        .step_by(size)
        .map(|start| {
            let end = (start + size).min(total);
            let name = format!(
                "{} ({} - {}).txt",
                sanitize_filename(&options.book_title),
                start + 1,
                end
            );
            (Path::new(&options.save_dir).join(name), start..end)
        })
        .collect()
}

// ─── Command ───────────────────────────────────────────────

/// Every chapter of the list, sorted, each once. A chapter posted or removed while the pages are
/// read shifts them, and one may fall between two: the list is read again when it came out short.
async fn fetch_list(
    app: &AppHandle,
    options: &DownloadAllOptions,
    cancelled: &AtomicBool,
) -> Result<Vec<TtcChapter>, String> {
    let mut all = BTreeMap::new();
    for _ in 0..2 {
        let expected = read_list(app, options, cancelled, &mut all).await?;
        if all.len() as i64 >= expected {
            break;
        }
        log::warn!(
            "Book {}: {} of {} chapters listed",
            options.book_id,
            all.len(),
            expected
        );
    }
    Ok(all.into_values().collect())
}

/// Adds the chapters of every page to `all`; returns how many TTC says there are.
async fn read_list(
    app: &AppHandle,
    options: &DownloadAllOptions,
    cancelled: &AtomicBool,
    all: &mut BTreeMap<i64, TtcChapter>,
) -> Result<i64, String> {
    let (mut page, mut total_pages, mut expected) = (1, 1, 0);
    while page <= total_pages {
        let mut tries = 0;
        let reply = loop {
            if cancelled.load(Ordering::SeqCst) {
                return Err(CANCELLED.into());
            }
            let account = options.account.clone();
            match ttc_fetch_chapters(
                app.clone(),
                options.book_id,
                Some(page),
                Some(LIST_PAGE),
                account,
            )
            .await
            {
                Ok(reply) => break reply,
                Err(e) => {
                    let Some(wait) = BACKOFF.get(tries).copied().filter(|_| tries < 3) else {
                        return Err(format!(
                            "Lỗi khi lấy danh sách chương trang {}: {}",
                            page, e
                        ));
                    };
                    tries += 1;
                    log::warn!("Chapter list page {} error: {}", page, e);
                    tokio::time::sleep(wait).await;
                }
            }
        };
        total_pages = reply.total_pages;
        expected = reply.total_chapters;
        all.extend(reply.chapters.into_iter().map(|c| (c.chapter_number, c)));
        page += 1;
    }
    Ok(expected)
}

const CANCELLED: &str = "Bị hủy bởi người dùng";

#[tauri::command]
pub async fn ttc_download_all_chapters(
    app: AppHandle,
    options: DownloadAllOptions,
    job_id: String,
) -> Result<DownloadReport, String> {
    let cancelled = Arc::new(AtomicBool::new(false));
    let flag = cancelled.clone();
    let event_id = app.listen(format!("ttc://cancel-download-{}", job_id), move |_| {
        flag.store(true, Ordering::SeqCst);
    });
    let result = download_all(&app, &options, &cancelled).await;
    app.unlisten(event_id);
    result
}

async fn download_all(
    app: &AppHandle,
    options: &DownloadAllOptions,
    cancelled: &AtomicBool,
) -> Result<DownloadReport, String> {
    let split = match options.mode.as_str() {
        "split" => true,
        "single" | "chunked" => false,
        other => return Err(format!("Chế độ tải không hợp lệ: {}", other)),
    };
    let emit = |event: DownloadAllProgressEvent| {
        let _ = app.emit("ttc://download-all-progress", event);
    };
    let progress =
        |current: usize, total: usize, title: &str, status: &str, message: Option<String>| {
            DownloadAllProgressEvent {
                current,
                total,
                current_title: title.to_string(),
                success: 0,
                failed: 0,
                status: status.to_string(),
                message,
            }
        };
    emit(progress(
        0,
        0,
        "Đang lấy danh sách chương...",
        "fetching_list",
        None,
    ));

    let chapters = fetch_list(app, options, cancelled).await?;
    let total = chapters.len();
    if total == 0 {
        return Err("Không tìm thấy chương nào để tải.".to_string());
    }

    let done = Mutex::new((0usize, String::new()));
    let began = tokio::time::Instant::now();
    let outcome = download_chapters(
        &chapters,
        || began.elapsed(),
        |number| fetch_chapter(app, options.book_id, number, options.account.as_deref()),
        |time| async move {
            // In short sleeps, so that a cancel is not kept waiting.
            let until = tokio::time::Instant::now() + time;
            while tokio::time::Instant::now() < until {
                if cancelled.load(Ordering::SeqCst) {
                    return false;
                }
                let left = until - tokio::time::Instant::now();
                tokio::time::sleep(left.min(Duration::from_millis(250))).await;
            }
            !cancelled.load(Ordering::SeqCst)
        },
        |step| match step {
            Step::Chapter(current, title) => {
                *done.lock().unwrap() = (current, title.to_string());
                emit(progress(current, total, title, "downloading", None));
            }
            Step::Waiting(wait, reason) => {
                let (current, title) = done.lock().unwrap().clone();
                let message = format!("Chờ {} giây rồi tải tiếp ({})", wait.as_secs(), reason);
                emit(progress(
                    current,
                    total,
                    &title,
                    "downloading",
                    Some(message),
                ));
            }
        },
        |i, chapter| {
            if !split {
                return Ok(());
            }
            std::fs::write(
                chapter_file(Path::new(&options.save_dir), &chapters[i]),
                chapter_text(chapter),
            )
            .map_err(|e| format!("Không ghi được file: {}", e))
        },
    )
    .await
    .map_err(|Cancelled| CANCELLED.to_string())?;

    let success = total - outcome.missing.len();
    if success == 0 {
        let reason = outcome.missing.into_iter().next().map(|m| m.reason);
        return Err(outcome.stopped.or(reason).unwrap_or_default());
    }
    // Written at the end, so that a chapter that needed the last round is still in its place.
    if !split {
        for (path, range) in merged_files(options, total) {
            let text: String = outcome.texts[range]
                .iter()
                .flatten()
                .map(chapter_text)
                .collect();
            if text.is_empty() {
                continue;
            }
            std::fs::write(&path, text)
                .map_err(|e| format!("Không ghi được file {}: {}", path.display(), e))?;
        }
    }

    Ok(DownloadReport {
        total,
        success,
        missing: outcome.missing,
        setbacks: outcome.setbacks,
        stopped: outcome.stopped,
        absent: gaps_in(&chapters),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::StatusCode;
    use std::collections::HashMap;

    fn chapter(number: i64) -> TtcChapter {
        serde_json::from_value(serde_json::json!({
            "chapterNumber": number, "title": format!("Chương {}", number), "wordCount": 100
        }))
        .unwrap()
    }

    fn text(number: i64) -> DownloadedChapter {
        DownloadedChapter {
            title: format!("Chương {}", number),
            content: format!("nội dung {}", number),
        }
    }

    /// A fake TTC: what each chapter answers before it gives its text, the waits and the calls.
    #[derive(Default)]
    struct World {
        troubles: Mutex<HashMap<i64, Vec<ChapterError>>>,
        /// Never gives a text: always this.
        broken: HashMap<i64, ChapterError>,
        calls: Mutex<Vec<i64>>,
        waits: Mutex<Vec<u64>>,
        /// What time it is; a pause and every call move it on.
        clock: Mutex<Duration>,
        /// How long TTC takes for a page, ms.
        latency: u64,
        /// TTC's limit: this many pages in each minute that starts with the first one.
        per_minute: Option<usize>,
        window: Mutex<(Duration, usize)>,
        refused: Mutex<usize>,
        unsaved: Vec<usize>,
        cancel_after_waits: Option<usize>,
    }

    impl World {
        fn with(troubles: &[(i64, &[ChapterError])]) -> Self {
            Self {
                troubles: Mutex::new(troubles.iter().map(|(n, e)| (*n, e.to_vec())).collect()),
                ..Self::default()
            }
        }

        fn run(&self, count: i64) -> Result<Outcome, Cancelled> {
            let chapters: Vec<TtcChapter> = (1..=count).map(chapter).collect();
            tauri::async_runtime::block_on(download_chapters(
                &chapters,
                || *self.clock.lock().unwrap(),
                |number| async move {
                    self.calls.lock().unwrap().push(number);
                    let now = {
                        let mut clock = self.clock.lock().unwrap();
                        *clock += Duration::from_millis(self.latency);
                        *clock
                    };
                    if let Some(limit) = self.per_minute {
                        let mut window = self.window.lock().unwrap();
                        if window.1 == 0 || now - window.0 >= Duration::from_secs(60) {
                            *window = (now, 0);
                        }
                        window.1 += 1;
                        if window.1 > limit {
                            *self.refused.lock().unwrap() += 1;
                            let left = (Duration::from_secs(60) - (now - window.0)).as_secs();
                            return Err(throttled(Some(left)));
                        }
                    }
                    if let Some(e) = self.broken.get(&number) {
                        return Err(e.clone());
                    }
                    let mut troubles = self.troubles.lock().unwrap();
                    match troubles.get_mut(&number) {
                        Some(list) if !list.is_empty() => Err(list.remove(0)),
                        _ => Ok(text(number)),
                    }
                },
                |time| async move {
                    let mut waits = self.waits.lock().unwrap();
                    waits.push(time.as_millis() as u64);
                    *self.clock.lock().unwrap() += time;
                    self.cancel_after_waits
                        .map_or(true, |max| waits.len() < max)
                },
                |_| {},
                |i, _| {
                    if self.unsaved.contains(&i) {
                        Err("đĩa đầy".into())
                    } else {
                        Ok(())
                    }
                },
            ))
        }
    }

    fn busy() -> ChapterError {
        ChapterError::Transient("HTTP 500".into())
    }
    fn throttled(secs: Option<u64>) -> ChapterError {
        ChapterError::Throttled(secs, "HTTP 429".into())
    }
    fn numbers(outcome: &Outcome) -> Vec<String> {
        outcome
            .texts
            .iter()
            .flatten()
            .map(|t| t.title.clone())
            .collect()
    }
    fn titles(range: std::ops::RangeInclusive<i64>) -> Vec<String> {
        range.map(|n| format!("Chương {}", n)).collect()
    }

    #[test]
    fn a_chapter_ttc_refuses_for_a_moment_is_not_lost() {
        let world = World::with(&[(3, &[busy(), busy()]), (5, &[throttled(Some(30))])]);
        let outcome = world.run(6).unwrap();
        assert_eq!(numbers(&outcome), titles(1..=6));
        assert!(outcome.missing.is_empty());
        assert_eq!(
            outcome.setbacks,
            BTreeMap::from([("HTTP 429".into(), 1), ("HTTP 500".into(), 2)])
        );
        // As long as TTC asked for, and one second more.
        assert!(world.waits.lock().unwrap().contains(&31_000));
    }

    #[test]
    fn it_never_meets_the_limit_of_ttc() {
        // As measured: 120 pages a minute, about 0.4 s for each.
        for latency in [0, 50, 400, 2000] {
            let world = World {
                latency,
                per_minute: Some(120),
                ..World::default()
            };
            let outcome = world.run(400).unwrap();
            assert_eq!(numbers(&outcome), titles(1..=400));
            assert_eq!(*world.refused.lock().unwrap(), 0, "latency {}", latency);
        }
    }

    #[test]
    fn it_gets_every_chapter_even_under_half_that_limit() {
        // Someone else reads on the same account, or TTC has become stricter.
        let world = World {
            latency: 100,
            per_minute: Some(50),
            ..World::default()
        };
        let outcome = world.run(300).unwrap();
        assert_eq!(numbers(&outcome), titles(1..=300));
        assert!(*world.refused.lock().unwrap() > 0);
    }

    #[test]
    fn it_slows_down_to_one_chapter_at_a_time_once_ttc_pushes_back() {
        let world = World::with(&[(2, &[throttled(None)])]);
        assert_eq!(numbers(&world.run(7).unwrap()), titles(1..=7));
        // Three at once, the wait, then one by one at twice the time.
        assert_eq!(
            *world.waits.lock().unwrap(),
            [15_000, 1200, 1200, 1200, 1200]
        );
    }

    #[test]
    fn the_time_of_the_requests_counts() {
        let world = World {
            latency: 200,
            ..World::default()
        };
        world.run(7).unwrap();
        // 3 × 600 ms due, 3 × 200 ms spent.
        assert_eq!(*world.waits.lock().unwrap(), [1200, 1200]);
        let slow = World {
            latency: 5000,
            ..World::default()
        };
        slow.run(7).unwrap();
        assert_eq!(*slow.waits.lock().unwrap(), [0, 0]);
    }

    #[test]
    fn a_chapter_that_used_up_its_tries_gets_a_last_round_and_its_place() {
        let world = World::with(&[(2, &[busy(), busy(), busy(), busy(), busy(), busy()])]);
        let outcome = world.run(4).unwrap();
        assert_eq!(numbers(&outcome), titles(1..=4));
        assert!(outcome.missing.is_empty());
        assert_eq!(world.calls.lock().unwrap().last(), Some(&2));
    }

    #[test]
    fn what_stays_missing_is_named_with_its_reason() {
        let mut world = World::default();
        world
            .broken
            .insert(2, ChapterError::Final("HTTP 404".into()));
        world.broken.insert(4, busy());
        let outcome = world.run(5).unwrap();
        assert_eq!(numbers(&outcome), ["Chương 1", "Chương 3", "Chương 5"]);
        let missing: Vec<_> = outcome
            .missing
            .iter()
            .map(|m| (m.chapter_number, m.reason.as_str()))
            .collect();
        assert_eq!(missing, [(2, "HTTP 404"), (4, "HTTP 500")]);
        assert_eq!(outcome.stopped, None);
    }

    #[test]
    fn chapters_that_do_not_exist_do_not_stop_it() {
        let mut world = World::with(&[(1, &[busy()])]);
        for n in 2..=6 {
            world
                .broken
                .insert(n, ChapterError::Final("HTTP 404".into()));
        }
        let outcome = world.run(8).unwrap();
        assert_eq!(outcome.stopped, None);
        assert_eq!(numbers(&outcome), ["Chương 1", "Chương 7", "Chương 8"]);
        // Each asked for once: it will not change.
        assert_eq!(*world.calls.lock().unwrap(), [1, 1, 2, 3, 4, 5, 6, 7, 8]);
    }

    #[test]
    fn it_does_not_try_for_hours_when_ttc_is_down() {
        let mut world = World::default();
        for n in 3..=500 {
            world.broken.insert(n, busy());
        }
        let outcome = world.run(500).unwrap();
        assert!(outcome.stopped.unwrap().contains("HTTP 500"));
        assert_eq!(outcome.missing.len(), 498);
        assert_eq!(outcome.missing[497].reason, "chưa tải tới");
        // The first three together, then one by one.
        assert_eq!(world.calls.lock().unwrap().len(), 2 + 3 * 6);
    }

    #[test]
    fn it_stops_at_once_when_the_session_is_over() {
        let mut world = World::default();
        world.broken.insert(3, ChapterError::LoggedOut);
        let outcome = world.run(50).unwrap();
        assert!(outcome.stopped.unwrap().contains("hết hạn"));
        assert_eq!(numbers_of(&outcome.texts), 2);
        assert_eq!(*world.calls.lock().unwrap(), [1, 2, 3]);
    }

    fn numbers_of(texts: &[Option<DownloadedChapter>]) -> usize {
        texts.iter().flatten().count()
    }

    #[test]
    fn a_chapter_that_cannot_be_saved_is_missing_too() {
        let world = World {
            unsaved: vec![1],
            ..World::default()
        };
        let outcome = world.run(3).unwrap();
        assert_eq!(outcome.missing.len(), 1);
        assert_eq!(outcome.missing[0].reason, "đĩa đầy");
    }

    #[test]
    fn a_cancel_is_heard_while_it_waits() {
        let world = World {
            cancel_after_waits: Some(1),
            ..World::with(&[(1, &[throttled(Some(120))])])
        };
        assert!(world.run(9).is_err());
        // Those that were asked for together, and none after.
        assert_eq!(*world.calls.lock().unwrap(), [1, 2, 3]);
    }

    #[test]
    fn an_empty_text_for_a_chapter_with_words_is_not_taken() {
        let chapters = [chapter(1)];
        let tries = Mutex::new(0);
        let outcome = tauri::async_runtime::block_on(download_chapters(
            &chapters,
            || Duration::ZERO,
            |n| {
                let mut tries = tries.lock().unwrap();
                *tries += 1;
                let first = *tries == 1;
                async move {
                    Ok(if first {
                        DownloadedChapter {
                            content: " \n".into(),
                            ..text(n)
                        }
                    } else {
                        text(n)
                    })
                }
            },
            |_| async { true },
            |_| {},
            |_, _| Ok(()),
        ))
        .unwrap_or_else(|_| panic!("cancelled"));
        assert_eq!(outcome.texts[0].as_ref().unwrap().content, "nội dung 1");
        assert_eq!(outcome.setbacks.len(), 1);
    }

    const PAGE: &str = r#"<form><input type="text" name="title" value="Chương 1: A &amp; B">
        <textarea name="content">&lt;p&gt;Xin chờ 5s, đi quá nhanh.&lt;/p&gt;&lt;p&gt;Hai&lt;/p&gt;</textarea></form>"#;

    #[test]
    fn reads_the_edit_page_whatever_the_chapter_says() {
        let chapter = read_chapter_reply(StatusCode::OK, "/sua-chuong/7/1", None, PAGE).unwrap();
        assert_eq!(chapter.title, "Chương 1: A & B");
        assert_eq!(chapter.content, "Xin chờ 5s, đi quá nhanh.\n\nHai\n");
    }

    #[test]
    fn tells_what_another_reply_means() {
        let read = |code: u16, path: &str, body: &str| {
            read_chapter_reply(StatusCode::from_u16(code).unwrap(), path, None, body).unwrap_err()
        };
        let at = "/sua-chuong/7/1";
        assert_eq!(
            read(429, at, "Vui lòng chờ 45s"),
            ChapterError::Throttled(Some(45), "HTTP 429".into())
        );
        assert_eq!(
            read(429, at, ""),
            ChapterError::Throttled(None, "HTTP 429".into())
        );
        // TTC may say so with a 200.
        assert_eq!(
            read(200, at, "<p>Thao tác quá nhanh</p>"),
            ChapterError::Throttled(None, "TTC bắt chờ".into())
        );
        assert!(matches!(
            read(200, at, "<html>bảo trì</html>"),
            ChapterError::Transient(_)
        ));
        for code in [403, 408, 500, 502, 503, 520] {
            assert_eq!(
                read(code, at, ""),
                ChapterError::Transient(format!("HTTP {}", code))
            );
        }
        assert_eq!(read(404, at, ""), ChapterError::Final("HTTP 404".into()));
        assert_eq!(read(200, "/login", "<form>"), ChapterError::LoggedOut);
        assert_eq!(read(401, at, ""), ChapterError::LoggedOut);
    }

    #[test]
    fn waits_as_long_as_ttc_says() {
        let at = "/sua-chuong/7/1";
        let read = |retry_after: Option<&str>, body: &str| {
            read_chapter_reply(StatusCode::TOO_MANY_REQUESTS, at, retry_after, body).unwrap_err()
        };
        // Its page of 2026-12-12, with the header and without.
        let page = "<h1>Tạm dừng đọc truyện</h1><p>Bạn đang đọc quá nhanh</p><p>Vui lòng chờ: <b>39s</b></p>";
        assert_eq!(read(Some("39"), page), throttled(Some(39)));
        assert_eq!(read(None, page), throttled(Some(39)));
        // A date is the other form of the header: the text decides.
        assert_eq!(
            read(Some("Sat, 12 Dec 2026 11:00:00 GMT"), "chờ 7s"),
            throttled(Some(7))
        );
    }

    fn options(mode: &str, save_dir: &str) -> DownloadAllOptions {
        serde_json::from_value(serde_json::json!({
            "book_id": 7, "book_title": "Kiếm: Đạo", "save_dir": save_dir, "mode": mode, "chunk_size": 100
        }))
        .unwrap()
    }

    #[test]
    fn puts_the_chapters_into_files() {
        let single = merged_files(&options("single", "D:/a.txt"), 250);
        assert_eq!(single, [(PathBuf::from("D:/a.txt"), 0..250)]);
        let chunks = merged_files(&options("chunked", "D:/a"), 250);
        let names: Vec<_> = chunks
            .iter()
            .map(|(p, _)| p.file_name().unwrap().to_str().unwrap())
            .collect();
        assert_eq!(
            names,
            [
                "Kiếm_ Đạo (1 - 100).txt",
                "Kiếm_ Đạo (101 - 200).txt",
                "Kiếm_ Đạo (201 - 250).txt"
            ]
        );
        assert_eq!(chunks[2].1, 200..250);
    }

    #[test]
    fn every_title_makes_a_file_name_that_opens() {
        let dir = std::env::temp_dir().join(format!("novelkit-names-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let long = "Thiếu niên áo xanh bước lên đài cao nhìn xuống chúng sinh ".repeat(8);
        for title in [
            "Chương 5: Hỏi?",
            &long,
            "Có\ttab",
            "Xuống\ndòng",
            "Hết...",
            "  ",
        ] {
            let mut c = chapter(5);
            c.title = title.to_string();
            let path = chapter_file(&dir, &c);
            std::fs::write(&path, "x").unwrap_or_else(|e| panic!("{:?}: {}", title, e));
            assert!(path.exists(), "{:?}", title);
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn finds_the_numbers_the_list_skips() {
        assert_eq!(gaps_in(&[chapter(1), chapter(2), chapter(5)]), [3, 4]);
        assert!(gaps_in(&[chapter(1)]).is_empty());
    }
}
