//! Who may see or request an application, and what one unreadable grant does to the rest.

use super::{
    authorize, catalog, catalog_body_response, client, concurrent_server, direct_user_permission,
    join2, run, snapshot_service, Response,
};
use crate::{
    application::{catalog::NOT_PERMITTED, test_support::reached},
    error::Error,
};
use std::{
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};

const NO_GROUPS: &str = r#"{"groups":[]}"#;
const NO_INVENTORY: &str = r#"{"results":[]}"#;

fn group_permission(group: &str) -> Response {
    Response::json(
        200,
        format!(
            r#"{{"results":[{{"read":true,"userGroupInfo":{{"uuid":"{group}","type":"GROUP"}}}}]}}"#
        ),
    )
}

/// `target` needs membership in the nested group, `direct` is granted to the user.
fn nested_and_direct(request: &str, members: impl Fn(&str) -> Response) -> Response {
    let body = catalog(&[("target", "1"), ("direct", "1")]);
    if let Some(response) = catalog_body_response(request, &body, NO_GROUPS, NO_INVENTORY) {
        return response;
    }
    if request.contains("/security/groups/nested/members") {
        return members(request);
    }
    if request.contains("/content/apps/target/permissions/RELEASE") {
        return group_permission("nested");
    }
    direct_user_permission()
}

fn row_ids(base: url::Url) -> Vec<String> {
    let catalog = authorize(base).expect("catalog");
    catalog.rows.into_iter().map(|app| app.id).collect()
}

