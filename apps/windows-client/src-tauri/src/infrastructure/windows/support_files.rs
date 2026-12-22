//! Reparse-safe, bounded file operations for support bundle generation.

use super::support::{SupportError, MAX_LOG_BYTES};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};

#[cfg(windows)]
pub(super) fn ensure_fixed_output_root(root: &Path) -> Result<(), SupportError> {
    let base = super::system_tools::local_app_data().map_err(|_| SupportError::Containment)?;
    let expected = base.join("Relution").join("Appport").join("SupportBundles");
    if root != expected {
        return Err(SupportError::Containment);
    }
    let mut current = base;
    for component in ["Relution", "Appport", "SupportBundles"] {
        ensure_fixed_root_component(&mut current, component)?;
    }
    Ok(())
}

#[cfg(windows)]
fn ensure_fixed_root_component(current: &mut PathBuf, component: &str) -> Result<(), SupportError> {
    current.push(component);
    match fs::symlink_metadata(&current) {
        Ok(metadata) if metadata.is_dir() && !is_reparse_point(current)? => {}
        Ok(_) => return Err(SupportError::Containment),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            fs::create_dir(&current).map_err(|_| SupportError::Containment)?;
        }
        Err(_) => return Err(SupportError::Containment),
    }
    secure_current_user(current)
}

#[cfg(not(windows))]
pub(super) fn ensure_fixed_output_root(_: &Path) -> Result<(), SupportError> {
    Err(SupportError::Unsupported)
}

pub(super) fn ensure_safe_root(root: &Path) -> Result<(), SupportError> {
    if !root.is_absolute()
        || root
            .components()
            .any(|part| matches!(part, Component::ParentDir))
    {
        return Err(SupportError::Containment);
    }
    fs::create_dir_all(root).map_err(|_| SupportError::Containment)?;
    if is_reparse_point(root)? {
        return Err(SupportError::Containment);
    }
    secure_current_user(root)
}

fn is_reparse_point(path: &Path) -> Result<bool, SupportError> {
    let metadata = fs::symlink_metadata(path).map_err(|_| SupportError::Containment)?;
    if metadata.file_type().is_symlink() {
        return Ok(true);
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        Ok(metadata.file_attributes() & 0x400 != 0)
    }
    #[cfg(not(windows))]
    Ok(false)
}

pub(super) fn make_temp_directory(root: &Path) -> Result<PathBuf, SupportError> {
    for _ in 0..32 {
        let candidate = root.join(format!(".support-tmp-{:016x}", rand::random::<u64>()));
        match fs::create_dir(&candidate) {
            Ok(()) => {
                secure_current_user(&candidate)?;
                return Ok(candidate);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(_) => return Err(SupportError::AssemblyFailed),
        }
    }
    Err(SupportError::AssemblyFailed)
}

pub(super) fn secure_current_user(path: &Path) -> Result<(), SupportError> {
    #[cfg(windows)]
    {
        crate::infrastructure::windows::path_security::secure_current_user(path)
            .map_err(|_| SupportError::Containment)
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Ok(())
    }
}

pub(super) fn generated_bundle_file_name() -> Result<String, SupportError> {
    let epoch = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|_| SupportError::AssemblyFailed)?
        .as_secs();
    let random = rand::random::<u64>();
    let name = format!("Appport-Support-{epoch}-{random:016x}.zip");
    if name.len() > 128
        || !name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'.')
    {
        return Err(SupportError::AssemblyFailed);
    }
    Ok(name)
}

pub(super) fn valid_warning_code(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
}

pub(super) fn read_sanitized_log(
    path: Option<&Path>,
    warning: &str,
    warnings: &mut Vec<String>,
) -> Result<Vec<u8>, SupportError> {
    let Some(path) = path else {
        warnings.push(warning.to_owned());
        return Ok(Vec::new());
    };
    let mut input = match open_regular_file_without_reparse(path) {
        Ok(file) => file,
        Err(_) => {
            warnings.push(warning.to_owned());
            return Ok(Vec::new());
        }
    };
    let (raw, truncated) =
        read_newest_lines(&mut input).map_err(|_| SupportError::AssemblyFailed)?;
    if truncated {
        warnings.push("client_log_truncated".to_owned());
    }
    let (sanitized, redacted) = sanitize_log(&raw, profile_folder_name().as_deref());
    if redacted {
        warnings.push("client_log_redacted".to_owned());
    }
    Ok(sanitized.into_bytes())
}

/// The last `MAX_LOG_BYTES` of the log, from the start of a line: the newest entries matter most.
fn read_newest_lines(input: &mut File) -> std::io::Result<(Vec<u8>, bool)> {
    let skipped = input.metadata()?.len().saturating_sub(MAX_LOG_BYTES as u64);
    // The byte before the limit shows whether the limit falls on the start of a line.
    let before = u64::from(skipped > 0);
    input.seek(SeekFrom::Start(skipped - before))?;
    let mut raw = Vec::with_capacity(MAX_LOG_BYTES + 1);
    Read::take(input, MAX_LOG_BYTES as u64 + before).read_to_end(&mut raw)?;
    if skipped > 0 {
        if let Some(end) = raw.iter().position(|byte| *byte == b'\n') {
            raw.drain(..=end);
        }
    }
    Ok((raw, skipped > 0))
}

