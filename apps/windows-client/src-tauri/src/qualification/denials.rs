//! Requests that the production action path must refuse before anything is sent.

use super::{
    checks::{failed, fixture_check, passed},
    read::ReadPrerequisites,
    CheckStatus, QualificationCheck, QualificationCredentials, QualificationPlan,
};
use crate::{
    application::{
        actions::{ActionService, ExpectedActionTarget, TARGET_MISMATCH},
        catalog::NOT_PERMITTED,
    },
    domain::{
        action::Intent,
        catalog::{app_from, AvailableApp},
        device::same_uuid,
    },
    error::{Error, ErrorKind},
    infrastructure::relution::RelutionClient,
};

/// Two targets the production path must refuse before anything is sent: an existing
/// application that user B may not install, and a version that is not released for the
/// approved application. Absence from the catalog views alone would prove neither.
pub(super) struct ForbiddenTargets<'a> {
    pub(super) client: &'a RelutionClient,
    pub(super) actions: &'a ActionService,
    pub(super) token: &'a str,
    pub(super) user_uuid: &'a str,
    pub(super) plan: &'a QualificationPlan,
    pub(super) locale: &'a str,
}

impl ForbiddenTargets<'_> {
    pub(super) async fn checks(&self, visible: &[&AvailableApp]) -> [QualificationCheck; 2] {
        let forbidden = &self.plan.unauthorized;
        let shown = visible
            .iter()
            .any(|app| same_uuid(&app.id, &forbidden.application_uuid));
        let selectable = visible
            .iter()
            .any(|app| same_uuid(&app.released_version_id, &forbidden.version_uuid));
        let listed = self.unauthorized_release_exists().await;
        let application = self
            .actions
            .prepare_action(
                self.token,
                self.user_uuid,
                &forbidden.application_uuid,
                self.locale,
            )
            .await;
        let substituted = ExpectedActionTarget {
            device_id: &self.plan.disposable_device_uuid,
            app_id: &self.plan.install.application_uuid,
            version_id: &forbidden.version_uuid,
            version_label: &self.plan.install.expected_version,
            intent: Intent::Install,
        };
        let version = self
            .actions
            .prepare_action_for_target(self.token, self.user_uuid, &substituted, self.locale)
            .await;
        [
            unauthorized_application_check(listed, shown, application),
            substituted_version_check(selectable, version),
        ]
    }

    /// Whether the client would offer this release to a permitted user. For any other entry, such
    /// as an app for another platform, the refusal says nothing about permissions.
    async fn unauthorized_release_exists(&self) -> bool {
        let forbidden = &self.plan.unauthorized;
        self.client
            .catalog(self.token, self.locale)
            .await
            .is_ok_and(|entries| {
                entries
                    .into_iter()
                    .filter_map(|entry| app_from(entry, self.client.native_app_uuid()))
                    .any(|app| {
                        same_uuid(&app.id, &forbidden.application_uuid)
                            && same_uuid(&app.released_version_id, &forbidden.version_uuid)
                    })
            })
    }
}

pub(super) fn unauthorized_application_check<T>(
    listed: bool,
    shown: bool,
    request: Result<T, Error>,
) -> QualificationCheck {
    let name = "unauthorized_application";
    if !listed {
        return failed(
            name,
            "the unauthorized fixture is not a released Windows application that this client supports, so its absence proves nothing",
        );
    }
    let denied = matches!(request, Err(error) if error == Error::authorization(NOT_PERMITTED));
    fixture_check(
        denied && !shown,
        name,
        "an existing unauthorized application stayed hidden and its request was denied before dispatch",
        "unauthorized application was visible or its request was not denied for lack of permission",
    )
}

pub(super) fn substituted_version_check<T>(
    selectable: bool,
    request: Result<T, Error>,
) -> QualificationCheck {
    let refused = matches!(request, Err(error) if error == Error::authorization(TARGET_MISMATCH));
    fixture_check(
        refused && !selectable,
        "substituted_version",
        "a substituted version was refused before dispatch",
        "a substituted version was selectable or was not refused",
    )
}

pub(super) async fn cross_user_action_is_denied(
    actions: &ActionService,
    native_app_uuid: &str,
    credentials: &QualificationCredentials,
    prerequisites: &ReadPrerequisites,
    locale: &str,
    checks: &mut Vec<QualificationCheck>,
) -> bool {
    let result = actions
        .prepare_action(
            &credentials.user_a_token,
            &prerequisites.user_a_uuid,
            native_app_uuid,
            locale,
        )
        .await;
    let check = cross_user_action_check(result);
    let denied = check.status == CheckStatus::Passed;
    checks.push(check);
    denied
}

pub(super) fn cross_user_action_check<T>(result: Result<T, Error>) -> QualificationCheck {
    if matches!(result, Err(error) if error.kind() == ErrorKind::DeviceMatchFailed) {
        passed(
            "cross_user_action",
            "production action path denied unassigned ordinary user A before dispatch",
        )
    } else {
        failed(
            "cross_user_action",
            "production action path did not return the expected device denial",
        )
    }
}
