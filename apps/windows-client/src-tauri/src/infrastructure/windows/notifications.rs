//! Windows registry-backed, add-only update notifications.

use crate::error::Error;
use std::collections::BTreeSet;

#[cfg(windows)]
use super::task_protocol;

/// Keeps the registry value bounded. Current keys always stay, earlier ones only up to here.
const MAX_REMEMBERED_KEYS: usize = 500;

pub fn notify_updates(keys: &[String]) -> Result<(), Error> {
    let current = normalized_update_keys(keys);
    let seen = read_notification_keys().unwrap_or_default();
    // Show first, then remember: a failed toast must be retried on the next run.
    if current.iter().any(|key| !seen.contains(key)) {
        show_update_toast(current.len() as u32)?;
    }
    persist_notification_keys(&remembered_update_keys(&seen, &current))
}

pub fn clear_state() -> Result<(), Error> {
    clear_notification_state()
}

fn normalized_update_keys(keys: &[String]) -> BTreeSet<String> {
    keys.iter().filter(|key| !key.is_empty()).cloned().collect()
}

/// Current keys first, then earlier ones: an update that is missing for one check is not
/// announced again when it returns.
fn remembered_update_keys(seen: &[String], current: &BTreeSet<String>) -> Vec<String> {
    current
        .iter()
        .chain(seen.iter().filter(|key| !current.contains(*key)))
        .take(MAX_REMEMBERED_KEYS.max(current.len()))
        .cloned()
        .collect()
}

#[cfg(any(windows, test))]
fn toast_detail(count: u32, german: bool) -> String {
    match (count, german) {
        (1, true) => "1 freigegebenes Update kann installiert werden.".into(),
        (_, true) => format!("{count} freigegebene Updates können installiert werden."),
        (1, false) => "1 approved update is ready to install.".into(),
        (_, false) => format!("{count} approved updates are ready to install."),
    }
}

#[cfg(windows)]
fn show_update_toast(count: u32) -> Result<(), Error> {
    use windows::{
        core::HSTRING,
        Data::Xml::Dom::XmlDocument,
        UI::Notifications::{ToastNotification, ToastNotificationManager},
    };
    let german = windows_locale_is_german();
    let title = if german {
        "App-Updates verfügbar"
    } else {
        "App updates available"
    };
    let detail = toast_detail(count, german);
    let action = if german {
        "Updates anzeigen"
    } else {
        "View updates"
    };
    let xml = format!(
        r#"<toast launch="relution-appport://updates" activationType="protocol"><visual><binding template="ToastGeneric"><text>{title}</text><text>{detail}</text></binding></visual><actions><action content="{action}" arguments="relution-appport://updates" activationType="protocol"/></actions></toast>"#
    );
    let document = XmlDocument::new().map_err(|_| Error::unknown("toast document unavailable"))?;
    document
        .LoadXml(&HSTRING::from(xml))
        .map_err(|_| Error::unknown("toast content is invalid"))?;
    let toast = ToastNotification::CreateToastNotification(&document)
        .map_err(|_| Error::unknown("toast could not be created"))?;
    let notifier =
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from("com.relution.appport"))
            .map_err(|_| Error::unknown("toast notifier unavailable"))?;
    notifier
        .Show(&toast)
        .map_err(|_| Error::unknown("toast could not be displayed"))
}

#[cfg(not(windows))]
fn show_update_toast(count: u32) -> Result<(), Error> {
    crate::infrastructure::logging::write(format!(
        "toast suppressed on unsupported platform: {count}"
    ));
    Ok(())
}

#[cfg(windows)]
fn windows_locale_is_german() -> bool {
    sys_locale::get_locale()
        .map(|locale| locale.to_ascii_lowercase().starts_with("de"))
        .unwrap_or(false)
}

#[cfg(windows)]
const APPPORT_KEY: &str = r"Software\Relution\Appport";
#[cfg(windows)]
const UPDATE_KEYS_VALUE: &str = "UpdateNotificationKeys";

#[cfg(windows)]
fn read_notification_keys() -> Option<Vec<String>> {
    let value = task_protocol::read_registry_string(APPPORT_KEY, UPDATE_KEYS_VALUE)?;
    serde_json::from_str(&value).ok()
}

#[cfg(not(windows))]
fn read_notification_keys() -> Option<Vec<String>> {
    None
}

