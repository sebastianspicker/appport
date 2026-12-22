use super::{
    checks::{failed, fixture_check, not_run, passed},
    denials::{cross_user_action_is_denied, ForbiddenTargets},
    read::ReadPrerequisites,
    ActionFixture, QualificationCheck, QualificationCredentials, QualificationPlan,
};
use crate::{
    application::{
        actions::{ActionService, ExpectedActionTarget},
        catalog::CatalogService,
    },
    domain::{
        action::{ActionState, Intent},
        catalog::{AppInstallState, AvailableApp, CatalogView},
        device::same_uuid,
    },
    error::Error,
    infrastructure::relution::RelutionClient,
    infrastructure::windows::platform,
};

pub(super) async fn run_write_checks(
    client: &RelutionClient,
    catalog: &CatalogService,
    actions: &ActionService,
    credentials: &QualificationCredentials,
    plan: &QualificationPlan,
    prerequisites: &ReadPrerequisites,
    checks: &mut Vec<QualificationCheck>,
) {
    let locale = platform::current_locale();
    if !plan_matches_operator_input(plan, credentials, prerequisites, checks) {
        return;
    }
    if !fresh_device_matches(catalog, credentials, plan, prerequisites, checks).await {
        return;
    }
    let (apps, updates) = match write_catalog(catalog, credentials, prerequisites, &locale).await {
        Ok(catalog) => catalog,
        Err(failure) => {
            checks.push(failure.check());
            return;
        }
    };
    if !fixtures_are_approved(&apps, &updates, plan, checks) {
        return;
    }
    let visible = apps.iter().chain(&updates).collect::<Vec<_>>();
    let forbidden = ForbiddenTargets {
        client,
        actions,
        token: &credentials.user_b_token,
        user_uuid: &prerequisites.user_b_uuid,
        plan,
        locale: &locale,
    };
    let denials = forbidden.checks(&visible).await;
    let all_denied = denials
        .iter()
        .all(|check| check.status == super::CheckStatus::Passed);
    checks.extend(denials);
    if !all_denied {
        return;
    }
    if !cross_user_action_is_denied(
        actions,
        client.native_app_uuid(),
        credentials,
        prerequisites,
        &locale,
        checks,
    )
    .await
    {
        return;
    }
    let mut actions = ActionQualification {
        actions,
        credentials,
        user_uuid: &prerequisites.user_b_uuid,
        device_id: &plan.disposable_device_uuid,
        locale: &locale,
        submitted: false,
        checks,
    };
    actions
        .qualify(&plan.install, Intent::Install, "approved_install")
        .await;
    if !actions.last_check_failed() {
        actions
            .qualify(&plan.update, Intent::Update, "approved_update")
            .await;
    }
    let cleanup = cleanup_check(actions.submitted);
    let checks = actions.checks;
    checks.push(cleanup);
    checks.push(not_run(
        "uninstall_and_administrative_probes",
        "not authorized by the alpha.4 qualification profile",
    ));
}

/// A run that failed after a submission needs the cleanup just as much as one that passed.
fn cleanup_check(submitted: bool) -> QualificationCheck {
    not_run(
        "cleanup",
        if submitted {
            "a deployment may have been sent; fixture owners must restore the disposable resources and attach cleanup evidence"
        } else {
            "no deployment was sent, so there is nothing to restore"
        },
    )
}

fn plan_matches_operator_input(
    plan: &QualificationPlan,
    credentials: &QualificationCredentials,
    prerequisites: &ReadPrerequisites,
    checks: &mut Vec<QualificationCheck>,
) -> bool {
    let matches = same_uuid(
        &plan.disposable_device_uuid,
        &credentials.expected_device_uuid,
    ) && same_uuid(&plan.disposable_device_uuid, &prerequisites.device_uuid);
    checks.push(if matches {
        passed("qualification_plan", "disposable-resource plan validated")
    } else {
        failed(
            "qualification_plan",
            "plan device does not match the independently verified disposable device",
        )
    });
    matches
}

async fn fresh_device_matches(
    catalog: &CatalogService,
    credentials: &QualificationCredentials,
    plan: &QualificationPlan,
    prerequisites: &ReadPrerequisites,
    checks: &mut Vec<QualificationCheck>,
) -> bool {
    let matches = catalog
        .current_device_uncached(&credentials.user_b_token, &prerequisites.user_b_uuid)
        .await
        .is_ok_and(|device| same_uuid(&device.id, &plan.disposable_device_uuid));
    checks.push(if matches {
        passed(
            "write_device_binding",
            "freshly resolved device matches the approved disposable device",
        )
    } else {
        failed(
            "write_device_binding",
            "freshly resolved device does not match the approved disposable device",
        )
    });
    matches
}

