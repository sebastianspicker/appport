//! Hardened Windows known-folder and system-tool access.

#[cfg(any(windows, test))]
use crate::error::Error;
#[cfg(windows)]
use std::{
    ffi::OsString,
    os::windows::{ffi::OsStringExt, fs::MetadataExt},
    path::{Component, Prefix},
};

#[cfg(any(windows, test))]
use std::path::PathBuf;

#[cfg(windows)]
use windows::Win32::System::SystemInformation::GetSystemDirectoryW;

#[cfg(windows)]
pub(crate) fn local_app_data() -> Result<PathBuf, Error> {
    use windows::Win32::{
        System::Com::CoTaskMemFree,
        UI::Shell::{FOLDERID_LocalAppData, SHGetKnownFolderPath, KF_FLAG_DEFAULT},
    };

    // SAFETY: SHGetKnownFolderPath allocates a null-terminated path for the
    // current user. It is copied before being released with CoTaskMemFree.
    let allocated = unsafe { SHGetKnownFolderPath(&FOLDERID_LocalAppData, KF_FLAG_DEFAULT, None) }
        .map_err(|_| Error::unknown("Windows local application data is unavailable"))?;
    let path = PathBuf::from(OsString::from_wide(unsafe { allocated.as_wide() }));
    unsafe { CoTaskMemFree(Some(allocated.as_ptr().cast())) };
    validate_local_app_data(path)
}

#[cfg(windows)]
pub(crate) fn appport_local_data_directory() -> Result<PathBuf, Error> {
    let base = local_app_data()?;
    let relution = create_non_reparse_directory(&base, "Relution")?;
    create_non_reparse_directory(&relution, "Appport")
}

#[cfg(windows)]
pub(crate) fn open_https_url(url: &str) -> Result<(), Error> {
    shell_open(std::ffi::OsStr::new(url))
}

/// Opens a folder in Explorer. The caller has validated the path.
#[cfg(windows)]
pub(crate) fn open_folder(folder: &std::path::Path) -> Result<(), Error> {
    shell_open(folder.as_os_str())
}

#[cfg(windows)]
fn shell_open(target: &std::ffi::OsStr) -> Result<(), Error> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{
        core::{w, PCWSTR},
        Win32::UI::{Shell::ShellExecuteW, WindowsAndMessaging::SW_SHOWNORMAL},
    };
    let target = target.encode_wide().chain(Some(0)).collect::<Vec<_>>();
    // SAFETY: both strings are null-terminated UTF-16 that lives for the duration of this
    // synchronous shell call. No parameters or working directory are supplied.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(target.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if result.0 as isize > 32 {
        Ok(())
    } else {
        Err(Error::unknown(
            "the Windows shell could not open the target",
        ))
    }
}

#[cfg(windows)]
fn validate_local_app_data(path: PathBuf) -> Result<PathBuf, Error> {
    let is_local_absolute = matches!(
        path.components().next(),
        Some(Component::Prefix(prefix)) if matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    );
    if !is_local_absolute || !path.is_absolute() {
        return Err(Error::unknown(
            "Windows local application data is not a local path",
        ));
    }
    let metadata = std::fs::symlink_metadata(&path)
        .map_err(|_| Error::unknown("Windows local application data is unavailable"))?;
    if !metadata.is_dir() || metadata.file_attributes() & 0x400 != 0 {
        return Err(Error::unknown(
            "Windows local application data is redirected",
        ));
    }
    Ok(path)
}

#[cfg(windows)]
fn create_non_reparse_directory(parent: &std::path::Path, name: &str) -> Result<PathBuf, Error> {
    if !valid_appport_directory_component(name) {
        return Err(Error::unknown("Windows application data path is invalid"));
    }
    let path = parent.join(name);
    match std::fs::create_dir(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {}
        Err(_) => {
            return Err(Error::unknown(
                "Windows application data directory is unavailable",
            ))
        }
    }
    let metadata = std::fs::symlink_metadata(&path)
        .map_err(|_| Error::unknown("Windows application data directory is unavailable"))?;
    if !metadata.is_dir()
        || metadata.file_type().is_symlink()
        || metadata.file_attributes() & 0x400 != 0
    {
        return Err(Error::unknown(
            "Windows application data directory is redirected",
        ));
    }
    Ok(path)
}

