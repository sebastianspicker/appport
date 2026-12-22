//! Reparse-safe local event and Relution diagnostic logging.

use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
    time::{SystemTime, UNIX_EPOCH},
};

mod relution_diagnostics;

pub(crate) use relution_diagnostics::{api_path_only, LoggedBody};
pub use relution_diagnostics::{
    relution_diagnostics_enabled, write_relution_icon_response, write_relution_response,
    MAX_RELUTION_DIAGNOSTIC_BODY_BYTES,
};

const MAX_FILE_BYTES: u64 = 256 * 1024;

static CLIENT_LOG_LOCK: Mutex<()> = Mutex::new(());

pub fn write(event: impl std::fmt::Display) {
    let line = format!("{} {}\n", unix_seconds(), sanitize(&event.to_string()));
    if let Some(path) = log_path() {
        if path.parent().is_some_and(prepare_log_directory) {
            append_line(&path, &line);
        }
    }
}

/// Appends one line with one write call. The lock keeps threads of this process from mixing
/// lines or rotating twice. The file stays within the size that a support bundle includes.
fn append_line(path: &Path, line: &str) {
    let _guard = CLIENT_LOG_LOCK
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if !is_regular_file_or_absent(path) {
        return;
    }
    let is_full = fs::metadata(path)
        .is_ok_and(|metadata| metadata.len().saturating_add(line.len() as u64) > MAX_FILE_BYTES);
    if is_full {
        let _ = fs::rename(path, path.with_extension("log.1"));
    }
    if let Ok(mut file) = fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(line.as_bytes());
    }
}

/// A link in place of the log would send its lines to another file.
fn is_regular_file_or_absent(path: &Path) -> bool {
    match fs::symlink_metadata(path) {
        Ok(metadata) => {
            #[cfg(windows)]
            {
                use std::os::windows::fs::MetadataExt;
                if metadata.file_attributes() & 0x400 != 0 {
                    return false;
                }
            }
            metadata.file_type().is_file()
        }
        Err(error) => error.kind() == std::io::ErrorKind::NotFound,
    }
}

fn unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default()
}

fn log_path() -> Option<PathBuf> {
    #[cfg(windows)]
    let base = crate::infrastructure::windows::system_tools::local_app_data().ok()?;
    #[cfg(not(windows))]
    let base = std::env::temp_dir();
    Some(base.join("Relution").join("Appport").join("client.log"))
}

pub(crate) fn support_log_paths() -> (Option<PathBuf>, Option<PathBuf>) {
    let active = log_path();
    let rotated = active.as_ref().map(|path| path.with_extension("log.1"));
    (active, rotated)
}

fn prepare_log_directory(path: &std::path::Path) -> bool {
    #[cfg(windows)]
    {
        prepare_windows_log_directory(path)
    }
    #[cfg(not(windows))]
    {
        fs::create_dir_all(path).is_ok()
            && fs::symlink_metadata(path)
                .map(|metadata| metadata.is_dir() && !metadata.file_type().is_symlink())
                .unwrap_or(false)
    }
}

#[cfg(windows)]
fn prepare_windows_log_directory(path: &std::path::Path) -> bool {
    let Ok(base) = crate::infrastructure::windows::system_tools::local_app_data() else {
        return false;
    };
    if path != base.join("Relution").join("Appport") {
        return false;
    }
    let mut current = base;
    for component in ["Relution", "Appport"] {
        current.push(component);
        if !prepare_log_component(&current) {
            return false;
        }
    }
    true
}

#[cfg(windows)]
fn prepare_log_component(path: &std::path::Path) -> bool {
    use std::os::windows::fs::MetadataExt;

    // Another thread or process may create it first; the checks below judge what is there.
    let _ = fs::create_dir(path);
    let Ok(metadata) = fs::symlink_metadata(path) else {
        return false;
    };
    metadata.is_dir()
        && !metadata.file_type().is_symlink()
        && metadata.file_attributes() & 0x400 == 0
        && crate::infrastructure::windows::path_security::secure_current_user(path).is_ok()
}

pub fn sanitize(value: &str) -> String {
    let clipped: String = value
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .take(512)
        .collect();
    let without_bearer = redact_after(&clipped, "bearer", bearer_value);
    redact_after(&without_bearer, "token", assigned_value)
}

/// Replaces each value that follows `marker`, in any letter case, up to the next delimiter.
/// `value_offset` finds the value in the text after the marker.
fn redact_after(value: &str, marker: &str, value_offset: fn(&str) -> Option<usize>) -> String {
    let lower = value.to_ascii_lowercase();
    let mut output = String::new();
    let mut copied = 0;
    let mut searched = 0;
    while let Some(found) = lower[searched..].find(marker) {
        searched += found + marker.len();
        let Some(offset) = value_offset(&value[searched..]) else {
            continue;
        };
        let start = searched + offset;
        let length = value[start..]
            .find(|character: char| character.is_whitespace() || "&,;'\"}]".contains(character))
            .unwrap_or(value.len() - start);
        output.push_str(&value[copied..start]);
        output.push_str("[redacted]");
        copied = start + length;
        searched = copied;
    }
    output.push_str(&value[copied..]);
    output
}

fn is_separator(character: char) -> bool {
    character.is_whitespace() || ":='\"".contains(character)
}

/// `Bearer abc`, `bearer: abc`
fn bearer_value(after: &str) -> Option<usize> {
    after
        .find(|character| !is_separator(character))
        .filter(|&offset| offset > 0)
}

/// `access_token=abc`, `"token": "abc"`, but not the word in "token lacks access"
fn assigned_value(after: &str) -> Option<usize> {
    let offset = after.find(|character| !is_separator(character))?;
    after[..offset].contains([':', '=']).then_some(offset)
}

#[cfg(test)]
#[path = "client_log_tests.rs"]
mod tests;
