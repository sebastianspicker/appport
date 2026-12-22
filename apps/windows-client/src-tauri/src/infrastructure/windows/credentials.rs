//! Windows Credential Manager persistence for Relution sessions.

use crate::error::Error;

/// Version 1 records did not name their server, so they are not accepted any more.
const RECORD_VERSION: u8 = 2;

/// Windows stores no larger generic credential (`CRED_MAX_CREDENTIAL_BLOB_SIZE`).
const MAX_RECORD_BYTES: usize = 2560;

#[cfg(windows)]
const _: () = assert!(
    MAX_RECORD_BYTES
        == windows::Win32::Security::Credentials::CRED_MAX_CREDENTIAL_BLOB_SIZE as usize
);

#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub(crate) struct CredentialRecord {
    version: u8,
    /// Where the token belongs. A build for another server must never send it there.
    server: String,
    organization_uuid: String,
    access_token: String,
    username: String,
    user_uuid: String,
}

impl CredentialRecord {
    pub(crate) fn new(
        access_token: String,
        username: String,
        user_uuid: String,
    ) -> Result<Self, Error> {
        if access_token.is_empty() || username.is_empty() || user_uuid.is_empty() {
            return Err(Error::unknown("invalid Relution credential"));
        }
        let record = Self {
            version: RECORD_VERSION,
            server: embedded_server().into(),
            organization_uuid: embedded_organization().into(),
            access_token,
            username,
            user_uuid,
        };
        if record.to_bytes()?.len() > MAX_RECORD_BYTES {
            return Err(Error::token_too_long(
                "Windows Credential Manager cannot store this session",
            ));
        }
        Ok(record)
    }

    fn to_bytes(&self) -> Result<Vec<u8>, Error> {
        serde_json::to_vec(self).map_err(|_| Error::unknown("invalid Relution credential"))
    }

    pub(crate) fn snapshot(&self) -> (String, String, String) {
        (
            self.access_token.clone(),
            self.username.clone(),
            self.user_uuid.clone(),
        )
    }

    pub(crate) fn user_uuid(&self) -> &str {
        &self.user_uuid
    }

    pub(crate) fn into_access_token(self) -> String {
        self.access_token
    }
}

fn embedded_server() -> &'static str {
    option_env!("APPPORT_RELUTION_API_BASE_URL").unwrap_or_default()
}

fn embedded_organization() -> &'static str {
    option_env!("APPPORT_RELUTION_ORGANIZATION_UUID").unwrap_or_default()
}

fn migration_result(
    current_bytes: Option<&[u8]>,
    obsolete_present: bool,
) -> (Option<CredentialRecord>, bool) {
    let current = current_bytes
        .and_then(|value| serde_json::from_slice::<CredentialRecord>(value).ok())
        .filter(|value| {
            value.version == RECORD_VERSION
                && value.server == embedded_server()
                && value.organization_uuid == embedded_organization()
                && !value.access_token.is_empty()
                && !value.username.is_empty()
                && !value.user_uuid.is_empty()
        });
    let remove_obsolete = current.is_some() || obsolete_present;
    (current, remove_obsolete)
}

/// # Safety
/// A non-empty `blob` must point to `blob_size` readable bytes for the duration of the call.
#[cfg(any(windows, test))]
unsafe fn credential_blob_bytes(blob: *const u8, blob_size: u32) -> Option<Vec<u8>> {
    let blob_size = blob_size as usize;
    if blob_size == 0 {
        return Some(Vec::new());
    }
    let blob = std::ptr::NonNull::new(blob as *mut u8)?;
    // SAFETY: The caller guarantees that a non-empty CredentialBlob points to
    // CredentialBlobSize readable bytes for the lifetime of this copy.
    Some(unsafe { std::slice::from_raw_parts(blob.as_ptr(), blob_size).to_vec() })
}

#[cfg(windows)]
const TARGET: &str = "Relution/Appport/v1";

#[cfg(windows)]
fn obsolete_target() -> String {
    ["Appport", "Bearer"].join("/")
}

#[cfg(windows)]
fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain(Some(0)).collect()
}

#[cfg(windows)]
struct CredentialGuard(std::ptr::NonNull<windows::Win32::Security::Credentials::CREDENTIALW>);

