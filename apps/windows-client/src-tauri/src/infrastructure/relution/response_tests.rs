use super::super::{dto, loggable_id, RelutionClient, RelutionConfig, MAX_JSON_BYTES};
use super::{
    decode_response_bytes, diagnostic_response_attempt, read_body, BodyFailure, DecodedResponse,
    RequestAttempt, ResponseDiagnostic,
};
use crate::{
    domain::action::DeploymentResponse,
    error::{Error, ErrorKind},
    infrastructure::{logging, relution::transport::status, test_listener::accept},
};
use std::{
    io::{Read, Write},
    net::TcpListener,
    thread,
};
use url::Url;

#[test]
fn diagnostic_mode_uses_the_same_json_deserialization() {
    let body = br#"{"message":"forbidden","items":[1,2]}"#;
    let decoded: DecodedResponse<serde_json::Value> =
        decode_response_bytes(body, &diagnostic()).unwrap();
    let direct: serde_json::Value = serde_json::from_slice(body).unwrap();
    assert_eq!(decoded.value, direct);
    assert_eq!(decoded.encoded_bytes, body.len());
}

#[test]
fn chunked_success_over_the_json_limit_keeps_the_existing_error() {
    let (url, server) = chunked_server(200, vec![b'x'; MAX_JSON_BYTES + 1]);
    let result = run(async {
        let response = reqwest::Client::new().get(url).send().await.unwrap();
        diagnostic_response_attempt::<serde_json::Value>(
            response,
            true,
            0,
            &diagnostic(),
            MAX_JSON_BYTES,
            true,
        )
        .await
    });
    server.join().unwrap();
    assert_complete_error(
        result,
        Error::server(
            "response is too large from GET /api/management/v1/devices/[redacted]/actions",
        ),
    );
}

#[test]
fn direct_json_reads_stop_after_limit_plus_one_bytes() {
    let (url, server) = chunked_server(200, vec![b'x'; MAX_JSON_BYTES + 4096]);
    let result = run(async {
        let response = reqwest::Client::new().get(url).send().await.unwrap();
        read_body(response, MAX_JSON_BYTES).await
    });
    server.join().unwrap();
    assert_eq!(result.unwrap_err(), BodyFailure::TooLarge);
}

#[test]
fn oversized_retryable_bodies_remain_bounded_across_attempts() {
    for attempt in 0..3 {
        let (url, server) = chunked_server(
            503,
            vec![b'x'; logging::MAX_RELUTION_DIAGNOSTIC_BODY_BYTES + 1],
        );
        let result = run(async {
            let response = reqwest::Client::new().get(url).send().await.unwrap();
            diagnostic_response_attempt::<serde_json::Value>(
                response,
                true,
                attempt,
                &diagnostic(),
                MAX_JSON_BYTES,
                true,
            )
            .await
        });
        server.join().unwrap();
        if attempt < 2 {
            assert!(matches!(result, RequestAttempt::Retry));
        } else {
            assert_complete_error(
                result,
                status(
                    reqwest::StatusCode::SERVICE_UNAVAILABLE,
                    true,
                    &diagnostic().endpoint(),
                ),
            );
        }
    }
}