#[test]
fn a_nested_group_without_the_user_grants_nothing() {
    let others = |_: &str| Response::json(200, r#"{"results":[{"uuid":"someone-else"}]}"#);
    let (base, _, handle) = concurrent_server(7, move |request| nested_and_direct(request, others));
    assert_eq!(row_ids(base), ["direct"]);
    handle.join().expect("mock server");

    let (base, _, handle) = concurrent_server(6, move |request| nested_and_direct(request, others));
    let denied = run(snapshot_service(base).action_target("token", "user", "target", "en-US"));
    assert_eq!(denied.err(), Some(Error::authorization(NOT_PERMITTED)));
    handle.join().expect("mock server");
}

#[test]
fn an_unavailable_group_read_fails_the_catalog_instead_of_guessing() {
    let unavailable = |_: &str| Response::json(503, "{}");
    let (base, _, handle) =
        concurrent_server(9, move |request| nested_and_direct(request, unavailable));
    assert!(authorize(base).is_err());
    handle.join().expect("mock server");
}

#[test]
fn a_deleted_group_or_application_hides_only_its_own_rows() {
    let missing = |_: &str| Response::json(404, "{}");
    let (base, _, handle) =
        concurrent_server(7, move |request| nested_and_direct(request, missing));
    assert_eq!(row_ids(base), ["direct"]);
    handle.join().expect("mock server");

    let (base, _, handle) = concurrent_server(6, |request| {
        if request.contains("/content/apps/target/permissions/RELEASE") {
            return Response::json(404, "{}");
        }
        nested_and_direct(request, |_| unreachable!("no group is referenced"))
    });
    assert_eq!(row_ids(base), ["direct"]);
    handle.join().expect("mock server");
}

#[test]
fn a_group_beyond_the_page_limit_hides_only_its_own_rows() {
    let page = (0..100)
        .map(|index| format!(r#"{{"uuid":"member-{index}"}}"#))
        .collect::<Vec<_>>()
        .join(",");
    let page = format!(r#"{{"items":[{page}],"nonpagedCount":1000000}}"#);
    let (base, requests, handle) = concurrent_server(106, move |request| {
        nested_and_direct(request, |_| Response::json(200, page.as_str()))
    });
    assert_eq!(row_ids(base), ["direct"]);
    handle.join().expect("mock server");
    assert_eq!(requests.load(Ordering::SeqCst), 106);
}

#[test]
fn a_direct_grant_authorizes_a_request_without_reading_groups() {
    let (base, _, handle) = concurrent_server(5, |request| {
        if request.contains("/content/apps/target/permissions/RELEASE") {
            return Response::json(
                200,
                r#"{"results":[{"read":true,"userGroupInfo":{"uuid":"nested","type":"GROUP"}},{"read":true,"userGroupInfo":{"uuid":"user","type":"USER"}}]}"#,
            );
        }
        nested_and_direct(request, |_| {
            unreachable!("a direct grant needs no group read")
        })
    });
    let target = run(snapshot_service(base).action_target("token", "user", "target", "en-US"));
    assert_eq!(target.expect("permitted").1.id, "target");
    handle.join().expect("mock server");
}

#[test]
fn a_truncated_permission_list_is_read_to_its_end() {
    let (base, _, handle) = concurrent_server(2, |request| {
        let body = if request.contains("limit=100") {
            r#"{"total":2,"results":[{"read":true,"userGroupInfo":{"uuid":"other","type":"USER"}},{"read":true,"userGroupInfo":{"uuid":"user","type":"USER"}}]}"#
        } else {
            r#"{"total":2,"results":[{"read":true,"userGroupInfo":{"uuid":"other","type":"USER"}}]}"#
        };
        Response::json(200, body)
    });
    let permissions = run(client(base).app_permissions("token", "app")).expect("permissions");
    assert!(permissions
        .iter()
        .any(|row| row.grants_directly("user", &[])));
    handle.join().expect("mock server");
}

#[test]
fn only_an_active_windows_device_of_this_user_and_tenant_matches() {
    let device = |status: &str, platform: &str, user: &str, tenant: &str| {
        format!(
            r#"{{"results":[{{"uuid":"device","deviceId":"device-evidence","name":"Device","status":"{status}","platform":"{platform}","userUuid":"{user}","organizationUuid":"{tenant}","serialNumber":null}}]}}"#
        )
    };
    for (body, matches) in [
        (device("COMPLIANT", "WINDOWS", "user", "tenant"), true),
        (device("WITHDRAWN", "WINDOWS", "user", "tenant"), false),
        (device("COMPLIANT", "MACOS", "user", "tenant"), false),
        (device("COMPLIANT", "WINDOWS", "other", "tenant"), false),
        (device("COMPLIANT", "WINDOWS", "user", "other"), false),
    ] {
        let response = body.clone();
        let (base, _, handle) =
            concurrent_server(1, move |_| Response::json(200, response.as_str()));
        let found = run(snapshot_service(base).current_device_uncached("token", "user"));
        assert_eq!(found.is_ok(), matches, "{body}");
        handle.join().expect("mock server");
    }
}

#[test]
fn a_refresh_stops_reading_once_the_session_ended() {
    let entries = (0..40)
        .map(|index| format!("app-{index}"))
        .collect::<Vec<_>>();
    let entries = entries
        .iter()
        .map(|id| (id.as_str(), "1"))
        .collect::<Vec<_>>();
    let body = catalog(&entries);
    let permission_reads = Arc::new(AtomicUsize::new(0));
    let reads = Arc::clone(&permission_reads);
    // Not joined: the point is that most of the 44 requests never arrive.
    let (base, _, _handle) = concurrent_server(44, move |request| {
        if let Some(response) = catalog_body_response(request, &body, NO_GROUPS, NO_INVENTORY) {
            return response;
        }
        reads.fetch_add(1, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(50));
        direct_user_permission()
    });
    let service = snapshot_service(base);

    let (refresh, _) = run(join2(
        service.authorized_snapshot("token", "user", 7, "en-US", true),
        async {
            reached(|| permission_reads.load(Ordering::SeqCst) > 0).await;
            service.invalidate_session(8).expect("sign out");
        },
    ));

    assert_eq!(
        refresh.err(),
        Some(Error::session_expired("stale cache generation"))
    );
    assert!(permission_reads.load(Ordering::SeqCst) <= 8);
}