#[cfg(windows)]
impl CredentialGuard {
    fn new(credential: *mut windows::Win32::Security::Credentials::CREDENTIALW) -> Option<Self> {
        std::ptr::NonNull::new(credential).map(Self)
    }

    fn credential(&self) -> &windows::Win32::Security::Credentials::CREDENTIALW {
        // SAFETY: CredReadW returned this non-null pointer and the guard keeps the
        // allocation alive until after this borrowed credential is no longer used.
        unsafe { self.0.as_ref() }
    }
}

#[cfg(windows)]
impl Drop for CredentialGuard {
    fn drop(&mut self) {
        // SAFETY: CredentialGuard is constructed only from a non-null pointer
        // returned by CredReadW, which must be released with CredFree exactly once.
        unsafe { windows::Win32::Security::Credentials::CredFree(self.0.as_ptr().cast()) };
    }
}

#[cfg(windows)]
fn read(target_name: &str) -> Option<Vec<u8>> {
    use windows::{
        core::PCWSTR,
        Win32::Security::Credentials::{CredReadW, CRED_TYPE_GENERIC},
    };

    // SAFETY: `target` is NUL-terminated and outlives CredReadW. A returned pointer is
    // owned by CredentialGuard, which frees it once, and the blob is copied while it lives.
    unsafe {
        let target = wide(target_name);
        let mut credential = std::ptr::null_mut();
        if CredReadW(
            PCWSTR(target.as_ptr()),
            CRED_TYPE_GENERIC,
            None,
            &mut credential,
        )
        .is_err()
        {
            return None;
        }
        let credential = CredentialGuard::new(credential)?;
        let credential = credential.credential();
        credential_blob_bytes(credential.CredentialBlob, credential.CredentialBlobSize)
    }
}

#[cfg(windows)]
fn write(target_name: &str, mut bytes: Vec<u8>) -> Result<(), Error> {
    use windows::{
        core::PWSTR,
        Win32::Security::Credentials::{
            CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        },
    };

    // SAFETY: `target` and `bytes` outlive CredWriteW, which only reads through the
    // pointers; CredentialBlobSize is the exact length of `bytes`.
    unsafe {
        let target = wide(target_name);
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_ptr() as *mut _),
            CredentialBlobSize: bytes.len() as u32,
            CredentialBlob: bytes.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        CredWriteW(&credential, 0)
            .map_err(|_| Error::unknown("Windows Credential Manager could not save session"))
    }
}

#[cfg(windows)]
fn delete(target_name: &str) -> Result<(), Error> {
    use windows::{
        core::PCWSTR,
        Win32::{
            Foundation::ERROR_NOT_FOUND,
            Security::Credentials::{CredDeleteW, CRED_TYPE_GENERIC},
        },
    };

    // SAFETY: `target` is NUL-terminated and outlives CredDeleteW.
    unsafe {
        let target = wide(target_name);
        match CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) {
            Ok(()) => Ok(()),
            Err(error) if error.code() == windows::core::HRESULT::from_win32(ERROR_NOT_FOUND.0) => {
                Ok(())
            }
            Err(_) => Err(Error::unknown(
                "Windows Credential Manager could not delete session",
            )),
        }
    }
}

#[cfg(windows)]
pub(crate) fn load() -> Option<CredentialRecord> {
    let obsolete_target = obsolete_target();
    let current_bytes = read(TARGET);
    let obsolete_present = read(&obsolete_target).is_some();
    let (current, remove_obsolete) = migration_result(current_bytes.as_deref(), obsolete_present);
    // The unversioned bearer record is deliberately never accepted. Delete it only
    // after the versioned record is available, or when it is the sole obsolete item.
    if remove_obsolete {
        let _ = delete(&obsolete_target);
    }
    // Nobody could sign out of a record that this build does not accept.
    if current.is_none() && current_bytes.is_some() {
        let _ = delete(TARGET);
    }
    current
}

#[cfg(windows)]
pub(crate) fn save(value: &CredentialRecord) -> Result<(), Error> {
    write(TARGET, value.to_bytes()?)
}

#[cfg(windows)]
pub(crate) fn clear() -> Result<(), Error> {
    delete(TARGET)?;
    delete(&obsolete_target())
}

