use super::{append_line, sanitize, MAX_FILE_BYTES};
use std::{fs, path::PathBuf, thread};

fn log_file(name: &str) -> PathBuf {
    let directory = std::env::temp_dir().join(format!(
        "appport-client-log-{name}-{:016x}",
        rand::random::<u64>()
    ));
    fs::create_dir(&directory).unwrap();
    directory.join("client.log")
}

#[test]
fn secrets_are_masked_in_every_common_form() {
    for text in [
        "Bearer SECRET",
        "Bearer  SECRET",
        "bearer SECRET",
        "Authorization: Bearer SECRET next",
        "access_token=SECRET&next=yes",
        "access_token=Bearer SECRET",
        r#"access_token="SECRET""#,
        r#"{"access_token":"SECRET"}"#,
        "X-User-Access-Token: SECRET",
    ] {
        let line = sanitize(text);
        assert!(!line.contains("SECRET"), "{text} -> {line}");
        assert!(line.contains("[redacted]"), "{text} -> {line}");
    }
    let plain = "authorization: account or token lacks required Relution access";
    assert_eq!(sanitize(plain), plain);
}

#[test]
fn concurrent_writers_keep_every_line_whole() {
    let path = log_file("concurrent");
    let writers = (0..4)
        .map(|writer| {
            let path = path.clone();
            thread::spawn(move || {
                for index in 0..200 {
                    append_line(&path, &format!("writer {writer} line {index} end\n"));
                }
            })
        })
        .collect::<Vec<_>>();
    for writer in writers {
        writer.join().unwrap();
    }
    let log = fs::read_to_string(&path).unwrap();
    assert_eq!(log.lines().count(), 800);
    assert!(log
        .lines()
        .all(|line| line.starts_with("writer ") && line.ends_with(" end")));
    fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[test]
fn the_log_rotates_before_it_exceeds_its_limit() {
    let path = log_file("rotation");
    let line = format!("{}\n", "x".repeat(99));
    let lines_per_file = MAX_FILE_BYTES / 100;
    for _ in 0..=lines_per_file {
        append_line(&path, &line);
    }
    let rotated = fs::metadata(path.with_extension("log.1")).unwrap().len();
    assert_eq!(rotated, lines_per_file * 100);
    assert_eq!(fs::metadata(&path).unwrap().len(), 100);
    fs::remove_dir_all(path.parent().unwrap()).unwrap();
}

#[cfg(unix)]
#[test]
fn a_link_in_place_of_the_log_is_not_followed() {
    let path = log_file("link");
    let directory = path.parent().unwrap();
    let target = directory.join("target");
    fs::write(&target, "untouched").unwrap();
    std::os::unix::fs::symlink(&target, &path).unwrap();
    append_line(&path, "line\n");
    assert_eq!(fs::read_to_string(&target).unwrap(), "untouched");
    fs::remove_dir_all(directory).unwrap();
}