async fn write_catalog(
    catalog: &CatalogService,
    credentials: &QualificationCredentials,
    prerequisites: &ReadPrerequisites,
    locale: &str,
) -> Result<(Vec<AvailableApp>, Vec<AvailableApp>), WriteCatalogFailure> {
    let apps = catalog_result(
        catalog
            .list_apps(
                &credentials.user_b_token,
                &prerequisites.user_b_uuid,
                2,
                CatalogView::Apps,
                locale,
            )
            .await,
        WriteCatalogFailure::Apps,
    )?;
    let updates = catalog_result(
        catalog
            .list_apps(
                &credentials.user_b_token,
                &prerequisites.user_b_uuid,
                2,
                CatalogView::Updates,
                locale,
            )
            .await,
        WriteCatalogFailure::Updates,
    )?;
    Ok((apps, updates))
}

fn catalog_result<T>(
    result: Result<T, Error>,
    failure: WriteCatalogFailure,
) -> Result<T, WriteCatalogFailure> {
    result.map_err(|_| failure)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum WriteCatalogFailure {
    Apps,
    Updates,
}

impl WriteCatalogFailure {
    fn check(self) -> QualificationCheck {
        let detail = match self {
            Self::Apps => "Apps catalog lookup failed; write action submission was blocked",
            Self::Updates => "Updates catalog lookup failed; write action submission was blocked",
        };
        failed("write_catalog", detail)
    }
}

fn fixtures_are_approved(
    apps: &[AvailableApp],
    updates: &[AvailableApp],
    plan: &QualificationPlan,
    checks: &mut Vec<QualificationCheck>,
) -> bool {
    let install_ok = fixture_visible(apps, &plan.install, AppInstallState::Available);
    let update_ok = fixture_visible(updates, &plan.update, AppInstallState::UpdateAvailable);
    checks.push(fixture_check(
        install_ok,
        "install_fixture",
        "approved install fixture matched exactly",
        "approved install fixture did not match",
    ));
    checks.push(fixture_check(
        update_ok,
        "update_fixture",
        "approved update fixture matched exactly",
        "approved update fixture did not match",
    ));
    install_ok && update_ok
}

struct ActionQualification<'a> {
    actions: &'a ActionService,
    credentials: &'a QualificationCredentials,
    user_uuid: &'a str,
    device_id: &'a str,
    locale: &'a str,
    /// Set right before a deployment POST may leave this process.
    submitted: bool,
    checks: &'a mut Vec<QualificationCheck>,
}

impl ActionQualification<'_> {
    async fn qualify(
        &mut self,
        fixture: &ActionFixture,
        expected_intent: Intent,
        name: &'static str,
    ) {
        let prepared = match self
            .actions
            .prepare_action_for_target(
                &self.credentials.user_b_token,
                self.user_uuid,
                &ExpectedActionTarget {
                    device_id: self.device_id,
                    app_id: &fixture.application_uuid,
                    version_id: &fixture.version_uuid,
                    version_label: &fixture.expected_version,
                    intent: expected_intent,
                },
                self.locale,
            )
            .await
        {
            Ok(prepared) => prepared,
            Err(_) => {
                self.checks.push(failed(
                    name,
                    "the approved target was refused before a deployment was sent",
                ));
                return;
            }
        };
        self.submitted = true;
        let submission = self
            .actions
            .submit_action(&self.credentials.user_b_token, prepared)
            .await;
        let Ok(action) = submission else {
            self.checks.push(failed(
                name,
                "the deployment may have been submitted, and its result is uncertain or negative",
            ));
            return;
        };
        for _ in 0..90 {
            match self
                .actions
                .get_action(
                    &self.credentials.user_b_token,
                    self.user_uuid,
                    &action.id,
                    2,
                )
                .await
            {
                Ok(current) if current.state == ActionState::Succeeded => {
                    self.record_succeeded_action(name, &current.id).await;
                    return;
                }
                Ok(current)
                    if matches!(
                        current.state,
                        ActionState::Failed | ActionState::Cancelled | ActionState::Unknown
                    ) =>
                {
                    self.checks
                        .push(failed(name, "action reached a terminal non-success state"));
                    return;
                }
                Err(_) => {
                    self.checks
                        .push(failed(name, "action reconciliation failed without retry"));
                    return;
                }
                _ => tokio::time::sleep(std::time::Duration::from_secs(10)).await,
            }
        }
        self.checks
            .push(failed(name, "action inventory confirmation timed out"));
    }

    async fn record_succeeded_action(&mut self, name: &'static str, action_id: &str) {
        let attributed = self
            .actions
            .has_remote_attribution(action_id)
            .await
            .unwrap_or(false);
        self.checks.push(if attributed {
            passed(
                name,
                "action succeeded with exact inventory proof and remote attribution",
            )
        } else {
            failed(name, "action completed without unique remote attribution")
        });
    }

    fn last_check_failed(&self) -> bool {
        self.checks
            .last()
            .is_some_and(|check| check.status == super::CheckStatus::Failed)
    }
}

fn fixture_visible(
    apps: &[AvailableApp],
    fixture: &ActionFixture,
    expected_state: AppInstallState,
) -> bool {
    apps.iter().any(|app| {
        same_uuid(&app.id, &fixture.application_uuid)
            && same_uuid(&app.released_version_id, &fixture.version_uuid)
            && app.released_version_label.as_deref() == Some(fixture.expected_version.as_str())
            && app.install_state == expected_state
    })
}

#[cfg(test)]
#[path = "write_tests.rs"]
mod tests;
