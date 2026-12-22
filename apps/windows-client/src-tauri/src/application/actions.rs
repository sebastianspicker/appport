//! Action application workflow: uncached authorization, durable reservation, and reconciliation.

use crate::{
    application::catalog::CatalogService,
    domain::{
        action::{
            baseline, correlation_candidates, inventory_matches, remote_actions_block,
            remote_state, request_intent, request_trace, select_correlation, to_action,
            unknown_release_due, Action, ActionRequest, AppAction, DeploymentResponse,
            RemoteAction, RequestTrace, Reservation, State, Transition,
        },
        catalog::AvailableApp,
        device::same_uuid,
    },
    error::{Error, ErrorKind},
    infrastructure::{
        journal::ActionJournal,
        local::{epoch, uuid_key},
        logging,
        relution::RelutionClient,
    },
};
use std::sync::Arc;

pub struct ActionService {
    client: Arc<RelutionClient>,
    catalog: Arc<CatalogService>,
    journal: ActionJournal,
}

/// Detail of the `Authorization` error for a target that differs from the approved fixture.
pub(crate) const TARGET_MISMATCH: &str =
    "fresh action target did not match the approved qualification fixture";

pub struct PreparedAction(ActionRequest);

pub struct ExpectedActionTarget<'a> {
    pub device_id: &'a str,
    pub app_id: &'a str,
    pub version_id: &'a str,
    pub version_label: &'a str,
    pub intent: crate::domain::action::Intent,
}

impl ActionService {
    pub fn new(client: Arc<RelutionClient>, catalog: Arc<CatalogService>) -> Self {
        let journal = catalog.journal();
        Self {
            client,
            catalog,
            journal,
        }
    }

    #[cfg(test)]
    pub async fn request_action(
        &self,
        token: &str,
        user_uuid: &str,
        app_id: &str,
        locale: &str,
    ) -> Result<AppAction, Error> {
        let prepared = self
            .prepare_action(token, user_uuid, app_id, locale)
            .await?;
        self.submit_action(token, prepared).await
    }

    /// Prepares a request only if the fresh target is exactly the expected one. Sends nothing.
    pub async fn prepare_action_for_target(
        &self,
        token: &str,
        user_uuid: &str,
        target: &ExpectedActionTarget<'_>,
        locale: &str,
    ) -> Result<PreparedAction, Error> {
        self.prepare_action_with_target(token, user_uuid, target.app_id, locale, Some(target))
            .await
    }

    pub async fn prepare_action(
        &self,
        token: &str,
        user_uuid: &str,
        app_id: &str,
        locale: &str,
    ) -> Result<PreparedAction, Error> {
        self.prepare_action_with_target(token, user_uuid, app_id, locale, None)
            .await
    }

    async fn prepare_action_with_target(
        &self,
        token: &str,
        user_uuid: &str,
        app_id: &str,
        locale: &str,
        expected: Option<&ExpectedActionTarget<'_>>,
    ) -> Result<PreparedAction, Error> {
        if !self.client.writes_enabled() {
            return Err(Error::server("Relution writes are disabled for this build"));
        }
        // A mutation selects its target from a fresh catalog and evaluates only
        // that app's current permission and inventory state.
        let (device, app) = self
            .catalog
            .action_target(token, user_uuid, app_id, locale)
            .await?;
        let intent = request_intent(&app)?;
        if expected.is_some_and(|target| {
            !same_uuid(&device.id, target.device_id)
                || !same_uuid(&app.id, target.app_id)
                || !same_uuid(&app.released_version_id, target.version_id)
                || app.released_version_label.as_deref() != Some(target.version_label)
                || intent != target.intent
        }) {
            return Err(Error::authorization(TARGET_MISMATCH));
        }
        let remote_actions = self.client.device_actions(token, &device.id).await?;
        if has_blocking_remote_action(&remote_actions, &app) {
            return Err(Error::server(
                "a matching Relution action is already active",
            ));
        }
        let baseline = remote_actions
            .iter()
            .map(|action| action.id.as_str())
            .collect::<Vec<_>>()
            .join(",");
        Ok(PreparedAction(ActionRequest {
            id: uuid_key(),
            device_id: device.id,
            app_id: app.id,
            version_id: app.released_version_id,
            package_id: app.package_identifier,
            intent,
            baseline,
        }))
    }

