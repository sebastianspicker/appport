//! Local launch-mode and protocol argument interface.

pub enum LaunchMode {
    Foreground,
    BackgroundCheck,
    QualificationSelfCheck,
}

pub fn launch_mode(args: &[String]) -> LaunchMode {
    if args
        .iter()
        .skip(1)
        .any(|argument| argument == "--qualification-self-check")
    {
        LaunchMode::QualificationSelfCheck
    } else if args
        .iter()
        .skip(1)
        .any(|argument| argument == "--background-check")
    {
        LaunchMode::BackgroundCheck
    } else {
        LaunchMode::Foreground
    }
}

pub fn opens_updates(args: &[String]) -> bool {
    args.iter()
        .skip(1)
        .any(|argument| argument == "--updates" || is_updates_link(argument))
}

/// Windows may add a slash when it opens the link of a notification.
fn is_updates_link(argument: &str) -> bool {
    argument
        .strip_suffix('/')
        .unwrap_or(argument)
        .eq_ignore_ascii_case("relution-appport://updates")
}

/// The content security policy does not cover navigation, so without this check a script in the
/// window could send data out by leaving the page.
pub fn allows_navigation(url: &url::Url) -> bool {
    let origin = url.origin().ascii_serialization();
    origin == APP_ORIGIN || cfg!(debug_assertions) && origin == DEV_ORIGIN
}

/// Where Tauri serves the embedded frontend on Windows.
const APP_ORIGIN: &str = "http://tauri.localhost";
/// `build.devUrl` in `tauri.conf.json`.
const DEV_ORIGIN: &str = "http://127.0.0.1:1420";

/// The launch arguments. One that is not valid Unicode matches no switch instead of ending the
/// process without a trace.
#[cfg(windows)]
pub fn launch_arguments() -> Vec<String> {
    std::env::args_os()
        .map(|argument| argument.to_string_lossy().into_owned())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{allows_navigation, launch_mode, opens_updates, LaunchMode, DEV_ORIGIN};

    #[test]
    fn the_window_can_only_navigate_within_the_application() {
        let allowed = |url: &str| allows_navigation(&url::Url::parse(url).unwrap());
        assert!(allowed("http://tauri.localhost/"));
        assert!(allowed("http://tauri.localhost/index.html#updates"));
        assert_eq!(allowed("http://127.0.0.1:1420/"), cfg!(debug_assertions));
        for url in [
            "https://attacker.example/?t=token",
            "http://tauri.localhost.attacker.example/",
            "http://tauri.localhost:8080/",
            "http://user@attacker.example/http://tauri.localhost/",
            "https://tauri.localhost/",
            "http://127.0.0.1:1421/",
            "file:///C:/Windows/win.ini",
            "data:text/html,hello",
            "about:blank",
        ] {
            assert!(!allowed(url), "{url}");
        }
    }

    fn tauri_configuration() -> serde_json::Value {
        serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap()
    }

    /// The font license requires its text with every copy of the fonts.
    #[test]
    fn the_installer_carries_the_font_license() {
        let resources = &tauri_configuration()["bundle"]["resources"];
        assert_eq!(
            resources["../src/ui/fonts/atkinson-hyperlegible-OFL.txt"],
            "licenses/atkinson-hyperlegible-OFL.txt"
        );
    }

    #[test]
    fn the_development_origin_matches_the_tauri_configuration() {
        let config = tauri_configuration();
        assert_eq!(config["build"]["devUrl"], DEV_ORIGIN);
        assert!(config["app"]["windows"][0]["useHttpsScheme"].is_null());
    }

    #[test]
    fn only_exact_background_switch_selects_background_mode() {
        let arguments = vec!["app".into(), "--background-check".into()];
        assert!(matches!(
            launch_mode(&arguments),
            LaunchMode::BackgroundCheck
        ));
        assert!(matches!(
            launch_mode(&["app".into(), "--background-check=yes".into()]),
            LaunchMode::Foreground
        ));
    }

    #[test]
    fn only_exact_self_check_switch_selects_qualification_mode() {
        assert!(matches!(
            launch_mode(&["app".into(), "--qualification-self-check".into()]),
            LaunchMode::QualificationSelfCheck
        ));
        assert!(matches!(
            launch_mode(&["app".into(), "--qualification-self-check=yes".into()]),
            LaunchMode::Foreground
        ));
    }

    #[test]
    fn recognizes_updates_activation() {
        for link in [
            "relution-appport://updates",
            "relution-appport://updates/",
            "Relution-Appport://Updates/",
        ] {
            assert!(opens_updates(&["app".into(), link.into()]), "{link}");
        }
        for other in [
            "--background-check",
            "relution-appport://updates/other",
            "relution-appport://",
        ] {
            assert!(!opens_updates(&["app".into(), other.into()]), "{other}");
        }
    }
}
