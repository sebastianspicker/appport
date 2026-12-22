use super::super::denials::{
    cross_user_action_check, substituted_version_check, unauthorized_application_check,
    ForbiddenTargets,
};
use super::{
    catalog_result, cleanup_check, fixtures_are_approved, ActionQualification, Error,
    WriteCatalogFailure,
};
use crate::{
    application::{
        action_test_support::{
            catalog_response, journal_environment, service_with_test_evidence, JournalSandbox,
            DIRECT_PERMISSION,
        },
        actions::{ActionService, TARGET_MISMATCH},
        catalog::NOT_PERMITTED,
        test_support::{client, run, server, Response},
    },
    domain::{
        action::Intent,
        catalog::{AppInstallState, AppSource, AvailableApp},
    },
    infrastructure::relution::RelutionClient,
    qualification::{ActionFixture, CheckStatus, QualificationCredentials, QualificationPlan},
};
use std::sync::Arc;

#[test]
fn apps_lookup_failure_is_redacted_and_blocks_catalog_use() {
    let result: Result<(), Error> = Err(Error::server(
        "invalid Relution response Bearer sentinel-apps-token",
    ));

    let failure = catalog_result(result, WriteCatalogFailure::Apps).unwrap_err();
    let check = failure.check();

    assert_eq!(failure, WriteCatalogFailure::Apps);
    assert_eq!(check.name, "write_catalog");
    assert_eq!(check.status, CheckStatus::Failed);
    assert!(check.detail.contains("Apps catalog lookup failed"));
    assert!(!check.detail.contains("sentinel-apps-token"));
}

#[test]
fn updates_lookup_failure_is_redacted_and_blocks_catalog_use() {
    let result: Result<(), Error> = Err(Error::server(
        "invalid Relution response Bearer sentinel-updates-token",
    ));

    let failure = catalog_result(result, WriteCatalogFailure::Updates).unwrap_err();
    let check = failure.check();

    assert_eq!(failure, WriteCatalogFailure::Updates);
    assert_eq!(check.name, "write_catalog");
    assert_eq!(check.status, CheckStatus::Failed);
    assert!(check.detail.contains("Updates catalog lookup failed"));
    assert!(!check.detail.contains("sentinel-updates-token"));
}

#[test]
fn cross_user_action_passes_only_for_the_observed_device_denial() {
    let passed_check =
        cross_user_action_check::<()>(Err(Error::device_match_failed("device not assigned")));
    assert_eq!(passed_check.status, CheckStatus::Passed);

    for result in [
        Ok(()),
        Err(Error::server("action submission failed")),
        Err(Error::session_expired("user A session expired")),
    ] {
        assert_eq!(cross_user_action_check(result).status, CheckStatus::Failed);
    }
}

fn app(id: &str, version: &str, state: AppInstallState) -> AvailableApp {
    AvailableApp {
        id: id.to_owned(),
        name: "app".to_owned(),
        description: None,
        publisher: None,
        source: AppSource::Winget,
        package_identifier: None,
        released_version_id: version.to_owned(),
        released_version_label: Some("1.0".to_owned()),
        installed_version_id: None,
        installed_version_label: None,
        install_state: state,
        active_action_id: None,
        active_action_state: None,
        has_icon: false,
    }
}

#[test]
fn approved_fixtures_match_regardless_of_uuid_case() {
    let mut plan = plan();
    plan.install.expected_version = "1.0".into();
    plan.update.expected_version = "1.0".into();
    let apps = vec![app("APP", "VERSION", AppInstallState::Available)];
    let updates = vec![app("BBBB", "VB", AppInstallState::UpdateAvailable)];
    assert!(fixtures_are_approved(
        &apps,
        &updates,
        &plan,
        &mut Vec::new()
    ));
    assert!(!fixtures_are_approved(
        &updates,
        &apps,
        &plan,
        &mut Vec::new()
    ));
}

fn plan() -> QualificationPlan {
    let fixture = |app: &str, version: &str| ActionFixture {
        application_uuid: app.to_owned(),
        version_uuid: version.to_owned(),
        expected_version: "2".to_owned(),
    };
    QualificationPlan {
        schema_version: 1,
        disposable_device_uuid: "device".to_owned(),
        cleanup_owner: "o".to_owned(),
        install: fixture("app", "version"),
        update: fixture("bbbb", "vb"),
        unauthorized: super::super::plan::UnauthorizedFixture {
            application_uuid: "blocked".to_owned(),
            version_uuid: "blocked-version".to_owned(),
        },
    }
}