    pub async fn submit_action(
        &self,
        token: &str,
        prepared: PreparedAction,
    ) -> Result<AppAction, Error> {
        let ActionRequest {
            id,
            device_id,
            app_id,
            version_id,
            package_id,
            intent,
            baseline,
        } = prepared.0;
        self.journal
            .reserve(Reservation {
                id: &id,
                tenant: self.client.organization_uuid(),
                device: &device_id,
                app: &app_id,
                version: &version_id,
                package: package_id.as_deref(),
                intent,
                baseline: &baseline,
            })
            .await?;
        let result = self
            .client
            .deploy(token, &app_id, &version_id, &device_id)
            .await;
        self.settle_submission(&id, result).await?;
        self.saved_action(&id).await
    }

    /// A failed journal write after the POST must not leave the row `reserved`. If the fallback
    /// can still be saved, the action exists as `unknown` and the caller reports that state. The
    /// fallback fails when the row already moved, so a recorded refusal stays an error.
    async fn settle_submission(
        &self,
        id: &str,
        response: Result<DeploymentResponse, Error>,
    ) -> Result<(), Error> {
        let recorded = self.record_submission(id, response).await;
        if recorded.is_err() {
            let fallback = self
                .journal
                .transition(id, State::Reserved, Transition::SubmissionUncertain)
                .await;
            if fallback.is_ok() {
                return Ok(());
            }
        }
        recorded
    }

    pub async fn get_action(
        &self,
        token: &str,
        user_uuid: &str,
        action_id: &str,
        generation: u64,
    ) -> Result<AppAction, Error> {
        let mut action = self.saved_journal_action(action_id).await?;
        let device = self
            .catalog
            .current_device_uncached(token, user_uuid)
            .await?;
        if !same_uuid(&device.id, &action.device_id) {
            return Err(Error::device_match_failed("device not assigned"));
        }
        // Submissions and status checks take turns, so a row that is still reserved here belongs to
        // a submission that ended without a saved result.
        if action.state == State::Reserved {
            self.journal
                .transition(action_id, State::Reserved, Transition::SubmissionUncertain)
                .await?;
        }
        // Only now: with a clock that is years off, the encrypted request above has failed.
        self.journal.limit_timestamps_to_now(action_id).await?;
        action = self.saved_journal_action(action_id).await?;
        if action.state == State::Unknown {
            if self.resolve_unknown(token, action_id, &action).await? {
                self.catalog.invalidate_apps(generation).await?;
            }
            return self.saved_action(action_id).await;
        }
        if action.state.terminal() {
            return Ok(to_action(action));
        }
        if self.reconcile_action(token, action_id, &action).await? {
            self.catalog.invalidate_apps(generation).await?;
        }
        self.expire_verification(action_id).await?;
        self.saved_action(action_id).await
    }

    pub(crate) async fn has_remote_attribution(&self, id: &str) -> Result<bool, Error> {
        Ok(self.saved_journal_action(id).await?.correlation.is_some())
    }

