//! Support-detail and privacy-bounded bundle workflows.

use crate::{
    application::catalog::CatalogService,
    domain::support::SupportDetails,
    error::{Error, ErrorKind},
    infrastructure::{
        local, logging,
        windows::{platform, support, support_collectors},
    },
};
use std::sync::Arc;

pub(crate) enum SupportWorkflowError {
    Client(Error),
    Support(support::SupportError),
}

pub(crate) struct SupportService {
    catalog: Arc<CatalogService>,
}

impl SupportService {
    pub(crate) fn new(catalog: Arc<CatalogService>) -> Self {
        Self { catalog }
    }

    pub(crate) async fn details(
        &self,
        token: &str,
        username: &str,
        user_uuid: &str,
        generation: u64,
    ) -> Result<SupportDetails, Error> {
        let (details, _) = self
            .collect_details(token, username, user_uuid, generation)
            .await?;
        Ok(details)
    }

    pub(crate) async fn prepare_bundle(
        &self,
        token: &str,
        username: &str,
        user_uuid: &str,
        generation: u64,
    ) -> Result<support::SupportBundleRequest, SupportWorkflowError> {
        let (details, collector_warnings) = self
            .collect_details(token, username, user_uuid, generation)
            .await
            .map_err(SupportWorkflowError::Client)?;
        let catalog_summary = support::SupportCatalogSummary {
            assigned_eligible_count: details.assigned_eligible_count,
            available_count: details.available_count,
            update_count: details.update_count,
        };
        let (client_log, client_log_1) = logging::support_log_paths();
        Ok(support::SupportBundleRequest {
            consent: true,
            created_at: local::epoch().to_string(),
            details,
            catalog_summary,
            network_summary: tokio::task::spawn_blocking(
                support_collectors::collect_network_summary,
            )
            .await
            .map_err(|_| SupportWorkflowError::Support(support::SupportError::AssemblyFailed))?,
            collector_warnings,
            client_log,
            client_log_1,
        })
    }

    async fn collect_details(
        &self,
        token: &str,
        username: &str,
        user_uuid: &str,
        generation: u64,
    ) -> Result<(SupportDetails, Vec<String>), Error> {
        let mut warnings = Vec::new();
        let locale = platform::current_locale();
        let bootstrap = match self
            .catalog
            .bootstrap(token, username, user_uuid, generation, &locale)
            .await
        {
            Ok(bootstrap) => Some(bootstrap),
            Err(error) if error.kind() == ErrorKind::SessionExpired => return Err(error),
            // The log is needed most when the catalog fails. Its reason goes into that log.
            Err(error) => {
                logging::write(format!("support without a catalog: {}", error.log_text()));
                warnings.push("catalog_unavailable".into());
                None
            }
        };
        let platform = tokio::task::spawn_blocking(support_collectors::collect_platform_data)
            .await
            .map_err(|_| Error::support("platform details collection failed"))?;
        warnings.extend(platform.warnings);
        let bootstrap = bootstrap.as_ref();
        Ok((
            SupportDetails {
                app_version: env!("CARGO_PKG_VERSION").into(),
                source_revision: option_env!("APPPORT_SOURCE_REVISION")
                    .unwrap_or("unavailable")
                    .into(),
                username: username.into(),
                device_name: bootstrap.map(|value| value.device.name.clone()),
                device_status: bootstrap.map(|value| value.device.status.clone()),
                windows_display: platform.windows_display,
                manufacturer: platform.manufacturer,
                model: platform.model,
                smbios_serial: platform.smbios_serial,
                // The qualification tenant has not yet supplied a fixture that confirms
                // the last-connection and last-IP response field names. Do not infer
                // either value from local network interfaces.
                matched_relution_last_ip: None,
                matched_relution_last_connection_at: None,
                assigned_eligible_count: bootstrap.map(|value| value.assigned_eligible_count),
                available_count: bootstrap.map(|value| value.available_count),
                update_count: bootstrap.map(|value| value.update_keys.len() as u32),
            },
            warnings,
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::SupportService;
    use crate::application::{
        catalog::CatalogService,
        test_support::{client, run},
    };
    use std::sync::Arc;

    #[test]
    fn a_bundle_can_be_prepared_while_the_catalog_is_unavailable() {
        // Neither a device nor a server is available here.
        let base = url::Url::parse("http://127.0.0.1:9/").unwrap();
        let service = SupportService::new(Arc::new(CatalogService::new(client(base, false))));
        let Ok(request) = run(service.prepare_bundle("token", "user", "uuid", 1)) else {
            panic!("the bundle needs no catalog");
        };
        assert_eq!(request.details.device_name, None);
        assert_eq!(request.catalog_summary.available_count, None);
        assert!(request
            .collector_warnings
            .contains(&"catalog_unavailable".to_owned()));
    }
}
