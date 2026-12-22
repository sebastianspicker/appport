use super::{
    allowed_catalog_response, concurrent_server, join2, run, snapshot_service, CatalogService,
    Response,
};
use crate::{
    application::test_support::{reached, wait_for},
    error::Error,
};
use std::{
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    time::Duration,
};

fn seed(service: &CatalogService) {
    run(service.authorized_snapshot("token", "user", 7, "en-US", false))
        .expect("authorized catalog");
}

fn icon_response(status: u16, body: &str) -> Response {
    Response {
        status,
        content_type: "image/png",
        body: body.into(),
    }
}

#[test]
fn concurrent_icon_requests_are_coalesced() {
    let icon_calls = Arc::new(AtomicUsize::new(0));
    let response_calls = Arc::clone(&icon_calls);
    let (base, requests, handle) = concurrent_server(6, move |request| {
        if let Some(response) = allowed_catalog_response(request) {
            return response;
        }
        assert!(request.contains("/content/apps/allowed/icon"));
        response_calls.fetch_add(1, Ordering::SeqCst);
        std::thread::sleep(Duration::from_millis(30));
        icon_response(200, "png")
    });
    let service = snapshot_service(base);
    seed(&service);

    let (first, second) = run(join2(
        service.icon("token", "user", "allowed", 7, "en-US"),
        service.icon("token", "user", "allowed", 7, "en-US"),
    ));

    handle.join().expect("mock server");
    assert_eq!(first.expect("first icon"), second.expect("second icon"));
    assert_eq!(icon_calls.load(Ordering::SeqCst), 1);
    assert_eq!(requests.load(Ordering::SeqCst), 6);
}

#[test]
fn stale_icon_completion_is_rejected_after_application_invalidation() {
    let requested = Arc::new(AtomicBool::new(false));
    let invalidated = Arc::new(AtomicBool::new(false));
    let (arrival, release) = (Arc::clone(&requested), Arc::clone(&invalidated));
    let (base, requests, handle) = concurrent_server(6, move |request| {
        if let Some(response) = allowed_catalog_response(request) {
            return response;
        }
        assert!(request.contains("/content/apps/allowed/icon"));
        arrival.store(true, Ordering::SeqCst);
        wait_for(&release);
        icon_response(200, "png")
    });
    let service = snapshot_service(base);
    seed(&service);

    let (icon, invalidation) = run(join2(
        service.icon("token", "user", "allowed", 7, "en-US"),
        async {
            reached(|| requested.load(Ordering::SeqCst)).await;
            let result = service.invalidate_apps(7).await;
            invalidated.store(true, Ordering::SeqCst);
            result
        },
    ));

    handle.join().expect("mock server");
    invalidation.expect("application invalidation");
    assert!(matches!(
        icon,
        Err(error) if error == Error::server("icon authorization was invalidated")
    ));
    assert_eq!(requests.load(Ordering::SeqCst), 6);
}

#[test]
fn transient_icon_errors_are_not_cached() {
    let icon_calls = Arc::new(AtomicUsize::new(0));
    let response_calls = Arc::clone(&icon_calls);
    let (base, requests, handle) = concurrent_server(7, move |request| {
        if let Some(response) = allowed_catalog_response(request) {
            return response;
        }
        assert!(request.contains("/content/apps/allowed/icon"));
        if response_calls.fetch_add(1, Ordering::SeqCst) == 0 {
            icon_response(503, "unavailable")
        } else {
            icon_response(200, "png")
        }
    });
    let service = snapshot_service(base);
    seed(&service);

    assert!(run(service.icon("token", "user", "allowed", 7, "en-US")).is_err());
    assert!(run(service.icon("token", "user", "allowed", 7, "en-US"))
        .expect("retried icon")
        .is_some());

    handle.join().expect("mock server");
    assert_eq!(icon_calls.load(Ordering::SeqCst), 2);
    assert_eq!(requests.load(Ordering::SeqCst), 7);
}

#[test]
fn missing_icons_are_cached_by_the_native_service() {
    let icon_calls = Arc::new(AtomicUsize::new(0));
    let response_calls = Arc::clone(&icon_calls);
    let (base, requests, handle) = concurrent_server(6, move |request| {
        if let Some(response) = allowed_catalog_response(request) {
            return response;
        }
        assert!(request.contains("/content/apps/allowed/icon"));
        response_calls.fetch_add(1, Ordering::SeqCst);
        icon_response(404, "")
    });
    let service = snapshot_service(base);
    seed(&service);

    assert!(run(service.icon("token", "user", "allowed", 7, "en-US"))
        .expect("missing icon")
        .is_none());
    assert!(run(service.icon("token", "user", "allowed", 7, "en-US"))
        .expect("cached missing icon")
        .is_none());

    handle.join().expect("mock server");
    assert_eq!(icon_calls.load(Ordering::SeqCst), 1);
    assert_eq!(requests.load(Ordering::SeqCst), 6);
}

#[test]
fn icons_stay_available_after_the_displayed_snapshot_was_replaced() {
    let (base, requests, handle) = concurrent_server(11, move |request| {
        allowed_catalog_response(request).unwrap_or_else(|| icon_response(200, "png"))
    });
    let service = snapshot_service(base);
    seed(&service);
    let replaced = run(service.authorized_snapshot("token", "user", 7, "en-US", true));

    replaced.expect("newer snapshot");
    assert!(run(service.icon("token", "user", "allowed", 7, "en-US"))
        .expect("icon under the newer snapshot")
        .is_some());
    handle.join().expect("mock server");
    assert_eq!(requests.load(Ordering::SeqCst), 11);
}
