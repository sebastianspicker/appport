//! Synthetic Relution responses and journal sandboxing shared by action and admission tests.

use super::{actions::ActionService, catalog::CatalogService, test_support::Response};
use crate::{domain::device::DeviceEvidence, infrastructure::relution::RelutionClient};
use std::{
    ffi::OsString,
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{SystemTime, UNIX_EPOCH},
};

pub(crate) const ASSIGNED_DEVICE: &str = r#"{"results":[{"uuid":"device","deviceId":"device-evidence","name":"Device","status":"COMPLIANT","platform":"WINDOWS","userUuid":"user","organizationUuid":"tenant","serialNumber":null}]}"#;
pub(crate) const CATALOG: &str = r#"{"results":[{"uuid":"app","name":"App","defaultName":null,"description":null,"developerInformation":null,"subType":"WINGET","platforms":["WINDOWS"],"versions":{"RELEASE":{"uuid":"version","versionName":"2"}},"icon":"icon","internalName":"app.package"}]}"#;
pub(crate) const GROUPS: &str = r#"{"groups":[]}"#;
pub(crate) const EMPTY_INVENTORY: &str = r#"{"results":[]}"#;
pub(crate) const DIRECT_PERMISSION: &str =
    r#"{"results":[{"read":true,"userGroupInfo":{"uuid":"user","type":"USER"}}]}"#;

pub(crate) fn catalog_response(request: &str, permission: &'static str) -> Option<Response> {
    if request.contains("/api/management/v2/devices/baseInfo/query") {
        return Some(Response::json(200, ASSIGNED_DEVICE));
    }
    if request.contains("/api/management/v1/content/apps/baseInfo") {
        return Some(Response::json(200, CATALOG));
    }
    if request.contains("/api/management/v1/security/users/user/groups") {
        return Some(Response::json(200, GROUPS));
    }
    if request.contains("/api/management/v2/devices/device/installedApps/baseInfo/query") {
        return Some(Response::json(200, EMPTY_INVENTORY));
    }
    if request.contains("/api/management/v1/content/apps/app/permissions/RELEASE") {
        return Some(Response::json(200, permission));
    }
    None
}

pub(crate) fn service_with_test_evidence(
    client: Arc<RelutionClient>,
) -> (ActionService, Arc<CatalogService>) {
    let catalog = Arc::new(CatalogService::with_test_device_evidence(
        Arc::clone(&client),
        DeviceEvidence {
            version: 1,
            ent_dmid: Some("device-evidence".into()),
            smbios_uuid: None,
            bios_serial: None,
            hostname: "Device".into(),
        },
    ));
    (ActionService::new(client, Arc::clone(&catalog)), catalog)
}

static JOURNAL_ENVIRONMENT: Mutex<()> = Mutex::new(());

pub(crate) fn journal_environment() -> std::sync::MutexGuard<'static, ()> {
    JOURNAL_ENVIRONMENT
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) struct JournalSandbox {
    previous: Option<OsString>,
    directory: PathBuf,
}

impl JournalSandbox {
    pub(crate) fn new() -> Self {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock")
            .as_nanos();
        let directory = std::env::temp_dir().join(format!("appport-actions-{nonce}"));
        let previous = std::env::var_os("LOCALAPPDATA");
        std::env::set_var("LOCALAPPDATA", &directory);
        Self {
            previous,
            directory,
        }
    }
}

impl Drop for JournalSandbox {
    fn drop(&mut self) {
        match self.previous.as_ref() {
            Some(value) => std::env::set_var("LOCALAPPDATA", value),
            None => std::env::remove_var("LOCALAPPDATA"),
        }
        let _ = std::fs::remove_dir_all(&self.directory);
    }
}
