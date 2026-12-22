//! Background catalog refresh and update notification workflow.

use crate::{
    application::{catalog::CatalogService, session::SessionCoordinator},
    error::Error,
    infrastructure::windows::{notifications, platform},
};
use std::sync::Arc;

/// Loads the stored session, refreshes its catalog, and publishes only new updates.
pub(crate) fn run_background_check(catalog: Arc<CatalogService>) -> Result<(), Error> {
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .map_err(|_| Error::unknown("background runtime unavailable"))?;
    let credential =
        stored_credential().ok_or_else(|| Error::session_expired("no stored session"))?;
    let updates = runtime
        .block_on(async {
            catalog
                .bootstrap(
                    &credential.0,
                    &credential.1,
                    &credential.2,
                    SINGLE_GENERATION,
                    &platform::current_locale(),
                )
                .await
        })?
        .update_keys;
    publish_for(&credential, stored_credential(), || {
        notifications::notify_updates(&updates)
    })
}

/// This process loads one catalog and never changes its session.
const SINGLE_GENERATION: u64 = 0;

type StoredCredential = (String, String, String);

fn stored_credential() -> Option<StoredCredential> {
    SessionCoordinator::load()
        .credential_with_generation()
        .map(|(token, username, user_uuid, _)| (token, username, user_uuid))
}

/// Signing out deletes the task but does not stop a check that already runs. Its result then
/// belongs to nobody and must not be shown or remembered.
fn publish_for(
    started_with: &StoredCredential,
    stored_now: Option<StoredCredential>,
    publish: impl FnOnce() -> Result<(), Error>,
) -> Result<(), Error> {
    if stored_now.as_ref() == Some(started_with) {
        publish()
    } else {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{publish_for, StoredCredential};

    fn credential(token: &str) -> StoredCredential {
        (token.into(), "user".into(), "uuid".into())
    }

    #[test]
    fn a_check_publishes_only_for_the_session_it_started_with() {
        let publishes = |stored_now| {
            let mut published = false;
            publish_for(&credential("token"), stored_now, || {
                published = true;
                Ok(())
            })
            .unwrap();
            published
        };
        assert!(publishes(Some(credential("token"))));
        assert!(!publishes(Some(credential("other"))));
        assert!(!publishes(None));
    }
}