/// Answers one connection per entry, in order.
fn json_server(replies: Vec<(u16, String)>) -> (Url, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    let server = thread::spawn(move || {
        for (status, body) in replies {
            let mut stream = accept(&listener);
            let _ = stream.read(&mut [0_u8; 4096]).unwrap();
            write!(
                stream,
                "HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            )
            .unwrap();
        }
    });
    (base, server)
}

#[test]
fn post_queries_retry_a_transient_status() {
    let (base, server) = json_server(vec![
        (503, "{}".into()),
        (200, r#"{"items":[],"nonpagedCount":0}"#.into()),
    ]);
    let devices = run(client(base).assigned_devices("token", "user"));
    assert!(devices.unwrap().is_empty());
    server.join().unwrap();
}

fn action_page(ids: &[&str], total: usize) -> (u16, String) {
    let actions = ids
        .iter()
        .map(|id| format!(r#"{{"uuid":"{id}","state":"PENDING"}}"#))
        .collect::<Vec<_>>()
        .join(",");
    (
        200,
        format!(r#"{{"results":[{actions}],"nonpagedCount":{total}}}"#),
    )
}

#[test]
fn an_action_that_moves_to_the_next_page_is_counted_once() {
    let (base, server) = json_server(vec![
        action_page(&["a", "b"], 4),
        action_page(&["b", "c"], 4),
    ]);
    let actions = run(client(base).device_actions("token", "device")).unwrap();
    server.join().unwrap();
    let ids = actions.iter().map(|action| &action.id[..]);
    assert_eq!(ids.collect::<Vec<_>>(), ["a", "b", "c"]);
}

#[test]
fn a_gap_in_actions_or_installed_apps_is_an_error_but_other_lists_are_kept() {
    let gap = || json_server(vec![action_page(&["a"], 3), action_page(&[], 3)]);
    let (base, server) = gap();
    let error = run(client(base).device_actions("token", "device")).unwrap_err();
    server.join().unwrap();
    assert!(error.to_string().contains("fewer items than it announced"));
    let (base, server) = gap();
    assert!(run(client(base).installed_apps("token", "device")).is_err());
    server.join().unwrap();
    let (base, server) = gap();
    let member = run(client(base).group_contains_user("token", "group", "absent"));
    server.join().unwrap();
    assert!(!member.unwrap());
}

fn diagnostic() -> ResponseDiagnostic<'static> {
    ResponseDiagnostic::new("GET", "/api/management/v1/devices/device/actions")
}

fn assert_complete_error(
    result: RequestAttempt<DecodedResponse<serde_json::Value>>,
    expected: Error,
) {
    match result {
        RequestAttempt::Complete(Err(error)) => assert_eq!(error, expected),
        RequestAttempt::Complete(Ok(_)) => panic!("expected an error response"),
        RequestAttempt::Retry => panic!("expected a complete response"),
    }
}

fn chunked_server(status: u16, body: Vec<u8>) -> (Url, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = thread::spawn(move || {
        let mut stream = accept(&listener);
        let mut request = [0_u8; 4096];
        let _ = stream.read(&mut request).unwrap();
        write!(
            stream,
            "HTTP/1.1 {status} Test\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n{:X}\r\n",
            body.len()
        )
        .unwrap();
        stream.write_all(&body).unwrap();
        stream.write_all(b"\r\n0\r\n\r\n").unwrap();
    });
    (
        Url::parse(&format!("http://{address}/api/management/v1/test")).unwrap(),
        server,
    )
}

fn run<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(future)
}

fn client(base: Url) -> RelutionClient {
    client_with_proxy(base, None)
}

fn client_with_proxy(base: Url, proxy: Option<reqwest::Proxy>) -> RelutionClient {
    RelutionClient::new(
        RelutionConfig {
            base,
            organization_uuid: "tenant".into(),
            native_app_uuid: "native".into(),
            writes_enabled: true,
        },
        proxy,
    )
    .unwrap()
}

/// Announces more bytes than it sends, on each of the expected connections.
fn interrupted_server(connections: usize) -> (Url, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    let server = thread::spawn(move || {
        for _ in 0..connections {
            let mut stream = accept(&listener);
            let _ = stream.read(&mut [0_u8; 4096]).unwrap();
            write!(
                stream,
                "HTTP/1.1 200 Test\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{{"
            )
            .unwrap();
        }
    });
    (base, server)
}

#[test]
fn a_connection_lost_during_a_read_is_repeated_and_then_reported_as_offline() {
    let (base, server) = interrupted_server(3);
    let error = run(client(base).assigned_devices("token", "user")).unwrap_err();
    server.join().unwrap();
    assert_eq!(error.kind(), ErrorKind::Offline);
}

#[test]
fn a_proxy_learns_only_the_server_name_and_its_refusal_is_no_relution_answer() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let address = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    let server = thread::spawn(move || {
        let mut stream = accept(&listener);
        let mut request = [0_u8; 4096];
        let length = stream.read(&mut request).unwrap();
        write!(
            stream,
            "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n"
        )
        .unwrap();
        String::from_utf8_lossy(&request[..length]).into_owned()
    });
    let proxy = reqwest::Proxy::custom(move |_| Some(address.clone()));
    let client = client_with_proxy(Url::parse("https://mdm.invalid/").unwrap(), Some(proxy));
    let error = run(client.deploy("secret-token", "app", "version", "device")).unwrap_err();
    let request = server.join().unwrap();
    assert!(
        request.starts_with("CONNECT mdm.invalid:443 HTTP/1.1\r\n"),
        "{request}"
    );
    assert!(!request.contains("secret-token"), "{request}");
    assert_eq!(error.kind(), ErrorKind::Offline);
}

#[test]
fn a_connection_closed_before_the_answer_is_offline_for_a_read_only() {
    let closing_server = |connections: usize| {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
        let server = thread::spawn(move || {
            for _ in 0..connections {
                let mut stream = accept(&listener);
                let _ = stream.read(&mut [0_u8; 4096]).unwrap();
            }
        });
        (base, server)
    };
    let (base, server) = closing_server(3);
    let read = run(client(base).assigned_devices("token", "user")).unwrap_err();
    server.join().unwrap();
    assert_eq!(read.kind(), ErrorKind::Offline);
    let (base, server) = closing_server(1);
    let write = run(client(base).deploy("token", "app", "version", "device")).unwrap_err();
    server.join().unwrap();
    assert_eq!(write.kind(), ErrorKind::Server);
}

#[test]
fn a_deployment_answer_is_readable_whatever_its_count_says() {
    for count in [r#""total":-1"#, r#""total":1,"nonpagedCount":1"#] {
        let body = format!(r#"{{"results":[{{"successful":true}}],{count}}}"#);
        let (base, server) = json_server(vec![(200, body)]);
        let answer = run(client(base).deploy("token", "app", "version", "device"));
        server.join().unwrap();
        assert_eq!(answer.unwrap(), DeploymentResponse::Accepted, "{count}");
    }
}

#[test]
fn only_a_uuid_reaches_the_log_as_an_identifier() {
    let id = "12345678-1234-1234-1234-123456789abc";
    assert_eq!(loggable_id(id), id);
    assert_eq!(loggable_id("jane.doe@example.org"), "[invalid id]");
}

#[test]
fn a_connection_lost_during_a_deployment_is_never_repeated() {
    let (base, server) = interrupted_server(1);
    let error = run(client(base).deploy("token", "app", "version", "device")).unwrap_err();
    server.join().unwrap();
    assert_eq!(error.kind(), ErrorKind::Server);
}

#[test]
fn an_unreadable_entry_is_located_without_quoting_it() {
    let body = br#"{"results":[{"uuid":"secret-id","platforms":null}]}"#;
    let error = decode_response_bytes::<dto::PaginatedPage<dto::Catalog>>(
        body,
        &ResponseDiagnostic::new("GET", "/api/management/v1/content/apps/baseInfo"),
    )
    .err()
    .unwrap()
    .to_string();
    assert!(
        error.contains("GET /api/management/v1/content/apps/"),
        "{error}"
    );
    assert!(error.contains("Data error at line 1 column"), "{error}");
    assert!(!error.contains("secret-id"), "{error}");
}

#[test]
fn a_status_error_names_the_endpoint_and_says_when_a_deployment_may_have_landed() {
    let endpoint = diagnostic().endpoint();
    assert_eq!(
        endpoint,
        "GET /api/management/v1/devices/[redacted]/actions"
    );
    let failure = reqwest::StatusCode::INTERNAL_SERVER_ERROR;
    let read = status(failure, true, &endpoint).to_string();
    assert!(read.contains("500") && read.contains(&endpoint));
    assert!(!read.contains("submission"));
    let write = status(failure, false, &endpoint).to_string();
    assert!(write.contains("submission may have occurred"));
}

#[test]
fn a_token_that_cannot_be_sent_is_reported_as_invalid_without_a_request() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let base = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    for token in ["", "token\u{a0}", "to ken", "t\u{f6}ken"] {
        let error = run(client(base.clone()).connect("ada", token))
            .err()
            .expect("invalid token");
        assert_eq!(error.kind(), ErrorKind::SessionExpired, "{token:?}");
    }
    assert!(listener.accept().is_err());
}

#[test]
fn redirects_are_refused_without_contacting_the_target() {
    let target = TcpListener::bind("127.0.0.1:0").unwrap();
    target.set_nonblocking(true).unwrap();
    let location = format!("http://{}/api/elsewhere", target.local_addr().unwrap());
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = Url::parse(&format!("http://{}/", listener.local_addr().unwrap())).unwrap();
    let server = thread::spawn(move || {
        let mut stream = accept(&listener);
        let _ = stream.read(&mut [0_u8; 4096]).unwrap();
        write!(
            stream,
            "HTTP/1.1 307 Test\r\nLocation: {location}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
    });
    assert!(run(client(base).user_groups("token", "user")).is_err());
    server.join().unwrap();
    assert!(target.accept().is_err());
}