    async fn saved_action(&self, id: &str) -> Result<AppAction, Error> {
        self.saved_journal_action(id).await.map(to_action)
    }
    async fn saved_journal_action(&self, id: &str) -> Result<Action, Error> {
        self.journal
            .action(id)
            .await?
            .ok_or_else(|| Error::server("application action was not found"))
    }
    async fn record_submission(
        &self,
        id: &str,
        response: Result<DeploymentResponse, Error>,
    ) -> Result<(), Error> {
        match response {
            Ok(DeploymentResponse::Accepted) => {
                self.journal
                    .transition(id, State::Reserved, Transition::SubmissionAccepted)
                    .await
            }
            Ok(DeploymentResponse::NotAccepted) => {
                self.journal
                    .transition(id, State::Reserved, Transition::SubmissionRejected)
                    .await?;
                Err(Error::server("Relution did not accept the deployment"))
            }
            // Only a refusal that proves the POST did not land is a rejection: 401 and 403
            // are both answered before Relution acts. Every other kind, including kinds
            // added later, stays uncertain.
            Err(error) => match error.kind() {
                ErrorKind::SessionExpired
                | ErrorKind::Authorization
                | ErrorKind::DeviceMatchFailed => {
                    self.journal
                        .transition(id, State::Reserved, Transition::SubmissionRejected)
                        .await?;
                    Err(error)
                }
                _ => {
                    // The caller only gets the `unknown` action, so the reason is kept here.
                    logging::write(format!("deployment outcome uncertain: {error}"));
                    self.journal
                        .transition(id, State::Reserved, Transition::SubmissionUncertain)
                        .await
                }
            },
        }
    }
    async fn reconcile_action(
        &self,
        token: &str,
        id: &str,
        action: &Action,
    ) -> Result<bool, Error> {
        let remote_actions = self.client.device_actions(token, &action.device_id).await?;
        let candidates = correlation_candidates(remote_actions, &baseline(action), action);
        let Some(remote) = select_correlation(action, candidates) else {
            return self.mark_missing_action(id, action).await.map(|_| false);
        };
        let mapped = remote_state(&remote.state);
        self.journal
            .transition(
                id,
                action.state,
                Transition::RemoteObserved {
                    state: mapped,
                    correlation: &remote.id,
                    error_code: (mapped == State::Unknown).then_some("UNMAPPED_RELUTION_ACTION"),
                },
            )
            .await?;
        if mapped == State::Verifying && self.target_installed(token, action).await? {
            self.journal
                .transition(id, State::Verifying, Transition::InventoryConfirmed)
                .await?;
            return Ok(true);
        }
        Ok(false)
    }
    /// Leaves `unknown` only on evidence: the exact target in inventory, or, once the release
    /// delay has passed, no trace of the request in Relution. A request that was carried out
    /// stays locked until another version is released, which a new request then targets.
    async fn resolve_unknown(&self, token: &str, id: &str, action: &Action) -> Result<bool, Error> {
        if self.target_installed(token, action).await? {
            self.journal
                .transition(id, State::Unknown, Transition::InventoryConfirmed)
                .await?;
            return Ok(true);
        }
        if !unknown_release_due(action, epoch()) {
            return Ok(false);
        }
        let remote_actions = self.client.device_actions(token, &action.device_id).await?;
        let released = match request_trace(action, &remote_actions) {
            RequestTrace::None => true,
            RequestTrace::Executed => self.another_version_is_released(token, action).await?,
            RequestTrace::Active => false,
        };
        if released {
            self.journal
                .transition(id, State::Unknown, Transition::UnknownReleased)
                .await?;
        }
        Ok(released)
    }
    async fn another_version_is_released(
        &self,
        token: &str,
        action: &Action,
    ) -> Result<bool, Error> {
        // Only IDs are read, and they are the same in every language.
        let entries = self.client.catalog(token, "en-US").await?;
        Ok(entries.iter().any(|entry| {
            same_uuid(&entry.id, &action.app_id)
                && entry
                    .release_id
                    .as_deref()
                    .is_some_and(|version| !same_uuid(version, &action.version_id))
        }))
    }
    async fn target_installed(&self, token: &str, action: &Action) -> Result<bool, Error> {
        let items = self.client.installed_apps(token, &action.device_id).await?;
        Ok(items.iter().any(|item| {
            inventory_matches(
                item,
                &action.app_id,
                &action.version_id,
                action.package_id.as_deref(),
            )
        }))
    }
    async fn mark_missing_action(&self, id: &str, action: &Action) -> Result<(), Error> {
        if action.created_at + 300 >= epoch() {
            return Ok(());
        }
        self.journal
            .transition(
                id,
                action.state,
                Transition::RemoteMissing {
                    correlation_known: action.correlation.is_some(),
                },
            )
            .await
    }
    async fn expire_verification(&self, id: &str) -> Result<(), Error> {
        let action = self.saved_journal_action(id).await?;
        // Counted from entering verification: Relution may execute long after the request.
        if action.state == State::Verifying && action.updated_at + 900 < epoch() {
            self.journal
                .transition(id, State::Verifying, Transition::VerificationTimedOut)
                .await?;
        }
        Ok(())
    }
}

fn has_blocking_remote_action(actions: &[RemoteAction], app: &AvailableApp) -> bool {
    remote_actions_block(
        actions,
        &app.id,
        &app.released_version_id,
        app.package_identifier.as_deref(),
    )
}

#[cfg(test)]
#[path = "actions_tests.rs"]
mod actions_tests;

#[cfg(test)]
#[path = "actions_submission_tests.rs"]
mod submission_tests;

#[cfg(test)]
#[path = "actions_unknown_tests.rs"]
mod unknown_tests;
