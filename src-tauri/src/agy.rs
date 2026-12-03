//! One-shot JSON generation through agy, the Antigravity CLI installed on this machine
//! (Settings → AI → Động cơ: agy). It answers with the user's Antigravity quota, no API key.
//!
//! Each call runs agy once in an empty temp folder, gives it the prompt on stdin (stream-json:
//! one NDJSON message, so a long prompt never meets the Windows command-line limit), reads the
//! final `result` event from stdout, then deletes the conversation agy saved for that call
//! (agy never deletes its conversations; only the id it reported is touched). No
//! `--dangerously-skip-permissions`: the agent has nothing to do but answer.
//!
//! The prompt is built and the reply validated in the frontend (`ttc-uploader/ai`), as for
//! `ai_generate_json`.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// agy's own limit for one answer.
const PRINT_TIMEOUT: &str = "5m";
/// Kill agy if it outlives its own limit (start-up and writing the result included).
const HARD_TIMEOUT: Duration = Duration::from_secs(6 * 60);
/// `agy --version` / `agy models` (the latter asks Google for the list).
const STATUS_TIMEOUT: Duration = Duration::from_secs(60);
const CLEAN_TIMEOUT: Duration = Duration::from_secs(30);

pub const NOT_FOUND: &str =
    "Chưa thấy agy (Antigravity CLI) trên máy. Cài agy và đăng nhập Google, hoặc chọn lại đường dẫn agy (Cài đặt → AI)";

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// agy is a console program: without CREATE_NO_WINDOW, Windows opens a console window for it.
fn quiet_command(program: &Path) -> Command {
    let mut command = Command::new(program);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command.kill_on_drop(true).stdin(Stdio::null());
    command
}

// ─── Finding agy ───────────────────────────────────────────

fn candidates() -> &'static [&'static str] {
    if cfg!(windows) {
        &["agy.exe", "agy.cmd", "agy.bat", "agy"]
    } else {
        &["agy"]
    }
}

fn find_in(dirs: &[PathBuf]) -> Option<PathBuf> {
    dirs.iter()
        .flat_map(|dir| candidates().iter().map(move |name| dir.join(name)))
        .find(|path| path.is_file())
}

/// The path from Settings wins (and must exist); else PATH, then the folder the Windows
/// installer uses (`%LOCALAPPDATA%\agy\bin`). Same order as qt-ai-gui.
pub fn find_agy(configured: &str) -> Result<PathBuf, String> {
    let configured = configured.trim();
    if !configured.is_empty() {
        let path = PathBuf::from(configured);
        return if path.is_file() {
            Ok(path)
        } else {
            Err(format!(
                "Không thấy agy ở đường dẫn đã chọn: {} (Cài đặt → AI)",
                configured
            ))
        };
    }
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|value| std::env::split_paths(&value).collect())
        .unwrap_or_default();
    if cfg!(windows) {
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            dirs.push(PathBuf::from(local).join("agy").join("bin"));
        }
    }
    find_in(&dirs).ok_or_else(|| NOT_FOUND.to_string())
}

// ─── Status (Settings → AI) ────────────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AgyModel {
    /// Goes into `--model`.
    pub id: String,
    pub label: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyStatus {
    pub found: bool,
    pub path: Option<String>,
    pub version: Option<String>,
    pub models: Vec<AgyModel>,
    /// The model agy uses when none is given (its own settings.json), if it can be read.
    pub default_model: Option<String>,
    /// Why agy was not found, or why its model list could not be read.
    pub message: Option<String>,
}