#[cfg(windows)]
pub(crate) fn qualification_credential_self_check() -> Result<(), Error> {
    let target = format!(
        "Relution/Appport/qualification-self-check-{}",
        std::process::id()
    );
    let bytes = br#"{"version":1,"probe":"non-secret"}"#.to_vec();
    let result = write(&target, bytes.clone()).and_then(|_| {
        (read(&target).as_deref() == Some(bytes.as_slice()))
            .then_some(())
            .ok_or_else(|| Error::unknown("qualification credential round-trip failed"))
    });
    let cleanup = delete(&target).and_then(|_| {
        read(&target)
            .is_none()
            .then_some(())
            .ok_or_else(|| Error::unknown("qualification credential remains"))
    });
    result.and(cleanup)
}

#[cfg(not(windows))]
pub(crate) fn load() -> Option<CredentialRecord> {
    None
}

#[cfg(not(windows))]
pub(crate) fn save(_: &CredentialRecord) -> Result<(), Error> {
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn clear() -> Result<(), Error> {
    Ok(())
}

#[cfg(not(windows))]
pub(crate) fn qualification_credential_self_check() -> Result<(), Error> {
    Err(Error::unknown("Windows Credential Manager is unavailable"))
}

#[cfg(test)]
mod record_tests {
    use super::{migration_result, CredentialRecord, MAX_RECORD_BYTES};
    use crate::error::ErrorKind;

    #[test]
    fn a_session_that_windows_cannot_store_is_refused_with_its_own_error() {
        let record =
            |length: usize| CredentialRecord::new("t".repeat(length), "user".into(), "uuid".into());
        let around_the_token = record(1).unwrap().to_bytes().unwrap().len() - 1;
        let longest = MAX_RECORD_BYTES - around_the_token;
        assert_eq!(
            record(longest).unwrap().to_bytes().unwrap().len(),
            MAX_RECORD_BYTES
        );
        assert_eq!(
            record(longest + 1).unwrap_err().kind(),
            ErrorKind::TokenTooLong
        );
    }

    #[test]
    fn a_token_is_accepted_only_for_the_server_and_organization_of_this_build() {
        let record = CredentialRecord::new("token".into(), "user".into(), "uuid".into()).unwrap();
        let accepted = |record: &CredentialRecord| {
            let bytes = serde_json::to_vec(record).unwrap();
            migration_result(Some(&bytes), false).0.is_some()
        };
        assert!(accepted(&record));
        for other in [
            CredentialRecord {
                server: "https://other.example".into(),
                ..record.clone()
            },
            CredentialRecord {
                organization_uuid: "30000000-0000-4000-8000-000000000003".into(),
                ..record.clone()
            },
            CredentialRecord {
                version: 1,
                ..record
            },
        ] {
            assert!(!accepted(&other));
        }
        let earlier =
            br#"{"version":1,"access_token":"token","username":"user","user_uuid":"uuid"}"#;
        assert_eq!(migration_result(Some(earlier), false), (None, false));
    }

    #[test]
    fn credential_manager_migration_never_accepts_the_obsolete_bearer() {
        let current = CredentialRecord::new("token".into(), "user".into(), "uuid".into()).unwrap();
        let bytes = serde_json::to_vec(&current).unwrap();
        assert_eq!(migration_result(Some(&bytes), true), (Some(current), true));
        assert_eq!(migration_result(None, true), (None, true));
        assert_eq!(migration_result(Some(b"not-json"), true), (None, true));
        assert_eq!(migration_result(None, false), (None, false));
    }
}

#[cfg(test)]
mod credential_blob_tests {
    use super::credential_blob_bytes;

    #[test]
    fn credential_blob_reader_accepts_empty_null_blobs_and_rejects_nonempty_null_blobs() {
        // SAFETY: A zero-length blob is never dereferenced.
        assert_eq!(
            unsafe { credential_blob_bytes(std::ptr::null(), 0) },
            Some(vec![])
        );
        // SAFETY: A non-empty null blob is rejected before dereferencing.
        assert_eq!(unsafe { credential_blob_bytes(std::ptr::null(), 1) }, None);
    }

    #[test]
    fn credential_blob_reader_copies_nonempty_blobs() {
        let blob = [1, 2, 3];
        // SAFETY: blob is valid and readable for its full length during the copy.
        assert_eq!(
            unsafe { credential_blob_bytes(blob.as_ptr(), blob.len() as u32) },
            Some(blob.to_vec())
        );
    }
}
