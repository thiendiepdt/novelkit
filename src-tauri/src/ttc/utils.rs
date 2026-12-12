use regex::Regex;

// ─── Open Folder Command ──────────────────────────────────

/// Open a folder in the OS file manager (Explorer, Finder, etc.).
#[tauri::command]
pub async fn ttc_open_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }

    Ok(())
}

// ─── Filename Sanitization ────────────────────────────────

/// Longest name made from a title. Windows takes 255 for the whole name; a story title and the
/// numbers around it must fit too.
const MAX_NAME_CHARS: usize = 120;

/// A title as (a part of) a file name that opens on Windows/macOS/Linux: no forbidden or control
/// characters, not too long, no dot or space at the end.
pub fn sanitize_filename(name: &str) -> String {
    let re = Regex::new(r#"[\\/:*?"<>|]"#).unwrap();
    let clean: String = re
        .replace_all(name, "_")
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(MAX_NAME_CHARS)
        .collect();
    clean.trim_end_matches([' ', '.']).trim_start().to_string()
}