/// `agy models`: a "Fetching available models..." line, then `id<TAB>label` per model (older
/// versions print bare ids). Only ids without spaces are kept, so neither the notice nor a
/// label can ever reach `--model`.
pub fn parse_models(output: &str) -> Vec<AgyModel> {
    output
        .lines()
        .filter_map(|line| {
            let (id, label) = match line.split_once('\t') {
                Some((id, label)) => (id.trim(), label.trim()),
                None => (line.trim(), ""),
            };
            let valid = !id.is_empty() && !id.contains(char::is_whitespace) && !id.ends_with("...");
            valid.then(|| AgyModel {
                id: id.to_string(),
                label: if label.is_empty() {
                    id.to_string()
                } else {
                    label.to_string()
                },
            })
        })
        .collect()
}

/// agy writes the label of the model picked in its own UI (or an id) under `model`.
fn settings_model() -> Option<String> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })?;
    let file = PathBuf::from(home)
        .join(".gemini")
        .join("antigravity-cli")
        .join("settings.json");
    let text = std::fs::read_to_string(file).ok()?;
    let value: Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    let model = value.get("model")?.as_str()?.trim();
    (!model.is_empty()).then(|| model.to_string())
}

fn tail(text: &str, max_chars: usize) -> String {
    let text = text.trim();
    let count = text.chars().count();
    if count <= max_chars {
        text.to_string()
    } else {
        format!(
            "…{}",
            text.chars().skip(count - max_chars).collect::<String>()
        )
    }
}

