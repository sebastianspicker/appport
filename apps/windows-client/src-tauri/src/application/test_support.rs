//! Shared application-test runtime, HTTP server, and Relution client fixtures.

use crate::infrastructure::{
    relution::{RelutionClient, RelutionConfig},
    test_listener::accept,
};
use std::{
    io::{Read, Write},
    net::TcpListener,
    sync::{
        atomic::{AtomicBool, AtomicUsize, Ordering},
        Arc,
    },
    thread,
    time::Duration,
};
use url::Url;

pub(crate) struct Response {
    pub(crate) status: u16,
    pub(crate) content_type: &'static str,
    pub(crate) body: String,
}

impl Response {
    pub(crate) fn json(status: u16, body: impl Into<String>) -> Self {
        Self {
            status,
            content_type: "application/json",
            body: body.into(),
        }
    }
}

pub(crate) fn server(
    expected: usize,
    response: impl Fn(&str) -> Response + Send + 'static,
) -> (Url, Arc<AtomicUsize>, thread::JoinHandle<()>) {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
    let address = listener.local_addr().expect("mock address");
    let requests = Arc::new(AtomicUsize::new(0));
    let count = Arc::clone(&requests);
    let handle = thread::spawn(move || {
        for _ in 0..expected {
            respond_to_request(&listener, &response, &count);
        }
    });
    (
        Url::parse(&format!("http://{address}/")).expect("mock URL"),
        requests,
        handle,
    )
}

fn respond_to_request(
    listener: &TcpListener,
    response: &impl Fn(&str) -> Response,
    count: &AtomicUsize,
) {
    let mut request = [0_u8; 16 * 1024];
    let (mut stream, bytes) = loop {
        let mut stream = accept(listener);
        // On a busy machine the client gives up a connection before it sends anything, and then
        // opens another one.
        let bytes = stream.read(&mut request).unwrap_or(0);
        if bytes > 0 {
            break (stream, bytes);
        }
    };
    let response = response(std::str::from_utf8(&request[..bytes]).expect("HTTP text"));
    count.fetch_add(1, Ordering::SeqCst);
    // The client leaves early when its session ends.
    let _ = write!(
        stream,
        "HTTP/1.1 {} OK\r\nContent-Type: {}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        response.status,
        response.content_type,
        response.body.len(),
        response.body
    );
}

pub(crate) fn client(base: Url, writes_enabled: bool) -> Arc<RelutionClient> {
    Arc::new(
        RelutionClient::new(
            RelutionConfig {
                base,
                organization_uuid: "tenant".into(),
                native_app_uuid: "native".into(),
                writes_enabled,
            },
            None,
        )
        .expect("client"),
    )
}

pub(crate) fn run<F: std::future::Future>(future: F) -> F::Output {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("runtime")
        .block_on(future)
}

/// Waits inside a test until the mock server has seen something, for ten seconds at most.
pub(crate) async fn reached(condition: impl Fn() -> bool) {
    for _ in 0..10_000 {
        if condition() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(1)).await;
    }
    panic!("the mock server never saw the expected request");
}

/// Holds a mock response back until the test has done its part, for ten seconds at most.
pub(crate) fn wait_for(flag: &AtomicBool) {
    for _ in 0..10_000 {
        if flag.load(Ordering::SeqCst) {
            return;
        }
        thread::sleep(Duration::from_millis(1));
    }
}

#[test]
fn a_connection_closed_before_its_request_is_not_a_request() {
    let (base, requests, handle) = server(1, |request| {
        assert!(request.contains("/devices/baseInfo/query"), "{request:?}");
        Response::json(200, r#"{"results":[]}"#)
    });
    let address = base.socket_addrs(|| None).expect("mock address")[0];
    drop(std::net::TcpStream::connect(address).expect("connect"));
    let devices = run(client(base, false).assigned_devices("token", "user")).expect("devices");
    handle.join().expect("mock server");
    assert!(devices.is_empty());
    assert_eq!(requests.load(Ordering::SeqCst), 1);
}
