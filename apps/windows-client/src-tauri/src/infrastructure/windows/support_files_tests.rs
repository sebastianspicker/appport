use super::{make_temp_directory, read_sanitized_log, sanitize_log, MAX_LOG_BYTES};
use crate::error::{Error, ErrorKind};
use std::{fs, path::PathBuf};

fn test_root(name: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!("appport-{name}-{:016x}", rand::random::<u64>()));
    fs::create_dir_all(&root).unwrap();
    root
}

#[test]
fn every_profile_path_on_a_line_is_redacted() {
    let (log, changed) = sanitize_log(
        b"C:\\Users\\anna\\a -> C:\\Users\\bob\\b /Users/carl/c",
        None,
    );
    assert!(changed);
    assert_eq!(
        log,
        "C:[profile-path]\\a -> C:[profile-path]\\b [profile-path]/c"
    );
}

#[test]
fn a_profile_name_is_redacted_in_every_path_form() {
    for path in [
        r"C:\Users\anna\x",
        r"C:\\Users\\anna\\x",
        "c:/users/Anna/x",
        r"\\srv\profiles$\anna\x",
        r"D:\Profiles\ANNA\x",
        "owner anna.",
    ] {
        let (log, changed) = sanitize_log(path.as_bytes(), Some("anna"));
        assert!(changed, "{path}");
        assert!(
            !log.to_ascii_lowercase().contains("anna"),
            "{path} -> {log}"
        );
    }
    let kept = "Savannah: GET /api/management/v1/security/users/[redacted]/groups";
    assert_eq!(
        sanitize_log(kept.as_bytes(), Some("anna")),
        (kept.to_owned(), false)
    );
}

#[test]
fn every_kind_of_failure_survives_log_sanitizing() {
    for kind in ErrorKind::ALL {
        let error = Error::new(kind, "account or token lacks required Relution access");
        let line = format!("1766400000 command failed: {}", error.log_text());
        assert_eq!(sanitize_log(line.as_bytes(), None), (line, false));
    }
    let (log, changed) = sanitize_log(b"command failed: authorization: Basic abc", None);
    assert_eq!((log.as_str(), changed), ("", true));
}

#[test]
fn own_journal_error_texts_survive_log_sanitizing() {
    let raw = [
        "command failed: unknown: action journal is unavailable",
        "journal entry 1",
        "action journal failed, Bearer secret",
    ]
    .join("\n");
    let (log, changed) = sanitize_log(raw.as_bytes(), None);
    assert_eq!(
        log,
        "command failed: unknown: action journal is unavailable"
    );
    assert!(changed);
}

#[test]
fn a_log_over_the_limit_keeps_its_newest_whole_lines() {
    let root = test_root("newest-lines");
    let path = root.join("client.log");
    let old = "old line\n".repeat(MAX_LOG_BYTES / 9 + 1);
    fs::write(&path, format!("{old}the reported failure\n")).unwrap();
    let mut warnings = Vec::new();
    let log = read_sanitized_log(Some(&path), "client_log_missing", &mut warnings).unwrap();
    let log = String::from_utf8(log).unwrap();
    assert!(log.ends_with("the reported failure"));
    assert!(log.starts_with("old line\n"));
    assert_eq!(warnings, ["client_log_truncated"]);
    // Here the limit falls exactly on the start of a line, which must stay.
    let lines = "a line of 16 by\n".repeat(MAX_LOG_BYTES / 16 + 1);
    fs::write(&path, lines).unwrap();
    let log = read_sanitized_log(Some(&path), "client_log_missing", &mut warnings).unwrap();
    assert_eq!(log.split(|byte| *byte == b'\n').count(), MAX_LOG_BYTES / 16);
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn leftover_temp_directories_do_not_block_new_bundles() {
    let root = test_root("tmp-test");
    for attempt in 0..64 {
        fs::create_dir_all(root.join(format!(".support-tmp-{attempt}"))).unwrap();
    }
    let created = make_temp_directory(&root).unwrap();
    assert!(created.is_dir());
    fs::remove_dir_all(root).unwrap();
}