#[cfg(windows)]
fn persist_notification_keys(keys: &[String]) -> Result<(), Error> {
    let value = serde_json::to_string(keys)
        .map_err(|_| Error::unknown("notification state could not be saved"))?;
    task_protocol::write_registry_string(APPPORT_KEY, Some(UPDATE_KEYS_VALUE), &value)
        .map_err(|_| Error::unknown("notification state could not be saved"))
}

#[cfg(not(windows))]
fn persist_notification_keys(_: &[String]) -> Result<(), Error> {
    Ok(())
}

#[cfg(windows)]
fn clear_notification_state() -> Result<(), Error> {
    // Nothing stored yet (before the first background check) also counts as cleared.
    task_protocol::delete_registry_value(APPPORT_KEY, UPDATE_KEYS_VALUE)
        .map_err(|_| Error::unknown("notification state could not be cleared"))
}

#[cfg(not(windows))]
fn clear_notification_state() -> Result<(), Error> {
    Ok(())
}

#[cfg(windows)]
pub fn qualification_notification_self_check() -> Result<(), Error> {
    let path = format!(
        r"Software\Relution\AppportQualificationSelfCheck-{}",
        std::process::id()
    );
    let value = serde_json::to_string(&["qualification@1"])
        .map_err(|_| Error::unknown("qualification notification value invalid"))?;
    let result = task_protocol::write_registry_string(&path, Some(UPDATE_KEYS_VALUE), &value)
        .map_err(|_| Error::unknown("qualification notification write failed"))
        .and_then(|_| {
            task_protocol::read_registry_string(&path, UPDATE_KEYS_VALUE)
                .filter(|stored| stored.contains("qualification@1"))
                .map(|_| ())
                .ok_or_else(|| Error::unknown("qualification notification state missing"))
        });
    let cleanup = task_protocol::delete_registry_key(&path)
        .then_some(())
        .ok_or_else(|| Error::unknown("qualification notification cleanup failed"));
    let absent = (!task_protocol::registry_key_exists(&path))
        .then_some(())
        .ok_or_else(|| Error::unknown("qualification notification key remains"));
    result.and(cleanup).and(absent)
}

#[cfg(not(windows))]
pub fn qualification_notification_self_check() -> Result<(), Error> {
    Err(Error::unknown(
        "Windows notification registry is unavailable",
    ))
}

#[cfg(test)]
mod tests {
    use super::{
        normalized_update_keys, remembered_update_keys, toast_detail, MAX_REMEMBERED_KEYS,
    };

    fn keys(values: &[&str]) -> Vec<String> {
        values.iter().map(|value| (*value).to_owned()).collect()
    }

    #[test]
    fn a_key_that_is_missing_for_one_check_stays_remembered() {
        let first = normalized_update_keys(&keys(&["firefox@129", "", "vscode@1"]));
        let seen = remembered_update_keys(&[], &first);
        assert_eq!(seen, keys(&["firefox@129", "vscode@1"]));
        let withdrawn = normalized_update_keys(&keys(&["vscode@1"]));
        let seen = remembered_update_keys(&seen, &withdrawn);
        assert_eq!(seen, keys(&["vscode@1", "firefox@129"]));
    }

    #[test]
    fn remembered_keys_are_bounded_but_never_lose_a_current_one() {
        let many = |prefix: &str, count: usize| {
            (0..count)
                .map(|index| format!("{prefix}{index}"))
                .collect::<Vec<_>>()
        };
        let current = normalized_update_keys(&many("current", 10));
        let remembered = remembered_update_keys(&many("old", MAX_REMEMBERED_KEYS), &current);
        assert_eq!(remembered.len(), MAX_REMEMBERED_KEYS);
        assert!(current.iter().all(|key| remembered.contains(key)));
        let current = normalized_update_keys(&many("current", MAX_REMEMBERED_KEYS + 1));
        assert_eq!(remembered_update_keys(&[], &current).len(), current.len());
    }

    #[test]
    fn one_update_is_announced_in_the_singular() {
        assert_eq!(
            toast_detail(1, false),
            "1 approved update is ready to install."
        );
        assert_eq!(
            toast_detail(2, false),
            "2 approved updates are ready to install."
        );
        assert_eq!(
            toast_detail(1, true),
            "1 freigegebenes Update kann installiert werden."
        );
        assert_eq!(
            toast_detail(2, true),
            "2 freigegebene Updates können installiert werden."
        );
    }
}