#[cfg(any(windows, test))]
fn valid_appport_directory_component(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
}

#[cfg(windows)]
pub(crate) fn command(tool: &str) -> Result<std::process::Command, Error> {
    let system_directory = system_directory()?;
    command_in(&system_directory, tool)
}

#[cfg(windows)]
fn system_directory() -> Result<PathBuf, Error> {
    let mut capacity = 260usize;
    loop {
        let mut buffer = vec![0; capacity];
        // SAFETY: buffer is a valid writable UTF-16 slice.
        let length = unsafe { GetSystemDirectoryW(Some(&mut buffer)) } as usize;
        if length == 0 {
            return Err(Error::unknown("Windows System32 directory is unavailable"));
        }
        if length < capacity {
            buffer.truncate(length);
            return validated_system_directory(PathBuf::from(OsString::from_wide(&buffer)));
        }
        capacity = length.saturating_add(1);
    }
}

#[cfg(any(windows, test))]
fn validated_system_directory(system_directory: PathBuf) -> Result<PathBuf, Error> {
    if !system_directory.is_absolute() {
        return Err(Error::unknown("Windows System32 directory is not absolute"));
    }
    Ok(system_directory)
}

#[cfg(any(windows, test))]
fn command_in(
    system_directory: &std::path::Path,
    tool: &str,
) -> Result<std::process::Command, Error> {
    if tool != "schtasks.exe" {
        return Err(Error::unknown(
            "requested Windows system tool is not allowlisted",
        ));
    }
    let system_directory = validated_system_directory(system_directory.to_path_buf())?;
    let program = system_directory.join(tool);
    if !program.is_absolute() {
        return Err(Error::unknown(
            "requested Windows system tool path is not absolute",
        ));
    }
    let mut command = std::process::Command::new(program);
    command.current_dir(system_directory);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // A console program would otherwise flash a terminal window over the client.
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    Ok(command)
}

#[cfg(test)]
mod tests {
    use super::{command_in, valid_appport_directory_component, validated_system_directory};
    use std::path::PathBuf;

    #[test]
    fn command_uses_system32_instead_of_hostile_path_or_current_directory() {
        let base = std::env::current_dir().unwrap();
        let system32 = base.join("trusted").join("System32");
        let hostile_directory = base.join("attacker");
        let mut command = command_in(&system32, "schtasks.exe").unwrap();
        command.env("PATH", &hostile_directory);

        assert_eq!(
            command.get_program(),
            system32.join("schtasks.exe").as_os_str()
        );
        assert_eq!(command.get_current_dir(), Some(system32.as_path()));
        assert_ne!(
            command.get_program(),
            hostile_directory.join("schtasks.exe").as_os_str()
        );
    }

    #[test]
    fn command_rejects_nonabsolute_resolver_output_and_unknown_tools() {
        assert!(validated_system_directory(PathBuf::from("System32")).is_err());

        let system32 = std::env::current_dir()
            .unwrap()
            .join("trusted")
            .join("System32");

        for tool in ["cmd.exe", "explorer.exe", "whoami.exe"] {
            assert!(command_in(&system32, tool).is_err(), "{tool}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn the_allowlisted_tool_exists() {
        let command = super::command("schtasks.exe").unwrap();
        assert!(std::path::Path::new(command.get_program()).is_file());
    }

    #[test]
    fn appport_directory_components_cannot_escape_the_known_folder() {
        assert!(valid_appport_directory_component("Relution"));
        assert!(valid_appport_directory_component("Appport"));
        assert!(!valid_appport_directory_component("."));
        assert!(!valid_appport_directory_component(".."));
        assert!(!valid_appport_directory_component("nested/path"));
        assert!(!valid_appport_directory_component("nested\\path"));
    }
}