fn open_regular_file_without_reparse(path: &Path) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        const FILE_FLAG_OPEN_REPARSE_POINT: u32 = 0x0020_0000;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0000_0400;
        options.custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
        let file = options.open(path)?;
        let metadata = file.metadata()?;
        if !metadata.is_file() || metadata.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err(std::io::Error::other("log source is not a regular file"));
        }
        Ok(file)
    }
    #[cfg(not(windows))]
    {
        let metadata = fs::symlink_metadata(path)?;
        if !metadata.file_type().is_file() {
            return Err(std::io::Error::other("log source is not a regular file"));
        }
        let file = options.open(path)?;
        ensure_unchanged_file(&metadata, &file)?;
        Ok(file)
    }
}

#[cfg(all(not(windows), unix))]
fn ensure_unchanged_file(before: &fs::Metadata, file: &File) -> std::io::Result<()> {
    use std::os::unix::fs::MetadataExt;
    let opened = file.metadata()?;
    if before.dev() != opened.dev() || before.ino() != opened.ino() {
        return Err(std::io::Error::other("log source changed while opening"));
    }
    Ok(())
}

#[cfg(all(not(windows), not(unix)))]
fn ensure_unchanged_file(_: &fs::Metadata, _: &File) -> std::io::Result<()> {
    Ok(())
}

fn sanitize_log(raw: &[u8], profile: Option<&str>) -> (String, bool) {
    const SECRET_MARKERS: [&str; 9] = [
        "authorization:",
        "bearer ",
        "access_token",
        "password",
        "token=",
        "raw_body",
        "relution-debug",
        "journal",
        "installed apps",
    ];
    let mut changed = false;
    let mut kept = Vec::new();
    for line in String::from_utf8_lossy(raw).lines() {
        // The app's own fixed error texts ("action journal is unavailable") stay diagnosable.
        let lower = line.to_ascii_lowercase().replace("action journal ", " ");
        if SECRET_MARKERS.iter().any(|marker| lower.contains(marker)) {
            changed = true;
            continue;
        }
        let (line, replaced) = redact_profile(line, profile);
        changed |= replaced;
        kept.push(line);
    }
    (kept.join("\n"), changed)
}

fn profile_folder_name() -> Option<String> {
    let profile = std::env::var_os("USERPROFILE")?;
    Path::new(&profile)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
}

fn is_path_separator(character: char) -> bool {
    matches!(character, '\\' | '/')
}

/// Replaces every folder below a `Users` folder, however the path is written, and the name of
/// the current profile folder wherever it stands alone.
fn redact_profile(line: &str, profile: Option<&str>) -> (String, bool) {
    let (line, folders) = redact_profile_folders(line);
    let (line, names) = match profile {
        Some(name) if !name.is_empty() => redact_word(&line, name),
        _ => (line, false),
    };
    (line, folders || names)
}

fn redact_profile_folders(line: &str) -> (String, bool) {
    let lower = line.to_ascii_lowercase();
    let mut redacted = String::new();
    let mut copied = 0;
    let mut searched = 0;
    while let Some(found) = lower[searched..].find("users") {
        let folder = searched + found;
        searched = folder + "users".len();
        let rest = &line[searched..];
        let name = rest.trim_start_matches(is_path_separator);
        // Appport's own API paths name the endpoint below `/users/` without an identifier.
        let is_folder = name.len() < rest.len()
            && line[copied..folder].ends_with(is_path_separator)
            && !name.starts_with("[redacted]");
        if is_folder {
            redacted.push_str(line[copied..folder].trim_end_matches(is_path_separator));
            redacted.push_str("[profile-path]");
            let name_length = name.find(is_path_separator).unwrap_or(name.len());
            copied = line.len() - name.len() + name_length;
            searched = copied;
        }
    }
    redacted.push_str(&line[copied..]);
    (redacted, copied > 0)
}

fn redact_word(line: &str, word: &str) -> (String, bool) {
    // ASCII case folding keeps every byte offset, unlike a full Unicode conversion.
    let (lower, word) = (line.to_ascii_lowercase(), word.to_ascii_lowercase());
    let mut redacted = String::new();
    let mut copied = 0;
    let mut searched = 0;
    while let Some(found) = lower[searched..].find(&word) {
        let start = searched + found;
        searched = start + word.len();
        let stands_alone = !line[..start].ends_with(char::is_alphanumeric)
            && !line[searched..].starts_with(char::is_alphanumeric);
        if stands_alone {
            redacted.push_str(&line[copied..start]);
            redacted.push_str("[profile-name]");
            copied = searched;
        }
    }
    redacted.push_str(&line[copied..]);
    (redacted, copied > 0)
}

pub(super) fn write_new_file(path: &Path, bytes: &[u8]) -> Result<(), SupportError> {
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    let mut file = options
        .open(path)
        .map_err(|_| SupportError::AssemblyFailed)?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|_| SupportError::AssemblyFailed)
}

#[cfg(test)]
#[path = "support_files_tests.rs"]
mod tests;