/// Run a short agy subcommand and return its stdout.
async fn capture(agy: &Path, args: &[&str]) -> Result<String, String> {
    let output = tokio::time::timeout(STATUS_TIMEOUT, quiet_command(agy).args(args).output())
        .await
        .map_err(|_| {
            format!(
                "agy {} không trả lời sau {} giây",
                args.join(" "),
                STATUS_TIMEOUT.as_secs()
            )
        })?
        .map_err(|e| format!("Không chạy được agy: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "agy {} thoát mã {}: {}",
            args.join(" "),
            output.status.code().unwrap_or(-1),
            tail(&stderr, 300)
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[tauri::command]
pub async fn agy_status(path: Option<String>) -> AgyStatus {
    let agy = match find_agy(path.as_deref().unwrap_or("")) {
        Ok(agy) => agy,
        Err(message) => {
            return AgyStatus {
                found: false,
                path: None,
                version: None,
                models: vec![],
                default_model: None,
                message: Some(message),
            }
        }
    };
    let version = capture(&agy, &["--version"]).await;
    let (models, message) = match capture(&agy, &["models"]).await {
        Ok(out) => (parse_models(&out), None),
        Err(e) => (
            vec![],
            Some(format!(
                "Không lấy được danh sách model ({}). Đã đăng nhập agy chưa?",
                e
            )),
        ),
    };
    AgyStatus {
        found: true,
        path: Some(agy.display().to_string()),
        version: version
            .ok()
            .and_then(|v| v.lines().next().map(|l| l.trim().to_string())),
        models,
        default_model: settings_model(),
        message,
    }
}

// ─── Generation ────────────────────────────────────────────

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgyRequest {
    pub system: String,
    pub user: String,
    /// Empty = agy's own default model.
    #[serde(default)]
    pub model: String,
    /// Empty = find agy (see `find_agy`).
    #[serde(default)]
    pub path: String,
}

pub fn agy_args(model: &str) -> Vec<String> {
    let mut args: Vec<String> = [
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--print-timeout",
        PRINT_TIMEOUT,
        "--disable-slash-commands",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    let model = model.trim();
    if !model.is_empty() {
        args.push("--model".to_string());
        args.push(model.to_string());
    }
    args
}

/// The one stream-json message agy reads from stdin. agy has no system prompt of ours, so the
/// two parts are joined.
pub fn stdin_line(system: &str, user: &str) -> String {
    let prompt = if system.trim().is_empty() {
        user.to_string()
    } else {
        format!("{}\n\n{}", system.trim_end(), user)
    };
    format!(
        "{}\n",
        json!({ "event": "user", "message": { "role": "user", "content": prompt } })
    )
}

/// What agy printed: the conversation it saved (from the first event that names it) and the
/// final `result` event, if it got that far.
#[derive(Debug, PartialEq, Eq)]
pub struct AgyOutput {
    pub conversation_id: Option<String>,
    /// `None` = no result event (agy died or was killed).
    pub result: Option<Result<String, String>>,
}

/// `init` names the conversation at the top level; `step_update` and `result` inside their payload.
fn conversation_of(event: &Value) -> Option<String> {
    let nested = event
        .as_object()
        .into_iter()
        .flat_map(|o| o.values())
        .filter_map(|v| v.get("conversation_id"));
    std::iter::once(event.get("conversation_id"))
        .flatten()
        .chain(nested)
        .filter_map(Value::as_str)
        .find(|id| !id.is_empty())
        .map(str::to_string)
}

pub fn parse_output(stdout: &str) -> AgyOutput {
    let mut conversation_id = None;
    let mut result = None;
    for line in stdout.lines() {
        let Ok(event) = serde_json::from_str::<Value>(line.trim()) else {
            continue;
        };
        if conversation_id.is_none() {
            conversation_id = conversation_of(&event);
        }
        if event.get("event").and_then(Value::as_str) != Some("result") {
            continue;
        }
        let Some(res) = event.get("result") else {
            continue;
        };
        let status = res.get("status").and_then(Value::as_str).unwrap_or("");
        let response = res.get("response").and_then(Value::as_str).unwrap_or("");
        let error = res
            .get("error")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim();
        result = Some(if status == "SUCCESS" {
            if response.trim().is_empty() {
                Err("agy trả lời rỗng".to_string())
            } else {
                Ok(response.to_string())
            }
        } else if !error.is_empty() {
            Err(format!("agy báo lỗi: {}", tail(error, 500)))
        } else {
            Err(format!(
                "agy báo lỗi ({})",
                if status.is_empty() {
                    "không rõ"
                } else {
                    status
                }
            ))
        });
    }
    AgyOutput {
        conversation_id,
        result,
    }
}

/// Conversation ids are UUIDs; anything else is never passed to `agy conversations clean`.
fn is_conversation_id(id: &str) -> bool {
    id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

static RUN_COUNTER: AtomicU32 = AtomicU32::new(0);

fn make_workdir() -> Result<PathBuf, String> {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let n = RUN_COUNTER.fetch_add(1, Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "novelkit-agy-{}-{}-{}",
        std::process::id(),
        nanos,
        n
    ));
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Không tạo được thư mục tạm cho agy: {}", e))?;
    Ok(dir)
}

async fn run(agy: &Path, workdir: &Path, request: &AgyRequest) -> Result<AgyOutput, String> {
    let mut child = quiet_command(agy)
        .args(agy_args(&request.model))
        .current_dir(workdir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Không chạy được agy ({}): {}", agy.display(), e))?;

    // Written while stdout is read, so neither pipe can fill up and block the other side.
    // Dropping stdin afterwards closes it: agy answers the one message, then exits.
    if let Some(mut stdin) = child.stdin.take() {
        let line = stdin_line(&request.system, &request.user);
        tokio::spawn(async move {
            let _ = stdin.write_all(line.as_bytes()).await;
            let _ = stdin.shutdown().await;
        });
    }

    let output = tokio::time::timeout(HARD_TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| {
            format!(
                "agy không trả lời sau {} phút, đã dừng",
                HARD_TIMEOUT.as_secs() / 60
            )
        })?
        .map_err(|e| format!("Không đọc được kết quả của agy: {}", e))?;

    let mut parsed = parse_output(&String::from_utf8_lossy(&output.stdout));
    if parsed.result.is_none() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = tail(&stderr, 400);
        parsed.result = Some(Err(format!(
            "agy dừng mà không trả lời (mã {}){}",
            output.status.code().unwrap_or(-1),
            if detail.is_empty() {
                String::new()
            } else {
                format!(": {}", detail)
            }
        )));
    }
    Ok(parsed)
}

/// Best effort: a conversation left behind only costs disk space.
async fn clean_conversation(agy: &Path, id: &str) {
    if !is_conversation_id(id) {
        return;
    }
    let _ = tokio::time::timeout(
        CLEAN_TIMEOUT,
        quiet_command(agy)
            .args(["conversations", "clean", "-y", id])
            .output(),
    )
    .await;
}

/// Ask agy once and clean up after it. Returns the conversation agy reported (already
/// deleted) with the answer.
pub async fn generate(request: &AgyRequest) -> (Option<String>, Result<String, String>) {
    let agy = match find_agy(&request.path) {
        Ok(agy) => agy,
        Err(e) => return (None, Err(e)),
    };
    let workdir = match make_workdir() {
        Ok(dir) => dir,
        Err(e) => return (None, Err(e)),
    };
    let (conversation_id, result) = match run(&agy, &workdir, request).await {
        Ok(out) => (
            out.conversation_id,
            out.result
                .unwrap_or_else(|| Err("agy không trả lời".to_string())),
        ),
        Err(e) => (None, Err(e)),
    };
    if let Some(id) = &conversation_id {
        clean_conversation(&agy, id).await;
    }
    let _ = tokio::fs::remove_dir_all(&workdir).await;
    (conversation_id, result)
}

#[tauri::command]
pub async fn agy_generate_json(request: AgyRequest) -> Result<String, String> {
    generate(&request).await.1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn models_keep_ids_and_labels_and_skip_the_notice() {
        let models = parse_models(
            "Fetching available models...\ngemini-4-neon-high\tGemini 4 Neon (High)\nbare-id\n\nnot an id\n",
        );
        assert_eq!(
            models,
            vec![
                AgyModel {
                    id: "gemini-4-neon-high".into(),
                    label: "Gemini 4 Neon (High)".into()
                },
                AgyModel {
                    id: "bare-id".into(),
                    label: "bare-id".into()
                },
            ]
        );
    }

    #[test]
    fn args_read_the_prompt_from_stdin_and_add_the_model_only_when_set() {
        let base = agy_args(" ");
        assert_eq!(
            &base[..4],
            [
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json"
            ]
        );
        assert!(base.contains(&"--print-timeout".to_string()));
        assert!(!base.contains(&"--model".to_string()));
        assert!(!base.iter().any(|a| a.contains("dangerously")));
        let with_model = agy_args("gemini-4-neon-high");
        assert_eq!(
            &with_model[with_model.len() - 2..],
            ["--model", "gemini-4-neon-high"]
        );
    }

    #[test]
    fn the_stdin_line_is_one_json_message_with_both_prompts() {
        let line = stdin_line("Hệ thống\n", "Dòng 1\nDòng 2 \"trích\"");
        assert!(line.ends_with('\n'));
        assert_eq!(line.trim_end().lines().count(), 1);
        let value: Value = serde_json::from_str(line.trim_end()).unwrap();
        assert_eq!(value["event"], "user");
        assert_eq!(value["message"]["role"], "user");
        assert_eq!(
            value["message"]["content"],
            "Hệ thống\n\nDòng 1\nDòng 2 \"trích\""
        );
        let only_user: Value = serde_json::from_str(stdin_line("", "Chỉ user").trim_end()).unwrap();
        assert_eq!(only_user["message"]["content"], "Chỉ user");
    }

    const ID: &str = "39dd4ee1-4625-4a6b-9894-27858047b8f2";

    #[test]
    fn a_successful_run_gives_the_response_and_the_conversation() {
        let stdout = format!(
            "{{\"event\":\"init\",\"conversation_id\":\"{ID}\",\"init\":{{}}}}\n\
             {{\"event\":\"step_update\",\"step_update\":{{\"conversation_id\":\"{ID}\",\"text_delta\":\"{{\"}}}}\n\
             {{\"event\":\"result\",\"result\":{{\"conversation_id\":\"{ID}\",\"status\":\"SUCCESS\",\"response\":\"{{\\\"ok\\\": 1}}\\n\"}}}}\n"
        );
        let out = parse_output(&stdout);
        assert_eq!(out.conversation_id.as_deref(), Some(ID));
        assert_eq!(out.result, Some(Ok("{\"ok\": 1}\n".to_string())));
    }

    #[test]
    fn errors_and_missing_results_are_reported() {
        let failed = parse_output(&format!(
            "{{\"event\":\"result\",\"result\":{{\"conversation_id\":\"{ID}\",\"status\":\"ERROR\",\"response\":\"\",\"error\":\"RESOURCE_EXHAUSTED\"}}}}"
        ));
        assert_eq!(failed.conversation_id.as_deref(), Some(ID));
        assert_eq!(
            failed.result,
            Some(Err("agy báo lỗi: RESOURCE_EXHAUSTED".to_string()))
        );

        let empty = parse_output(
            "{\"event\":\"result\",\"result\":{\"conversation_id\":\"\",\"status\":\"SUCCESS\",\"response\":\" \\n\"}}",
        );
        assert_eq!(empty.conversation_id, None);
        assert_eq!(empty.result, Some(Err("agy trả lời rỗng".to_string())));

        let killed = parse_output(&format!(
            "{{\"event\":\"init\",\"conversation_id\":\"{ID}\"}}\nnot json\n"
        ));
        assert_eq!(
            killed,
            AgyOutput {
                conversation_id: Some(ID.to_string()),
                result: None
            }
        );
    }

    #[test]
    fn only_uuids_are_cleaned() {
        assert!(is_conversation_id(ID));
        assert!(!is_conversation_id("--older-than"));
        assert!(!is_conversation_id("../../x"));
        assert!(!is_conversation_id(""));
    }

    #[test]
    fn a_configured_path_must_exist_and_folders_are_searched_in_order() {
        assert!(find_agy("Z:/không/có/agy.exe")
            .unwrap_err()
            .contains("Z:/không/có/agy.exe"));

        let base = std::env::temp_dir().join(format!("novelkit-agy-find-{}", std::process::id()));
        let (first, second) = (base.join("a"), base.join("b"));
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();
        let name = candidates()[0];
        std::fs::write(second.join(name), b"").unwrap();
        assert_eq!(
            find_in(&[first.clone(), second.clone()]),
            Some(second.join(name))
        );
        std::fs::write(first.join(name), b"").unwrap();
        assert_eq!(find_in(&[first.clone(), second]), Some(first.join(name)));
        let found = find_agy(&first.join(name).display().to_string()).unwrap();
        assert_eq!(found, first.join(name));
        std::fs::remove_dir_all(&base).unwrap();
    }

    /// Asks the agy of this machine once (uses a little quota):
    /// `cargo test --lib agy::tests::live -- --ignored`
    /// The padding makes the prompt longer than the Windows command-line limit (32767).
    #[test]
    #[ignore]
    fn live_agy_answers_and_its_conversation_is_deleted() {
        let request = AgyRequest {
            system: "Chỉ trả lời đúng một object JSON, không markdown.".to_string(),
            user: format!(
                "Trả về {{\"title\": \"<tên tiếng Việt của 庶女重生>\"}}. {}",
                "Bỏ qua dòng đệm này. ".repeat(1800)
            ),
            model: String::new(),
            path: String::new(),
        };
        assert!(stdin_line(&request.system, &request.user).chars().count() > 32767);
        let (id, result) = tauri::async_runtime::block_on(generate(&request));
        let reply = result.expect("agy answered");
        assert!(reply.contains("\"title\""), "reply: {}", reply);
        let id = id.expect("agy reported its conversation");
        let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).unwrap();
        let db = PathBuf::from(home)
            .join(".gemini/antigravity-cli/conversations")
            .join(format!("{}.db", id));
        assert!(!db.exists(), "conversation {} was not deleted", id);
    }
}