#[test]
fn unauthorized_application_passes_only_for_an_existing_hidden_and_denied_application() {
    let denied = || Err::<(), _>(Error::authorization(NOT_PERMITTED));
    let status = |listed, shown, request| {
        unauthorized_application_check(listed, shown, request).status == CheckStatus::Passed
    };
    assert!(status(true, false, denied()));
    assert!(!status(false, false, denied()));
    assert!(!status(true, true, denied()));
    assert!(!status(true, false, Ok(())));
    assert!(!status(true, false, Err(Error::offline("unreachable"))));
    assert!(!status(
        true,
        false,
        Err(Error::authorization("account or token lacks access"))
    ));
}

#[test]
fn substituted_version_passes_only_for_the_target_mismatch() {
    let refused = || Err::<(), _>(Error::authorization(TARGET_MISMATCH));
    let status = |selectable, request| {
        substituted_version_check(selectable, request).status == CheckStatus::Passed
    };
    assert!(status(false, refused()));
    assert!(!status(true, refused()));
    assert!(!status(false, Ok(())));
    assert!(!status(false, Err(Error::authorization(NOT_PERMITTED))));
}

/// Serves the approved application and, for a given platform, one that nobody granted to the user.
fn tenant(request: &str, blocked_platform: Option<&str>) -> Response {
    if request.contains("/content/apps/baseInfo") {
        let app = CATALOG_ENTRY
            .replace("APP", "app")
            .replace("VERSION", "version");
        let entries = match blocked_platform {
            Some(platform) => {
                let blocked = CATALOG_ENTRY
                    .replace("APP", "blocked")
                    .replace("VERSION", "blocked-version")
                    .replace(r#"["WINDOWS"]"#, &format!(r#"["{platform}"]"#));
                format!("{app},{blocked}")
            }
            None => app,
        };
        return Response::json(200, format!(r#"{{"results":[{entries}]}}"#));
    }
    if request.contains("/content/apps/blocked/permissions/RELEASE") {
        return Response::json(200, r#"{"results":[]}"#);
    }
    if request.contains("/deployments") {
        return Response::json(500, "{}");
    }
    if request.contains("/devices/device/actions") {
        return Response::json(200, r#"{"results":[]}"#);
    }
    catalog_response(request, DIRECT_PERMISSION).expect("known request")
}

const CATALOG_ENTRY: &str = r#"{"uuid":"APP","name":"APP","defaultName":null,"description":null,"developerInformation":null,"subType":"WINGET","platforms":["WINDOWS"],"versions":{"RELEASE":{"uuid":"VERSION","versionName":"2"}},"icon":null,"internalName":"APP.package"}"#;

fn services(base: url::Url) -> (Arc<RelutionClient>, ActionService) {
    let client = client(base, true);
    let (actions, _) = service_with_test_evidence(Arc::clone(&client));
    (client, actions)
}

#[test]
fn forbidden_targets_are_refused_by_the_production_path_without_a_deployment() {
    let _environment = journal_environment();
    let _sandbox = JournalSandbox::new();
    // One catalog read, then five reads for each prepared target. An application that is missing
    // or not for Windows needs only three, because there is no permission to evaluate.
    for (platform, expected_requests, proven) in [
        (Some("WINDOWS"), 11, true),
        (Some("IOS"), 9, false),
        (None, 9, false),
    ] {
        let (base, _, server) = server(expected_requests, move |request| {
            assert!(!request.contains("/deployments"));
            tenant(request, platform)
        });
        let (client, actions) = services(base);
        let plan = plan();
        let forbidden = ForbiddenTargets {
            client: &client,
            actions: &actions,
            token: "token",
            user_uuid: "user",
            plan: &plan,
            locale: "en-US",
        };
        let [application, version] = run(forbidden.checks(&[]));
        server.join().expect("mock server");
        assert_eq!(
            application.status == CheckStatus::Passed,
            proven,
            "{platform:?}"
        );
        assert_eq!(version.status, CheckStatus::Passed, "{}", version.detail);
    }
}

#[test]
fn an_uncertain_submission_still_asks_for_cleanup() {
    let _environment = journal_environment();
    let _sandbox = JournalSandbox::new();
    // Five reads and the action list to prepare, one POST, then device and inventory to check.
    let (base, _, server) = server(9, |request| tenant(request, None));
    let (_, service) = services(base);
    let plan = plan();
    let credentials = QualificationCredentials {
        user_a_username: "a".into(),
        user_a_token: "token-a".into(),
        user_b_username: "b".into(),
        user_b_token: "token".into(),
        expected_device_uuid: "device".into(),
    };
    let mut checks = Vec::new();
    let mut actions = ActionQualification {
        actions: &service,
        credentials: &credentials,
        user_uuid: "user",
        device_id: "device",
        locale: "en-US",
        submitted: false,
        checks: &mut checks,
    };
    run(actions.qualify(&plan.install, Intent::Install, "approved_install"));
    server.join().expect("mock server");
    assert!(actions.last_check_failed());
    assert!(cleanup_check(actions.submitted)
        .detail
        .contains("may have been sent"));
    assert!(cleanup_check(false)
        .detail
        .contains("no deployment was sent"));
}
