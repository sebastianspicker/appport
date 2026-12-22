//! The proxy that the current user has set by hand in the Windows settings.

use url::Url;

#[derive(Default)]
struct ProxySettings {
    enabled: bool,
    /// `host:port`, or entries per protocol such as `http=host:port;https=host:port`. An entry
    /// without a protocol serves the protocols that are not named.
    server: String,
    /// Hosts to reach directly, such as `*.example.com;<local>`.
    bypass: String,
}

/// The setting is read again for every new connection, because it can change while the client
/// is running. `None` if the environment names a proxy: reqwest then uses that one itself.
pub(crate) fn from_settings() -> Option<reqwest::Proxy> {
    let in_environment = ["HTTPS_PROXY", "https_proxy", "ALL_PROXY", "all_proxy"]
        .into_iter()
        .any(|name| std::env::var_os(name).is_some_and(|value| !value.is_empty()));
    (!in_environment).then(|| reqwest::Proxy::custom(|url| https_proxy(url, &settings())))
}

fn https_proxy(url: &Url, settings: &ProxySettings) -> Option<Url> {
    if url.scheme() != "https" || !settings.enabled || is_bypassed(url, &settings.bypass) {
        return None;
    }
    let (named, general): (Vec<_>, Vec<_>) = settings
        .server
        .split([';', ' '])
        .filter(|entry| !entry.is_empty())
        .partition(|entry| entry.contains('='));
    let address = named
        .iter()
        .filter_map(|entry| entry.split_once('='))
        .find(|(protocol, _)| protocol.eq_ignore_ascii_case("https"))
        .map(|(_, address)| address)
        .or_else(|| general.first().copied())?;
    let proxy = if address.contains("://") {
        Url::parse(address)
    } else {
        Url::parse(&format!("http://{address}"))
    };
    proxy
        .ok()
        .filter(|proxy| matches!(proxy.scheme(), "http" | "https"))
}

fn is_bypassed(url: &Url, bypass: &str) -> bool {
    let host = url.host_str().unwrap_or_default();
    let port = url.port_or_known_default().unwrap_or_default();
    bypass
        .split([';', ' '])
        .filter(|entry| !entry.is_empty())
        .any(|entry| {
            let entry = entry.to_ascii_lowercase();
            let pattern = match entry.split_once("://") {
                Some(("https", pattern)) => pattern,
                Some(_) => return false,
                None => &entry,
            };
            (pattern == "<local>" && !host.contains('.'))
                || matches_pattern(pattern, host)
                || matches_pattern(pattern, &format!("{host}:{port}"))
        })
}

/// `*` stands for any text, also none.
fn matches_pattern(pattern: &str, value: &str) -> bool {
    let Some((start, others)) = pattern.split_once('*') else {
        return pattern == value;
    };
    let (middle, end) = others.rsplit_once('*').unwrap_or(("", others));
    let Some(mut rest) = value
        .strip_prefix(start)
        .and_then(|rest| rest.strip_suffix(end))
    else {
        return false;
    };
    middle.split('*').all(|part| {
        let Some(at) = rest.find(part) else {
            return false;
        };
        rest = &rest[at + part.len()..];
        true
    })
}

#[cfg(windows)]
fn settings() -> ProxySettings {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
        .map(|key| ProxySettings {
            enabled: key.get_value::<u32, _>("ProxyEnable").unwrap_or(0) != 0,
            server: key.get_value("ProxyServer").unwrap_or_default(),
            bypass: key.get_value("ProxyOverride").unwrap_or_default(),
        })
        .unwrap_or_default()
}

#[cfg(not(windows))]
fn settings() -> ProxySettings {
    ProxySettings::default()
}

#[cfg(test)]
mod tests {
    use super::{https_proxy, ProxySettings};
    use url::Url;

    fn proxy(url: &str, server: &str, bypass: &str) -> Option<String> {
        let settings = ProxySettings {
            enabled: true,
            server: server.into(),
            bypass: bypass.into(),
        };
        https_proxy(&Url::parse(url).unwrap(), &settings).map(String::from)
    }

    #[test]
    fn the_https_entry_of_the_windows_setting_is_used() {
        for (server, expected) in [
            ("proxy.test:8080", Some("http://proxy.test:8080/")),
            ("http://proxy.test:8080", Some("http://proxy.test:8080/")),
            (
                "http=web.test:80;https=tls.test:8443",
                Some("http://tls.test:8443/"),
            ),
            (
                "http=web.test:80 HTTPS=tls.test:8443",
                Some("http://tls.test:8443/"),
            ),
            (
                "ftp=files.test:21;proxy.test:8080",
                Some("http://proxy.test:8080/"),
            ),
            (
                "proxy.test:8080 other.test:80",
                Some("http://proxy.test:8080/"),
            ),
            ("http=web.test:80", None),
            ("socks=127.0.0.1:1080", None),
            ("socks://127.0.0.1:1080", None),
            ("", None),
        ] {
            let found = proxy("https://mdm.example.com", server, "");
            assert_eq!(found.as_deref(), expected, "{server}");
        }
        let off = ProxySettings {
            server: "proxy.test:8080".into(),
            ..ProxySettings::default()
        };
        let url = Url::parse("https://mdm.example.com").unwrap();
        assert_eq!(https_proxy(&url, &off), None);
    }

    #[test]
    fn only_https_outside_the_exception_list_goes_through_the_proxy() {
        let direct = |url, bypass| proxy(url, "proxy.test:8080", bypass).is_none();
        assert!(direct("http://127.0.0.1:4000", ""));
        for bypass in [
            "*.example.com",
            "other.test;MDM.example.com",
            "https://mdm.example.com",
            "mdm.example.com:443",
            "mdm.*.com",
            "*exam*le*",
            "*",
        ] {
            assert!(direct("https://mdm.example.com", bypass), "{bypass}");
        }
        for bypass in [
            "",
            ";",
            "<local>",
            "example.com",
            "mdm.example.com:8443",
            "http://mdm.example.com",
            "*.example.com.test",
            "mdm.*.mdm.example.com",
        ] {
            assert!(!direct("https://mdm.example.com", bypass), "{bypass}");
        }
        assert!(direct("https://mdm", "<local>"));
    }
}
